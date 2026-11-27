'use client';
import {
  Alert,
  Button,
  Card,
  formatNaira,
  Money,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { use, useState } from 'react';
import { api, apiFile, saveFile } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { METHOD_LABEL } from '@/lib/methods';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { InvoiceRow, Receipt } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<Receipt>(`/accounting/receipts/${id}`);
  const hasLeft = q.data ? q.data.unallocated !== '0' : false;
  const open = useApi<{ invoices: InvoiceRow[] }>(
    '/accounting/invoices',
    { contactId: q.data?.contact.id, limit: 100 },
    { enabled: hasLeft && can('accounting:payment:create') },
  );
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const act = useSubmit();
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That receipt was not found.' : q.error.message}
      </Alert>
    );
  const r = q.data;
  const owing = (open.data?.invoices ?? []).filter((i) =>
    ['submitted', 'partially_paid', 'overdue'].includes(i.status),
  );
  const chosen = owing.find((i) => i.id === invoiceId);
  const kobo = parseNairaToKobo(amount);
  const max = chosen
    ? BigInt(chosen.outstanding) < BigInt(r.unallocated)
      ? BigInt(chosen.outstanding)
      : BigInt(r.unallocated)
    : 0n;
  const tooMuch = kobo !== null && kobo > max;
  return (
    <>
      <PageHead
        title={`Receipt ${r.number}`}
        sub={r.contact.name}
        actions={
          can('accounting:invoice:export') && (
            <Button
              allowReadOnly
              variant="secondary"
              onClick={() =>
                void act.run(async () => {
                  const f = await apiFile(`/accounting/receipts/${r.id}/pdf`);
                  saveFile(f.blob, f.fileName);
                })
              }
            >
              Download PDF
            </Button>
          )
        }
      />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      <section className="approval-summary" aria-label="Summary">
        <div>
          <span className="muted small">Amount received</span>
          <strong className="approval-big">
            <Money kobo={r.amount} />
          </strong>
        </div>
        <div>
          <span className="muted small">Customer</span>
          <strong>
            <Link className="link" href={`/accounting/customers/${r.contact.id}`}>
              {r.contact.name}
            </Link>
          </strong>
        </div>
        <div>
          <span className="muted small">Date</span>
          <strong>{showDate(r.date)}</strong>
        </div>
        {r.salesPerson && (
          <div>
            <span className="muted small">Sales person</span>
            <strong>{r.salesPerson.name}</strong>
          </div>
        )}
        <div>
          <span className="muted small">Paid into</span>
          <strong>{r.bank?.name ?? 'Cash'}</strong>
        </div>
        <div>
          <span className="muted small">Paid by</span>
          <strong>{METHOD_LABEL[r.method] ?? r.method}</strong>
          {r.reference && <span className="muted small">{r.reference}</span>}
        </div>
        <div>
          <span className="muted small">Not yet applied to an invoice</span>
          <strong data-testid="unapplied">
            <Money kobo={r.unallocated} />
          </strong>
        </div>
      </section>
      <Card title="Applied to">
        {r.allocations.length === 0 && (
          <p className="muted small">Not applied to any invoice yet.</p>
        )}
        {r.allocations.length > 0 && (
          <ul className="list">
            {r.allocations.map((a) => (
              <li key={a.invoiceId}>
                <Link className="link" href={`/accounting/invoices/${a.invoiceId}`}>
                  Invoice {a.invoice}
                </Link>
                <Money kobo={a.amount} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      {hasLeft && can('accounting:payment:create') && (
        <Card title="Use what is left on an invoice">
          {owing.length === 0 ? (
            <p className="muted">
              {open.isPending
                ? 'Looking for unpaid invoices…'
                : `${r.contact.name} has no unpaid invoices at the moment. The money stays here as their credit.`}
            </p>
          ) : (
            <>
              <div className="form-grid">
                <SelectField
                  label="Invoice"
                  value={invoiceId}
                  onChange={(e) => {
                    setInvoiceId(e.target.value);
                    const i = owing.find((x) => x.id === e.target.value);
                    if (i)
                      setAmount(
                        formatNaira(
                          BigInt(i.outstanding) < BigInt(r.unallocated)
                            ? i.outstanding
                            : r.unallocated,
                          { symbol: false },
                        ),
                      );
                  }}
                >
                  <option value="">Choose an invoice…</option>
                  {owing.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.number} · owing {formatNaira(i.outstanding)}
                    </option>
                  ))}
                </SelectField>
                <TextField
                  label="Amount (₦)"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  error={tooMuch ? `Not more than ${formatNaira(max.toString())}.` : undefined}
                />
              </div>
              <Button
                loading={act.pending}
                disabled={!chosen || kobo === null || kobo <= 0n || tooMuch}
                onClick={() =>
                  void act.run(async () => {
                    await api(`/accounting/receipts/${r.id}/apply`, {
                      method: 'POST',
                      body: { allocations: [{ invoiceId, amount: kobo!.toString() }] },
                    });
                    await qc.invalidateQueries();
                    setInvoiceId('');
                    setAmount('');
                    toast('Applied to the invoice');
                  })
                }
              >
                Apply
              </Button>
            </>
          )}
        </Card>
      )}
    </>
  );
}
