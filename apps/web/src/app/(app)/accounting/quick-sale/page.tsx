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
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, apiFile, isNetworkFailure, newIdempotencyKey, saveFile } from '@/lib/api';
import { useOffline } from '@/lib/offline';
import { VatToggle } from '@/components/vat-toggle';
import { ScanBox } from '@/components/barcode';
import {
  addScanned,
  blankLine,
  bpToPercent,
  type FormLine,
  previewTotals,
} from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { BankSelect } from '@/components/bank-select';
import { SalesPersonSelect } from '@/components/sales-person-select';
import { SaleReceipt } from '@/components/sale-receipt';
import type { Contact, Item, QuickSaleResult, QuickSaleSummary } from '@/lib/types';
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
  const [salesPersonId, setSalesPersonId] = useState('');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const offline = useOffline();
  const [done, setDone] = useState<QuickSaleResult | null>(null);
  const [savedHere, setSavedHere] = useState<{ total: bigint; method: string; ok: boolean } | null>(
    null,
  );
  const [tried, setTried] = useState(false);
  const key = useRef(newIdempotencyKey()); // one key per sale: a double tap records one sale
  const s = useSubmit();
  const customers = useApi<{ contacts: Contact[] }>(
    '/accounting/contacts',
    { kind: 'customer', active: 'true', limit: 200 },
    { enabled: can('accounting:contact:read') },
  );
  const catalogue = useApi<{ items: Item[] }>(
    '/accounting/items',
    { limit: 200 },
    { enabled: can('accounting:item:read') },
  );
  const itemsByName = new Map(
    (catalogue.data?.items ?? []).map((it) => [it.name.trim().toLowerCase(), it]),
  );
  const summary = useApi<QuickSaleSummary>('/accounting/quick-sales/summary', undefined, {
    enabled: can('accounting:quick_sale:read'),
  });
  const { checks, totals, allValid } = useMemo(() => previewTotals(lines), [lines]);

  /**
   * Prints only the receipt. The receipt is put on the page just for the print and taken off again afterwards, so it is never on
   * the page (or read out by a screen reader) while the sale's summary is showing.
   */
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    document.body.classList.add('printing-receipt');
    const clear = () => {
      document.body.classList.remove('printing-receipt');
      window.removeEventListener('afterprint', clear);
      setPrinting(false);
    };
    window.addEventListener('afterprint', clear);
    const t = setTimeout(() => window.print(), 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener('afterprint', clear);
      document.body.classList.remove('printing-receipt');
    };
  }, [printing]);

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
    const body = {
      lines: checks.map((c) => c.payload!),
      method,
      ...(contactId ? { contactId } : {}),
      ...(salesPersonId ? { salesPersonId } : {}),
      ...(method !== 'cash' && bankId ? { bankAccountId: bankId } : {}),
      ...(tenderKobo !== null ? { amountTendered: tenderKobo.toString() } : {}),
      ...(reference.trim() ? { reference: reference.trim() } : {}),
    };
    // No connection, or it dropped while sending: keep the sale on this device. It is sent later with the same key, so it can never be recorded twice.
    const keepHere = async () => {
      const ok = await offline.save({
        key: key.current,
        body,
        total: totals.total.toString(),
        method,
      });
      setSavedHere({ total: totals.total, method, ok });
    };
    if (!offline.online) return void keepHere();
    void s.run(async () => {
      try {
        const r = await api<QuickSaleResult>('/accounting/quick-sales', {
          method: 'POST',
          idempotencyKey: key.current,
          body,
        });
        setDone(r);
        await qc.invalidateQueries();
        toast(`Sale ${r.invoice.number} recorded`);
      } catch (e) {
        if (isNetworkFailure(e)) return keepHere();
        throw e;
      }
    });
  };
  const again = () => {
    setDone(null);
    setSavedHere(null);
    setLines([{ ...blankLine(), unitPrice: '' }]);
    setTendered('');
    setReference('');
    setTried(false);
    key.current = newIdempotencyKey();
  };

  if (savedHere)
    return (
      <>
        <PageHead title={savedHere.ok ? 'Sale saved on this device' : 'Sale could not be saved'} />
        <Card className="sale-done">
          {savedHere.ok ? (
            <Alert tone="success">
              There is no connection, so this sale of{' '}
              <strong>{formatNaira(savedHere.total)}</strong> (
              {METHOD_LABEL[savedHere.method] ?? savedHere.method}) is saved on this device. It will
              be sent automatically when you are back online, and then it gets its receipt number.
              Do not make it again.
            </Alert>
          ) : (
            <Alert tone="danger">
              There is no connection and this device could not keep the sale (private browsing
              blocks it). Write it down and record it when you are online.
            </Alert>
          )}
          <div className="actions" style={{ display: 'flex', gap: 12 }}>
            <Button onClick={again}>New sale</Button>
          </div>
        </Card>
      </>
    );

  if (done)
    return (
      <>
        <PageHead title="Sale recorded" />
        <Card className="sale-done">
          <span className="sale-done-icon" aria-hidden="true">
            <Icon name="circle-check" />
          </span>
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
            <Button allowReadOnly variant="secondary" onClick={() => setPrinting(true)}>
              Print receipt
            </Button>
            {can('accounting:payment:export') && (
              <Button
                allowReadOnly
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
        {printing && <SaleReceipt sale={done} methodLabel={METHOD_LABEL} />}
      </>
    );

  return (
    <>
      <PageHead title="Quick sale" sub="Add what was sold, take payment, give a receipt." />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {offline.waiting.length > 0 && (
        <Card title="Saved on this device">
          <ul className="list" aria-label="Sales saved on this device">
            {offline.waiting.map((w) => (
              <li key={w.key} className="saved-sale">
                <span>
                  <strong>{formatNaira(w.total)}</strong> · {METHOD_LABEL[w.method] ?? w.method} ·{' '}
                  {new Date(w.createdAt).toLocaleTimeString('en-NG', {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                  {w.refused ? (
                    <>
                      <br />
                      <span className="small" style={{ color: 'var(--danger-text)' }}>
                        Not accepted: {w.refused}
                      </span>
                    </>
                  ) : (
                    <span className="muted small"> · waiting to be sent</span>
                  )}
                </span>
                {w.refused && (
                  <Button small variant="ghost" onClick={() => void offline.discard(w.key)}>
                    Discard
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="cols-3-1">
        <Card title="Items">
          {(catalogue.data?.items ?? []).some((it) => it.sku) && (
            <ScanBox
              items={catalogue.data!.items}
              onItem={(it) =>
                setLines((ls) => addScanned(ls, it, () => ({ ...blankLine(), unitPrice: '' })))
              }
            />
          )}
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Items sold">
            <table className="table doc-lines">
              <caption className="visually-hidden">Items sold</caption>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Price (₦)</th>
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
                  return (
                    <tr key={l.key}>
                      <td style={{ minInlineSize: 180 }}>
                        <input
                          className="input"
                          aria-label={`Item, line ${i + 1}`}
                          placeholder="What was sold?"
                          value={l.description}
                          list="quick-sale-items"
                          onChange={(e) => {
                            const text = e.target.value;
                            const hit = itemsByName.get(text.trim().toLowerCase());
                            // picking an item fills its price and VAT, but never overwrites a price already typed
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
                      <td>
                        <VatToggle
                          label={`VAT, line ${i + 1}`}
                          value={l.vatPercent}
                          onChange={(vatPercent) => patch(l.key, { vatPercent })}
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
          <datalist id="quick-sale-items">
            {(catalogue.data?.items ?? []).map((it) => (
              <option key={it.id} value={it.name} />
            ))}
          </datalist>
          <p className="muted small">
            Start typing to pick from your items. Tick VAT on a line to add it, untick to leave it
            off.
          </p>
        </Card>

        <div>
          <Card title="Payment">
            <div className="pay-total">
              <span>To pay</span>
              <strong className="money" data-testid="to-pay">
                {formatNaira(totals.total)}
              </strong>
            </div>
            <SelectField label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </SelectField>
            <BankSelect
              label="Into account"
              method={method}
              value={bankId}
              onChange={setBankId}
              onMethod={setMethod}
            />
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
            <SalesPersonSelect value={salesPersonId} onChange={setSalesPersonId} />
            {method !== 'cash' && (
              <TextField
                label="Reference"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                hint="Optional: card slip or transfer reference."
              />
            )}
            <div className="pay-action">
              <Button loading={s.pending} onClick={submit} disabled={totals.total <= 0n}>
                Take payment {totals.total > 0n ? formatNaira(totals.total) : ''}
              </Button>
            </div>
          </Card>
          {summary.data && (
            <Card title="Today’s takings">
              <p className="takings">
                <strong data-testid="day-total">{formatNaira(summary.data.total)}</strong>
                <span className="muted small">
                  from {summary.data.sales} sale{summary.data.sales === 1 ? '' : 's'}
                </span>
              </p>
              {can('accounting:payment:export') && summary.data.sales > 0 && (
                <Button
                  allowReadOnly
                  small
                  variant="secondary"
                  loading={s.pending}
                  onClick={() =>
                    void s.run(async () => {
                      const f = await apiFile('/accounting/quick-sales/sheet', {
                        query: { format: 'pdf' },
                      });
                      saveFile(f.blob, f.fileName);
                    })
                  }
                >
                  <Icon name="download" size="sm" /> Print today’s sales (PDF)
                </Button>
              )}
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
