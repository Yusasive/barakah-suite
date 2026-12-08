'use client';
import {
  Alert,
  Button,
  formatNaira,
  Icon,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import {
  addScanned,
  blankLine,
  bpToPercent,
  type FormLine,
  addDays,
  lagosToday,
  previewTotals,
  showDate,
} from '@/lib/invoice-form';
import { messageFor } from '@/lib/messages';
import { toMilliExact } from '@/lib/quantity';
import { VatToggle } from '@/components/vat-toggle';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { ScanBox } from '@/components/barcode';
import { SalesPersonSelect } from '@/components/sales-person-select';
import type { Branch, Contact, ContactLocation, Invoice, Item } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const milliToText = (m: string) => {
  const v = BigInt(m);
  const f = (v % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${v / 1000n}${f ? `.${f}` : ''}`;
};

function initialLines(inv?: Invoice): FormLine[] {
  if (!inv) return [blankLine()];
  return inv.lines.map((l) => ({
    key: crypto.randomUUID(),
    description: l.description,
    quantity: milliToText(l.quantityMilli),
    unitPrice: formatNaira(l.unitPrice, { symbol: false }),
    discountPercent: bpToPercent(l.discountBp),
    vatPercent: bpToPercent(l.taxRateBp),
  }));
}

export function InvoiceForm({
  invoice,
  initialContactId,
}: {
  invoice?: Invoice;
  initialContactId?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { state, can, hasModule } = useSession();
  const allowedBranch = (id: string) =>
    state.status !== 'ready' ||
    !state.access ||
    state.access.branchScope === 'all' ||
    state.access.branchScope.includes(id);
  const showProjects = hasModule('projects') && can('projects:project:read');
  // every open project: one just set up is still "planning", and its invoices belong to it all the same
  const prjQ = useApi<{
    projects: Array<{
      id: string;
      code: string;
      name: string;
      clientId: string | null;
      status: string;
    }>;
  }>('/projects', { limit: 200 }, { enabled: showProjects });
  const branchesQ = useApi<{ branches: Branch[] }>('/org/branches', undefined, {
    enabled: can('org:branch:read'),
  });
  // a company with one branch never sees the choice
  const branches = (branchesQ.data?.branches ?? []).filter(
    (b) => b.isActive && (state.status !== 'ready' || allowedBranch(b.id)),
  );
  const customers = useApi<{ contacts: Contact[] }>('/accounting/contacts', {
    kind: 'customer',
    active: 'true',
    limit: 200,
  });
  // the price list, offered as suggestions on the description; typing something else is always fine
  const catalogue = useApi<{ items: Item[] }>(
    '/accounting/items',
    { limit: 200 },
    { enabled: can('accounting:item:read') },
  );
  const itemsByName = new Map(
    (catalogue.data?.items ?? []).map((it) => [it.name.trim().toLowerCase(), it]),
  );
  const itemsById = new Map((catalogue.data?.items ?? []).map((it) => [it.id, it]));
  const [contactId, setContactId] = useState(invoice?.contact.id ?? initialContactId ?? '');
  const [projectId, setProjectId] = useState(invoice?.project?.id ?? '');
  // true once the person picks a project themselves: from then on, changing the customer never overrides it
  const [projectTouched, setProjectTouched] = useState(Boolean(invoice?.project));
  const [salesPersonId, setSalesPersonId] = useState(invoice?.salesPerson?.id ?? '');
  const [locationId, setLocationId] = useState(invoice?.location?.id ?? '');
  const [branchId, setBranchId] = useState(invoice?.branchId ?? '');
  const locationsQ = useApi<{ locations: ContactLocation[] }>(
    `/accounting/contacts/${contactId}/locations`,
    undefined,
    { enabled: Boolean(contactId) },
  );
  const locations = locationsQ.data?.locations ?? [];
  const projects = (prjQ.data?.projects ?? []).filter(
    (p) => !['completed', 'cancelled'].includes(p.status) || p.id === invoice?.project?.id,
  );
  const RANK: Record<string, number> = { active: 0, planning: 1, on_hold: 2 };
  const customerProjects = contactId
    ? projects
        .filter((p) => p.clientId === contactId)
        .sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9))
    : [];
  const otherProjects = projects.filter((p) => !contactId || p.clientId !== contactId);
  const autoProject = customerProjects[0]?.id ?? '';
  useEffect(() => {
    if (projectTouched || !prjQ.data) return;
    setProjectId(autoProject);
  }, [contactId, autoProject, prjQ.data, projectTouched]);
  const [issueDate, setIssueDate] = useState(invoice?.issueDate ?? lagosToday());
  const [dueDate, setDueDate] = useState(invoice?.dueDate ?? '');
  const [notes, setNotes] = useState(invoice?.notes ?? '');
  // Which income account the invoice earns into: Product sales, Service income... Blank is the company's default Sales account.
  const revenue = useApi<{
    accounts: Array<{ id: string; code: string; name: string }>;
    receivable: { code: string; name: string } | null;
    paymentDetailsReady?: boolean;
  }>('/accounting/revenue-accounts', undefined, { enabled: can('accounting:invoice:create') });
  const [revenueId, setRevenueId] = useState(invoice?.lines[0]?.revenueAccountId ?? '');
  const [lines, setLines] = useState<FormLine[]>(() => initialLines(invoice));
  useEffect(() => {
    const items = catalogue.data?.items;
    if (!items) return;
    setLines((current) =>
      current.map((line) => {
        if (line.unitPrice.trim()) return line;
        const hit = items.find(
          (item) => item.name.trim().toLowerCase() === line.description.trim().toLowerCase(),
        );
        return hit
          ? {
              ...line,
              description: hit.name,
              unitPrice: formatNaira(hit.unitPrice, { symbol: false }),
              vatPercent: bpToPercent(hit.taxRateBp),
            }
          : line;
      }),
    );
  }, [catalogue.data?.items]);
  const [tried, setTried] = useState(false);
  const save = useSubmit();
  const definitions = useApi<{ workflows: Array<{ docType: string; enabled: boolean }> }>(
    '/workflow/definitions',
  );
  // Approval is chosen per company and applies to new drafts. An edited draft keeps the rule it was drafted under.
  const needsApproval = invoice
    ? Boolean(invoice.workflowId)
    : Boolean(definitions.data?.workflows.find((w) => w.docType === 'sales_invoice')?.enabled);
  const { checks, totals, allValid } = useMemo(() => previewTotals(lines), [lines]);
  const stockByLine = useMemo(() => {
    const resolved = lines.map((l) => {
      const item =
        (l.itemId ? itemsById.get(l.itemId) : undefined) ??
        itemsByName.get(l.description.trim().toLowerCase());
      const tracked = Boolean(item?.trackStock && item.stockMilli != null);
      const reqMilli = toMilliExact(l.quantity);
      return { item, tracked, reqMilli };
    });
    const totalByItem = new Map<string, bigint>();
    for (const r of resolved) {
      if (r.tracked && r.item && r.reqMilli !== null && r.reqMilli > 0n) {
        totalByItem.set(r.item.id, (totalByItem.get(r.item.id) ?? 0n) + r.reqMilli);
      }
    }
    return resolved.map((r) => {
      if (!r.tracked || !r.item || r.item.stockMilli == null) {
        return { tracked: false as const, overStock: false, availText: '', availMilli: 0n };
      }
      const availMilli = BigInt(r.item.stockMilli);
      const totalReq = totalByItem.get(r.item.id) ?? 0n;
      const overStock = r.reqMilli !== null && r.reqMilli > 0n && totalReq > availMilli;
      const availText = milliToText(r.item.stockMilli);
      return { tracked: true as const, overStock, availText, availMilli };
    });
  }, [lines, catalogue.data?.items]);
  const hasStockError = stockByLine.some((s) => s.overStock);
  if (state.status !== 'ready') return null;

  const patch = (key: string, p: Partial<FormLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const customer = customers.data?.contacts.find((c) => c.id === contactId);
  const missingCustomer = !contactId;
  const dueBeforeIssue = Boolean(dueDate) && dueDate < issueDate;
  const apiError = save.error instanceof ApiError ? save.error : null;

  const submit = (issue: boolean) => (e?: FormEvent) => {
    e?.preventDefault();
    setTried(true);
    if (missingCustomer || !allValid || dueBeforeIssue || hasStockError) return;
    void save.run(async () => {
      const body = {
        contactId,
        issueDate,
        ...(dueDate ? { dueDate } : {}),
        ...(projectId ? { projectId } : invoice?.project ? { projectId: null } : {}),
        ...(salesPersonId
          ? { salesPersonId }
          : invoice?.salesPerson
            ? { salesPersonId: null }
            : {}),
        ...(locationId ? { locationId } : invoice?.location ? { locationId: null } : {}),
        ...(branchId ? { branchId } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        lines: checks.map((c) => ({
          ...c.payload!,
          ...(revenueId ? { revenueAccountId: revenueId } : {}),
        })),
      };
      const saved = invoice
        ? await api<Invoice>(`/accounting/invoices/${invoice.id}`, { method: 'PATCH', body })
        : await api<Invoice>('/accounting/invoices', { method: 'POST', body });
      await qc.invalidateQueries();
      if (!issue) {
        toast('Draft saved');
        return router.push(`/accounting/invoices/${saved.id}`);
      }
      if (saved.workflowId) {
        // The company approves invoices before they are issued: send it to the reviewer instead.
        try {
          await api(`/workflow/instances/${saved.workflowId}/submit`, { method: 'POST', body: {} });
          await qc.invalidateQueries();
          toast('Submitted for approval. It is issued once approved');
        } catch (err) {
          toast(`Saved as a draft, but not submitted: ${messageFor(err)}`, 'danger');
        }
        return router.push(`/accounting/invoices/${saved.id}`);
      }
      try {
        const done = await api<Invoice>(`/accounting/invoices/${saved.id}/issue`, {
          method: 'POST',
          body: {},
        });
        await qc.invalidateQueries();
        toast(`Invoice ${done.number} issued`);
        router.push(`/accounting/invoices/${saved.id}`);
      } catch (err) {
        // The draft is safe. Say why it was not issued and take the person to it.
        toast(`Saved as a draft, but not issued: ${messageFor(err)}`, 'danger');
        router.push(`/accounting/invoices/${saved.id}`);
      }
    });
  };

  return (
    <form
      onSubmit={submit(true)}
      noValidate
      aria-label={invoice ? 'Edit draft invoice' : 'New invoice'}
    >
      {revenue.data?.paymentDetailsReady === false && (
        <Alert tone="warning">
          <strong>Your invoices do not yet say where to pay.</strong> Add the bank account customers
          pay into, and its details print on every invoice.{' '}
          {can('accounting:account:create') ? (
            <Link className="link" href="/banking/accounts">
              Add a bank account
            </Link>
          ) : null}
          {can('accounting:account:create') && can('org:settings:edit') ? ' or ' : null}
          {can('org:settings:edit') ? (
            <Link className="link" href="/settings/invoices">
              type payment details in Invoice settings
            </Link>
          ) : null}
          {!can('accounting:account:create') && !can('org:settings:edit')
            ? 'Ask the owner to add one.'
            : null}
        </Alert>
      )}
      <div className="card">
        <h2 className="step-title">
          <span className="step-num" aria-hidden="true">
            1
          </span>
          Customer and dates
        </h2>
        <div className="form-grid">
          <SelectField
            label="Customer"
            value={contactId}
            onChange={(e) => {
              setContactId(e.target.value);
              setLocationId('');
            }}
            required
            error={tried && missingCustomer ? 'Choose who this invoice is for.' : undefined}
            hint={
              customers.data?.contacts.length === 0
                ? undefined
                : customer
                  ? `Payment terms: ${customer.paymentTermsDays} days`
                  : undefined
            }
          >
            <option value="">Choose a customer…</option>
            {customers.data?.contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
          {locations.length > 0 && (
            <SelectField
              label="Customer location"
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              hint="This customer has several sites. The invoice is addressed to the one chosen."
            >
              <option value="">Main address</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                  {l.address ? ` — ${l.address}` : ''}
                </option>
              ))}
            </SelectField>
          )}
          {showProjects && (
            <SelectField
              label="Project (optional)"
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setProjectTouched(true);
              }}
              hint={
                projectId && projectId === autoProject && !projectTouched
                  ? customerProjects.length > 1
                    ? `Chosen for you: this customer’s ${customerProjects[0]!.status.replace('_', ' ')} project. They have ${customerProjects.length}; change it if this invoice is for another.`
                    : 'Chosen for you: this customer’s project.'
                  : undefined
              }
            >
              <option value="">Not linked to a project</option>
              {customerProjects.length > 0 ? (
                <>
                  <optgroup label="This customer’s projects">
                    {customerProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                  </optgroup>
                  {otherProjects.length > 0 && (
                    <optgroup label="Other projects">
                      {otherProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} — {p.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </>
              ) : (
                otherProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))
              )}
            </SelectField>
          )}
          <SalesPersonSelect
            value={salesPersonId}
            onChange={setSalesPersonId}
            hint="Optional. Printed on the invoice and counted in Sales by sales person."
          />
          {branches.length > 1 && (
            <SelectField
              label="Branch"
              value={branches.find((b) => b.id === branchId)?.isDefault ? '' : branchId}
              onChange={(e) => setBranchId(e.target.value)}
              hint="The branch's address, bank account and numbering are used on the invoice."
            >
              <option value="">{branches.find((b) => b.isDefault)?.name ?? 'Main branch'}</option>
              {branches
                .filter((b) => !b.isDefault)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </SelectField>
          )}
          {(revenue.data?.accounts.length ?? 0) > 1 && (
            <SelectField
              label="Income account (sales)"
              value={revenueId}
              onChange={(e) => setRevenueId(e.target.value)}
              hint="Where the sale is recorded as income. Blank uses your default Sales account."
            >
              <option value="">Default sales account</option>
              {revenue.data?.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </SelectField>
          )}
          {revenue.data?.receivable && (
            <TextField
              label="Money owed is recorded in"
              value={`${revenue.data.receivable.code} ${revenue.data.receivable.name}`}
              readOnly
              hint="Automatic. What the customer owes goes here, against their name, and shows as money owed to you."
            />
          )}
          <TextField
            label="Invoice date"
            type="date"
            value={issueDate}
            onChange={(e) => setIssueDate(e.target.value)}
            required
          />
          <TextField
            label="Due date"
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            hint={
              customer
                ? `Leave blank to use ${customer.paymentTermsDays} days: ${showDate(addDays(issueDate, customer.paymentTermsDays))}.`
                : 'Leave blank to use the customer’s payment terms.'
            }
            error={
              tried && dueBeforeIssue
                ? 'The due date cannot be before the invoice date.'
                : undefined
            }
          />
        </div>
        {customers.isSuccess && customers.data.contacts.length === 0 && (
          <p className="muted small">
            You have no customers yet.{' '}
            {can('accounting:contact:create') ? (
              <Link className="link" href="/accounting/customers">
                Add one first
              </Link>
            ) : (
              'Ask someone with access to add one.'
            )}
          </p>
        )}
      </div>

      <div className="card">
        <h2 className="step-title">
          <span className="step-num" aria-hidden="true">
            2
          </span>
          Items
        </h2>
        {(catalogue.data?.items ?? []).some((it) => it.sku) && (
          <ScanBox
            items={catalogue.data!.items}
            onItem={(it) => setLines((ls) => addScanned(ls, it))}
          />
        )}
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Invoice items">
          <table className="table doc-lines">
            <caption className="visually-hidden">Invoice items</caption>
            <thead>
              <tr>
                <th>Description</th>
                <th>Qty</th>
                <th>Price (₦)</th>
                <th>Disc. %</th>
                <th>VAT</th>
                <th className="num-col">Amount</th>
                <th>
                  <span className="visually-hidden">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const c = checks[i]!;
                const st = stockByLine[i]!;
                const bad = tried && !c.ok;
                const apiProblem = apiError?.field(`lines.${i}`);
                return (
                  <tr key={l.key}>
                    <td style={{ minInlineSize: 220 }}>
                      <input
                        className="input"
                        aria-label={`Description, line ${i + 1}`}
                        placeholder="What are you selling?"
                        value={l.description}
                        list="catalogue-items"
                        onChange={(e) => {
                          const text = e.target.value;
                          const hit = itemsByName.get(text.trim().toLowerCase());
                          // choosing an item fills its price and VAT, but never overwrites a price already typed
                          patch(
                            l.key,
                            hit && l.unitPrice.trim() === ''
                              ? {
                                  description: hit.name,
                                  unitPrice: formatNaira(hit.unitPrice, { symbol: false }),
                                  vatPercent: bpToPercent(hit.taxRateBp),
                                  itemId: hit.id,
                                }
                              : { description: text, itemId: hit?.id ?? '' },
                          );
                        }}
                        aria-invalid={bad || undefined}
                      />
                      {(bad || apiProblem) && (
                        <small role="alert" style={{ color: 'var(--danger-text)' }}>
                          {apiProblem ?? c.problem}
                        </small>
                      )}
                    </td>
                    <td>
                      <input
                        className="input"
                        inputMode="decimal"
                        aria-label={`Quantity, line ${i + 1}`}
                        value={l.quantity}
                        onChange={(e) => patch(l.key, { quantity: e.target.value })}
                        aria-invalid={st.overStock || undefined}
                        style={{ inlineSize: 80 }}
                      />
                      {st.tracked && (
                        <small
                          role={st.overStock ? 'alert' : undefined}
                          style={{
                            display: 'block',
                            marginBlockStart: 4,
                            fontSize: '0.75rem',
                            whiteSpace: 'nowrap',
                            color:
                              st.overStock || st.availMilli === 0n
                                ? 'var(--danger-text)'
                                : 'var(--text-muted)',
                          }}
                        >
                          {st.overStock
                            ? st.availMilli === 0n
                              ? 'Out of stock'
                              : `Only ${st.availText} in stock`
                            : `${st.availText} in stock`}
                        </small>
                      )}
                    </td>
                    <td>
                      <input
                        className="input"
                        inputMode="decimal"
                        aria-label={`Price, line ${i + 1}`}
                        value={l.unitPrice}
                        onChange={(e) => patch(l.key, { unitPrice: e.target.value })}
                        style={{ inlineSize: 120 }}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        inputMode="decimal"
                        aria-label={`Discount percent, line ${i + 1}`}
                        value={l.discountPercent}
                        onChange={(e) => patch(l.key, { discountPercent: e.target.value })}
                        onBlur={(e) => {
                          if (!e.target.value.trim()) patch(l.key, { discountPercent: '0' });
                        }}
                        placeholder="0"
                        style={{ inlineSize: 70 }}
                      />
                    </td>
                    <td>
                      <VatToggle
                        label={`VAT, line ${i + 1}`}
                        value={l.vatPercent}
                        onChange={(vatPercent) => patch(l.key, { vatPercent })}
                      />
                    </td>
                    <td className="num-col money">
                      {c.amounts ? formatNaira(c.amounts.net) : '—'}
                    </td>
                    <td>
                      <Button
                        type="button"
                        variant="ghost"
                        small
                        aria-label={`Remove line ${i + 1}`}
                        disabled={lines.length === 1}
                        onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                      >
                        <Icon name="trash-2" size="sm" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Button
          type="button"
          variant="secondary"
          small
          onClick={() => setLines((ls) => [...ls, blankLine()])}
        >
          <Icon name="plus" size="sm" /> Add a line
        </Button>
        <datalist id="catalogue-items">
          {(catalogue.data?.items ?? []).map((it) => (
            <option key={it.id} value={it.name} />
          ))}
        </datalist>
      </div>

      <div className="cols-3-1">
        <div className="card">
          <h2 className="step-title">
            <span className="step-num" aria-hidden="true">
              3
            </span>
            Notes
          </h2>
          <TextAreaField
            label="Notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            hint="Shown on the invoice, for example payment instructions."
            maxLength={1000}
          />
        </div>
        <div className="card totals" aria-live="polite">
          <h2 className="totals-title">Summary</h2>
          <dl>
            <div>
              <dt>Subtotal</dt>
              <dd className="money">{formatNaira(totals.gross)}</dd>
            </div>
            {totals.discount > 0n && (
              <div>
                <dt>Discount</dt>
                <dd className="money">-{formatNaira(totals.discount)}</dd>
              </div>
            )}
            <div>
              <dt>VAT</dt>
              <dd className="money">{formatNaira(totals.vat)}</dd>
            </div>
            <div className="grand">
              <dt>Total</dt>
              <dd className="money">{formatNaira(totals.total)}</dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="form-actions">
        <Link
          className="btn btn-ghost"
          href={invoice ? `/accounting/invoices/${invoice.id}` : '/accounting/invoices'}
        >
          Cancel
        </Link>
        <Button type="button" variant="secondary" loading={save.pending} onClick={submit(false)}>
          Save as draft
        </Button>
        <Button type="submit" loading={save.pending}>
          {needsApproval ? 'Save and submit for approval' : 'Save and issue'}
        </Button>
      </div>
    </form>
  );
}
