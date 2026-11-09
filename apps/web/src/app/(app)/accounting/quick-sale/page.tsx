'use client';
import {
  Alert,
  Button,
  Card,
  formatNaira,
  Icon,
  PageHead,
  parseNairaToKobo,
  SelectField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { api, apiFile, newIdempotencyKey, saveFile } from '@/lib/api';
import { blankLine, type FormLine, previewTotals } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { BankAccount, Contact, QuickSaleResult, QuickSaleSummary } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const METHODS: Array<[string, string]> = [
  ['cash', 'Cash'],
  ['pos', 'POS'],
  ['bank_transfer', 'Bank transfer'],
  ['card', 'Card'],
  ['mobile_money', 'Mobile money'],
];
const METHOD_LABEL = Object.fromEntries(METHODS);

/** A sale paid for on the spot: items, how it was paid, a receipt. One step, and all or nothing. */
export default function QuickSalePage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [lines, setLines] = useState<FormLine[]>([{ ...blankLine(), unitPrice: '' }]);
  const [method, setMethod] = useState('cash');
  const [bankId, setBankId] = useState('');
  const [contactId, setContactId] = useState('');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const [done, setDone] = useState<QuickSaleResult | null>(null);
  const [tried, setTried] = useState(false);
  const key = useRef(newIdempotencyKey()); // one key per sale: a double tap records one sale
  const s = useSubmit();
  const banks = useApi<{ bankAccounts: BankAccount[] }>('/accounting/bank-accounts', undefined, {
    enabled: can('accounting:bank_reconciliation:read'),
  });
  const customers = useApi<{ contacts: Contact[] }>(
    '/accounting/contacts',
    { kind: 'customer', active: 'true', limit: 200 },
    { enabled: can('accounting:contact:read') },
  );
  const summary = useApi<QuickSaleSummary>('/accounting/quick-sales/summary', undefined, {
    enabled: can('accounting:quick_sale:read'),
  });
  const { checks, totals, allValid } = useMemo(() => previewTotals(lines), [lines]);

  if (!can('accounting:quick_sale:create'))
    return (
      <Alert tone="warning">
        You do not have permission to make quick sales. Ask the owner or an administrator.
      </Alert>
    );

  const tenderKobo = tendered.trim() ? parseNairaToKobo(tendered) : null;
  const short = tenderKobo !== null && tenderKobo < totals.total;
  const change =
    tenderKobo !== null && tenderKobo >= totals.total ? tenderKobo - totals.total : null;
  const patch = (k: string, p: Partial<FormLine>) =>
    setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...p } : l)));

  const submit = () => {
    setTried(true);
    if (!allValid || totals.total <= 0n || short || (tendered.trim() && tenderKobo === null))
      return;
    void s.run(async () => {
      const r = await api<QuickSaleResult>('/accounting/quick-sales', {
        method: 'POST',
        idempotencyKey: key.current,
        body: {
          lines: checks.map((c) => c.payload!),
          method,
          ...(contactId ? { contactId } : {}),
          ...(method !== 'cash' && bankId ? { bankAccountId: bankId } : {}),
          ...(tenderKobo !== null ? { amountTendered: tenderKobo.toString() } : {}),
          ...(reference.trim() ? { reference: reference.trim() } : {}),
        },
      });
      setDone(r);
      await qc.invalidateQueries();
      toast(`Sale ${r.invoice.number} recorded`);
    });
  };
  const again = () => {
    setDone(null);
    setLines([{ ...blankLine(), unitPrice: '' }]);
    setTendered('');
    setReference('');
    setTried(false);
    key.current = newIdempotencyKey();
  };

  if (done)
    return (
      <>
        <PageHead title="Sale recorded" />
        <Card>
          <Alert tone="success">
            Receipt <strong>{done.receipt.number}</strong> · invoice {done.invoice.number} ·{' '}
            {METHOD_LABEL[done.receipt.method] ?? done.receipt.method}
          </Alert>
          <dl className="kv">
            <>
              <dt>Total</dt>
              <dd data-testid="sale-total">{formatNaira(done.invoice.totals.total)}</dd>
            </>
            {done.tendered && (
              <>
                <dt>Handed over</dt>
                <dd>{formatNaira(done.tendered)}</dd>
              </>
            )}
            {done.change && (
              <>
                <dt>Change to give</dt>
                <dd data-testid="sale-change">
                  <strong>{formatNaira(done.change)}</strong>
                </dd>
              </>
            )}
          </dl>
          <div className="actions" style={{ display: 'flex', gap: 12 }}>
            <Button onClick={again}>New sale</Button>
            {can('accounting:payment:export') && (
              <Button
                variant="secondary"
                onClick={() =>
                  void s.run(async () => {
                    const f = await apiFile(`/accounting/receipts/${done.receipt.id}/pdf`);
                    saveFile(f.blob, f.fileName);
                  })
                }
              >
                Download receipt
              </Button>
            )}
          </div>
        </Card>
      </>
    );

  return (
    <>
      <PageHead title="Quick sale" sub="Add what was sold, take payment, give a receipt." />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <div className="cols-3-1">
        <Card title="Items">
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Items sold">
            <table className="table doc-lines">
              <caption className="visually-hidden">Items sold</caption>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Price (₦)</th>
                  <th className="num-col">Amount</th>
                  <th>
                    <span className="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const c = checks[i]!;
                  return (
                    <tr key={l.key}>
                      <td style={{ minInlineSize: 180 }}>
                        <input
                          className="input"
                          aria-label={`Item, line ${i + 1}`}
                          value={l.description}
                          onChange={(e) => patch(l.key, { description: e.target.value })}
                          aria-invalid={(tried && !c.ok) || undefined}
                        />
                        {tried && !c.ok && (
                          <small role="alert" style={{ color: 'var(--danger-text)' }}>
                            {c.problem}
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
                          style={{ inlineSize: 72 }}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          inputMode="decimal"
                          aria-label={`Price, line ${i + 1}`}
                          value={l.unitPrice}
                          onChange={(e) => patch(l.key, { unitPrice: e.target.value })}
                          style={{ inlineSize: 110 }}
                        />
                      </td>
                      <td className="num-col money">
                        {c.amounts ? formatNaira(c.amounts.total) : '—'}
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
            onClick={() => setLines((ls) => [...ls, { ...blankLine(), unitPrice: '' }])}
          >
            <Icon name="plus" size="sm" /> Add an item
          </Button>
          <p className="muted small">
            VAT at 7.5% is included in each line’s amount. Change it per item on a full invoice if
            something is exempt.
          </p>
        </Card>

        <div>
          <Card title="Payment">
            <dl className="totals">
              <div className="grand">
                <dt>To pay</dt>
                <dd className="money" data-testid="to-pay">
                  {formatNaira(totals.total)}
                </dd>
              </div>
            </dl>
            <SelectField label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </SelectField>
            {method !== 'cash' && banks.data && banks.data.bankAccounts.length > 1 && (
              <SelectField
                label="Into bank account"
                value={bankId}
                onChange={(e) => setBankId(e.target.value)}
              >
                <option value="">Main account</option>
                {banks.data.bankAccounts
                  .filter((b) => !b.isDefault && b.isActive)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
              </SelectField>
            )}
            <TextField
              label="Amount handed over (₦)"
              inputMode="decimal"
              value={tendered}
              onChange={(e) => setTendered(e.target.value)}
              hint="Optional. Fill it in to see the change."
              error={
                tried && tendered.trim() && tenderKobo === null
                  ? 'Enter an amount, for example 5,000.'
                  : short
                    ? `That is ${formatNaira(totals.total - tenderKobo!)} short of the total.`
                    : undefined
              }
            />
            {change !== null && (
              <Alert tone="info">
                Change to give: <strong>{formatNaira(change)}</strong>
              </Alert>
            )}
            {can('accounting:contact:read') &&
              customers.data &&
              customers.data.contacts.length > 0 && (
                <SelectField
                  label="Customer"
                  value={contactId}
                  onChange={(e) => setContactId(e.target.value)}
                  hint="Leave as walk-in unless you want it on someone’s statement."
                >
                  <option value="">Walk-in customer</option>
                  {customers.data.contacts
                    .filter((c) => !('isWalkIn' in c))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </SelectField>
              )}
            {method !== 'cash' && (
              <TextField
                label="Reference"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                hint="Optional: card slip or transfer reference."
              />
            )}
            <Button loading={s.pending} onClick={submit} disabled={totals.total <= 0n}>
              Take payment {totals.total > 0n ? formatNaira(totals.total) : ''}
            </Button>
          </Card>
          {summary.data && (
            <Card title="Today’s takings">
              <p style={{ margin: 0 }}>
                <strong data-testid="day-total">{formatNaira(summary.data.total)}</strong> from{' '}
                {summary.data.sales} sale{summary.data.sales === 1 ? '' : 's'}
              </p>
              <ul className="list">
                {summary.data.byMethod.map((m) => (
                  <li key={m.method}>
                    <span>
                      {METHOD_LABEL[m.method] ?? m.method} ({m.sales})
                    </span>
                    <span className="money">{formatNaira(m.total)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
