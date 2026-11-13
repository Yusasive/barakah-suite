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
  blankLine,
  bpToPercent,
  type FormLine,
  addDays,
  lagosToday,
  previewTotals,
  showDate,
} from '@/lib/invoice-form';
import { messageFor } from '@/lib/messages';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact, Invoice, Item } from '@/lib/types';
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

/** Creates or edits a draft invoice. The totals shown while typing use the same arithmetic the ledger posts with. */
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
  const { state, can } = useSession();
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
  const [contactId, setContactId] = useState(invoice?.contact.id ?? initialContactId ?? '');
  const [issueDate, setIssueDate] = useState(invoice?.issueDate ?? lagosToday());
  const [dueDate, setDueDate] = useState(invoice?.dueDate ?? '');
  const [notes, setNotes] = useState(invoice?.notes ?? '');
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
  const { checks, totals, allValid } = useMemo(() => previewTotals(lines), [lines]);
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
    if (missingCustomer || !allValid || dueBeforeIssue) return;
    void save.run(async () => {
      const body = {
        contactId,
        issueDate,
        ...(dueDate ? { dueDate } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        lines: checks.map((c) => c.payload!),
      };
      const saved = invoice
        ? await api<Invoice>(`/accounting/invoices/${invoice.id}`, { method: 'PATCH', body })
        : await api<Invoice>('/accounting/invoices', { method: 'POST', body });
      await qc.invalidateQueries();
      if (!issue) {
        toast('Draft saved');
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
      {save.message && <Alert tone="danger">{save.message}</Alert>}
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
            onChange={(e) => setContactId(e.target.value)}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Invoice items">
          <table className="table doc-lines">
            <caption className="visually-hidden">Invoice items</caption>
            <thead>
              <tr>
                <th>Description</th>
                <th>Qty</th>
                <th>Price (₦)</th>
                <th>Disc. %</th>
                <th>VAT %</th>
                <th className="num-col">Amount</th>
                <th>
                  <span className="visually-hidden">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const c = checks[i]!;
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
                                }
                              : { description: text },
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
                        style={{ inlineSize: 80 }}
                      />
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
                        style={{ inlineSize: 70 }}
                      />
                    </td>
                    <td>
                      <input
                        className="input"
                        inputMode="decimal"
                        aria-label={`VAT percent, line ${i + 1}`}
                        value={l.vatPercent}
                        onChange={(e) => patch(l.key, { vatPercent: e.target.value })}
                        style={{ inlineSize: 70 }}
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
          Save and issue
        </Button>
      </div>
    </form>
  );
}
