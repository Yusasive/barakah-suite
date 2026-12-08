'use client';
import { PaymentMethodSelect, type PickedMethod } from '@/components/payment-method-select';
import {
  Alert,
  Button,
  Card,
  formatNaira,
  Money,
  PageHead,
  parseNairaToKobo,
  SelectField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useRef, useState, useCallback } from 'react';
import { api, newIdempotencyKey } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { BankSelect } from '@/components/bank-select';
import { SalesPersonSelect } from '@/components/sales-person-select';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact, InvoiceRow, Receipt } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

function NewReceipt() {
  const { can } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const customers = useApi<{ contacts: Contact[] }>('/accounting/contacts', {
    kind: 'customer',
    active: 'true',
    limit: 200,
  });
  const [contactId, setContactId] = useState(params.get('contactId') ?? '');
  const preset = params.get('amount');
  const [amount, setAmount] = useState(
    preset && /^\d+$/.test(preset) ? formatNaira(preset, { symbol: false }) : '',
  );
  // once the amount is typed, picking invoices no longer changes it
  const [amountTyped, setAmountTyped] = useState(Boolean(preset));
  // The customer's unpaid invoices, oldest due first. What is typed against each is what the receipt settles;
  // left alone, the receipt settles the oldest first, as before.
  const openQ = useApi<{ invoices: InvoiceRow[] }>(
    '/accounting/invoices',
    { contactId, limit: 100 },
    { enabled: Boolean(contactId) && can('accounting:invoice:read') },
  );
  const owing = (openQ.data?.invoices ?? [])
    .filter(
      (i) => ['submitted', 'partially_paid', 'overdue'].includes(i.status) && i.outstanding !== '0',
    )
    .sort(
      (a, b) =>
        a.dueDate.localeCompare(b.dueDate) || (a.number ?? '').localeCompare(b.number ?? ''),
    );
  const [applied, setApplied] = useState<Record<string, string>>({});
  const [allocTouched, setAllocTouched] = useState(false);
  const [method, setMethod] = useState('bank_transfer');
  // the business's own payment method; `method` is the kind it posts as
  const [methodId, setMethodId] = useState<string>('');
  const pickMethod = useCallback((m: PickedMethod) => {
    setMethodId(m.id);
    setMethod(m.kind);
  }, []);
  const [salesPersonId, setSalesPersonId] = useState('');
  const [bankId, setBankId] = useState('');
  const [date, setDate] = useState(lagosToday());
  const [reference, setReference] = useState('');
  const [tried, setTried] = useState(false);
  const key = useRef(newIdempotencyKey());
  const s = useSubmit();
  if (!can('accounting:payment:create'))
    return (
      <Alert tone="warning">
        You do not have permission to record receipts. Ask the owner or an administrator.
      </Alert>
    );
  const kobo = parseNairaToKobo(amount);
  const appliedKobo = (id: string) => {
    const t = applied[id]?.trim();
    return t ? parseNairaToKobo(t) : 0n;
  };
  const rowError = (i: InvoiceRow) => {
    const v = appliedKobo(i.id);
    if (v === null || v < 0n) return 'Enter an amount, or leave it blank.';
    if (v > BigInt(i.outstanding)) return `Not more than ${formatNaira(i.outstanding)}.`;
    return undefined;
  };
  const appliedTotal = owing.reduce((s, i) => s + (appliedKobo(i.id) ?? 0n), 0n);
  const badRows = allocTouched && owing.some((i) => rowError(i));
  const overAllocated = allocTouched && kobo !== null && appliedTotal > kobo;
  const setRow = (id: string, v: string) => {
    const next = { ...applied, [id]: v };
    setApplied(next);
    setAllocTouched(true);
    // no amount typed yet: the amount is what is being paid on the invoices picked
    if (!amountTyped) {
      const sum = owing.reduce((s, i) => {
        const t = next[i.id]?.trim();
        const k = t ? parseNairaToKobo(t) : 0n;
        return s + (k !== null && k > 0n ? k : 0n);
      }, 0n);
      setAmount(sum > 0n ? formatNaira(sum.toString(), { symbol: false }) : '');
    }
  };
  // spreads the amount over the oldest invoices first, the same way the books would
  const fillOldestFirst = () => {
    let left = kobo ?? 0n;
    const next: Record<string, string> = {};
    for (const i of owing) {
      if (left <= 0n) break;
      const take = BigInt(i.outstanding) < left ? BigInt(i.outstanding) : left;
      next[i.id] = formatNaira(take.toString(), { symbol: false });
      left -= take;
    }
    setApplied(next);
    setAllocTouched(true);
  };
  const pickCustomer = (id: string) => {
    setContactId(id);
    setApplied({});
    setAllocTouched(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!contactId || kobo === null || kobo <= 0n || badRows || overAllocated) return;
    const allocations = allocTouched
      ? owing
          .map((i) => ({ invoiceId: i.id, amount: appliedKobo(i.id) ?? 0n }))
          .filter((x) => x.amount > 0n)
          .map((x) => ({ invoiceId: x.invoiceId, amount: x.amount.toString() }))
      : null;
    void s.run(async () => {
      const r = await api<Receipt>('/accounting/receipts', {
        method: 'POST',
        idempotencyKey: key.current,
        body: {
          contactId,
          receivedDate: date,
          method,
          ...(methodId ? { paymentMethodId: methodId } : {}),
          amount: kobo.toString(),
          ...(method !== 'cash' && bankId ? { bankAccountId: bankId } : {}),
          ...(salesPersonId ? { salesPersonId } : {}),
          ...(reference.trim() ? { reference: reference.trim() } : {}),
          ...(allocations ? { allocations } : {}),
        },
      });
      await qc.invalidateQueries();
      toast(`Receipt ${r.number} recorded`);
      router.push(`/accounting/receipts/${r.id}`);
    });
  };
  return (
    <>
      <PageHead
        title="New receipt"
        sub="Record money received and choose which of the customer's invoices it pays. Left alone, it settles the oldest first."
      />
      <Card>
        <form onSubmit={submit} noValidate>
          <div className="form-grid">
            <SelectField
              label="Customer"
              value={contactId}
              onChange={(e) => pickCustomer(e.target.value)}
              required
              error={tried && !contactId ? 'Choose who paid.' : undefined}
            >
              <option value="">Choose a customer…</option>
              {customers.data?.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Amount (₦)"
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setAmountTyped(Boolean(e.target.value.trim()));
              }}
              required
              error={
                tried && (kobo === null || kobo <= 0n)
                  ? 'Enter an amount, for example 25,000.00.'
                  : undefined
              }
            />
            <PaymentMethodSelect value={methodId} kind={method} onChange={pickMethod} />
            <BankSelect
              label="Paid into"
              method={method}
              value={bankId}
              onChange={setBankId}
              onMethod={setMethod}
            />
            <SalesPersonSelect value={salesPersonId} onChange={setSalesPersonId} />
            <TextField
              label="Date received"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
            <TextField
              label="Reference"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              hint="Optional: transfer reference or cheque number."
            />
          </div>
          {contactId && (
            <section
              className="stack"
              aria-labelledby="alloc-title"
              style={{ marginBlockStart: 24 }}
            >
              <h2 id="alloc-title" className="step-title">
                Invoices this payment settles
              </h2>
              {openQ.isPending ? (
                <p className="muted small">Looking for unpaid invoices…</p>
              ) : owing.length === 0 ? (
                <p className="muted small">
                  This customer has no unpaid invoices. The money is kept as credit and can be
                  applied to a later invoice.
                </p>
              ) : (
                <>
                  <p className="muted small">
                    Type what this payment covers on each invoice, or fill it oldest first. Whatever
                    is not applied stays as credit for this customer.
                  </p>
                  <div
                    className="table-wrap"
                    tabIndex={0}
                    role="region"
                    aria-label="Unpaid invoices"
                  >
                    <table className="table">
                      <caption className="visually-hidden">Unpaid invoices</caption>
                      <thead>
                        <tr>
                          <th>Invoice</th>
                          <th>Due</th>
                          <th className="num-col">Total</th>
                          <th className="num-col">Still owed</th>
                          <th>Apply (₦)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {owing.map((i) => {
                          const err = allocTouched ? rowError(i) : undefined;
                          return (
                            <tr key={i.id}>
                              <td>
                                <Link
                                  className="link"
                                  href={`/accounting/invoices/${i.id}`}
                                  target="_blank"
                                >
                                  {i.number ?? 'Draft'}
                                </Link>
                              </td>
                              <td>
                                {showDate(i.dueDate)}
                                {i.status === 'overdue' && (
                                  <span className="muted small"> · overdue</span>
                                )}
                              </td>
                              <td className="num-col">
                                <Money kobo={i.total} />
                              </td>
                              <td className="num-col">
                                <Money kobo={i.outstanding} />
                              </td>
                              <td>
                                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                  <input
                                    className="input"
                                    inputMode="decimal"
                                    aria-label={`Apply to ${i.number ?? 'invoice'}`}
                                    value={applied[i.id] ?? ''}
                                    placeholder="0.00"
                                    onChange={(e) => setRow(i.id, e.target.value)}
                                    aria-invalid={err ? true : undefined}
                                    style={{ inlineSize: 130 }}
                                  />
                                  <Button
                                    type="button"
                                    small
                                    variant="ghost"
                                    onClick={() =>
                                      setRow(i.id, formatNaira(i.outstanding, { symbol: false }))
                                    }
                                  >
                                    Pay in full
                                  </Button>
                                </div>
                                {err && (
                                  <small
                                    role="alert"
                                    style={{ color: 'var(--danger-text)', display: 'block' }}
                                  >
                                    {err}
                                  </small>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 12,
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div style={{ display: 'flex', gap: 8 }}>
                      <Button
                        type="button"
                        small
                        variant="secondary"
                        disabled={kobo === null || kobo <= 0n}
                        onClick={fillOldestFirst}
                      >
                        Fill oldest first
                      </Button>
                      {allocTouched && (
                        <Button
                          type="button"
                          small
                          variant="ghost"
                          onClick={() => {
                            setApplied({});
                            setAllocTouched(false);
                          }}
                        >
                          Clear
                        </Button>
                      )}
                    </div>
                    {allocTouched && (
                      <p className="small" aria-live="polite" style={{ margin: 0 }}>
                        Applied <strong>{formatNaira(appliedTotal.toString())}</strong>
                        {kobo !== null && kobo >= appliedTotal && (
                          <>
                            {' '}
                            · Kept as credit{' '}
                            <strong>{formatNaira((kobo - appliedTotal).toString())}</strong>
                          </>
                        )}
                      </p>
                    )}
                  </div>
                  {overAllocated && (
                    <Alert tone="danger">
                      More is applied ({formatNaira(appliedTotal.toString())}) than was received (
                      {formatNaira((kobo ?? 0n).toString())}). Lower an amount, or raise the amount
                      received.
                    </Alert>
                  )}
                </>
              )}
            </section>
          )}
          <div className="form-actions submit-first">
            <Button type="submit" loading={s.pending}>
              Record receipt
            </Button>
            <Link className="btn btn-ghost" href="/accounting/receipts">
              Cancel
            </Link>
          </div>
        </form>
      </Card>
    </>
  );
}

export default function NewReceiptPage() {
  return (
    <Suspense fallback={null}>
      <NewReceipt />
    </Suspense>
  );
}
