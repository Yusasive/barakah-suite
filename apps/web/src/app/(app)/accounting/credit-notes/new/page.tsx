'use client';
import {
  Alert,
  Button,
  Card,
  formatNaira,
  PageHead,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import { milliText, toMilliExact } from '@/lib/quantity';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { CreditNote, Invoice } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

function NewCreditNote() {
  const { can } = useSession();
  const invoiceId = useSearchParams().get('invoiceId') ?? '';
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const inv = useApi<Invoice>(`/accounting/invoices/${invoiceId}`, undefined, {
    enabled: Boolean(invoiceId),
  });
  const [qty, setQty] = useState<Record<number, string>>({});
  // Lines whose goods the customer sent back: they go back into stock when the credit note is issued.
  const [back, setBack] = useState<Record<number, boolean>>({});
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(lagosToday());
  const [tried, setTried] = useState(false);
  const s = useSubmit();
  if (!can('accounting:credit_note:create'))
    return (
      <Alert tone="warning">
        You do not have permission to make credit notes. Ask the owner or an administrator.
      </Alert>
    );
  if (!invoiceId)
    return (
      <Alert tone="warning">Open an issued invoice and choose “Credit note” to start one.</Alert>
    );
  if (inv.isPending) return <Skeleton lines={4} />;
  if (inv.isError) return <Alert tone="danger">{inv.error.message}</Alert>;
  const invoice = inv.data;
  const asked = (n: number, full: string) => qty[n] ?? milliText(full);
  const lineBad = (n: number, full: string) => {
    const m = toMilliExact(asked(n, full));
    return m === null || m > BigInt(full);
  };
  const chosen = invoice.lines.filter((l) => toMilliExact(asked(l.lineNo, l.quantityMilli)) !== 0n);
  const invalid =
    invoice.lines.some((l) => lineBad(l.lineNo, l.quantityMilli)) ||
    chosen.length === 0 ||
    reason.trim().length < 1;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (invalid) return;
    void s.run(async () => {
      const cn = await api<CreditNote>('/accounting/credit-notes', {
        method: 'POST',
        body: {
          invoiceId,
          issueDate: date,
          reason: reason.trim(),
          lines: chosen.map((l) => ({
            description: l.description,
            quantity: asked(l.lineNo, l.quantityMilli).trim(),
            unitPrice: l.unitPrice,
            discountBp: l.discountBp,
            taxRateBp: l.taxRateBp,
            ...(l.itemId ? { itemId: l.itemId } : {}),
            ...(l.itemId && back[l.lineNo] ? { returned: true } : {}),
          })),
        },
      });
      await qc.invalidateQueries();
      toast('Credit note saved as a draft');
      router.push(`/accounting/credit-notes/${cn.id}`);
    });
  };
  return (
    <>
      <PageHead
        title="Credit note"
        sub={`Against invoice ${invoice.number} for ${invoice.contact.name}. Choose how much of each item to credit.`}
      />
      <Card>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <form onSubmit={submit} noValidate>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Items to credit">
            <table className="table">
              <caption className="visually-hidden">Items to credit</caption>
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="num-col">Invoiced</th>
                  <th>Credit</th>
                  <th>Goods back?</th>
                </tr>
              </thead>
              <tbody>
                {invoice.lines.map((l) => (
                  <tr key={l.lineNo}>
                    <td>{l.description}</td>
                    <td className="num-col">
                      {milliText(l.quantityMilli)} × {formatNaira(l.unitPrice)}
                    </td>
                    <td>
                      <input
                        className="input"
                        inputMode="decimal"
                        aria-label={`Quantity to credit, line ${l.lineNo}`}
                        value={asked(l.lineNo, l.quantityMilli)}
                        onChange={(e) => setQty((x) => ({ ...x, [l.lineNo]: e.target.value }))}
                        aria-invalid={lineBad(l.lineNo, l.quantityMilli) || undefined}
                        style={{ inlineSize: 100 }}
                      />
                      {lineBad(l.lineNo, l.quantityMilli) && (
                        <small
                          role="alert"
                          style={{ color: 'var(--danger-text)', display: 'block' }}
                        >
                          Not more than {milliText(l.quantityMilli)}.
                        </small>
                      )}
                    </td>
                    <td>
                      {l.itemId ? (
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={back[l.lineNo] ?? false}
                            onChange={(e) =>
                              setBack((x) => ({ ...x, [l.lineNo]: e.target.checked }))
                            }
                          />{' '}
                          Back in stock
                        </label>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="form-grid">
            <TextField
              label="Date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </div>
          <TextAreaField
            label="Reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            maxLength={500}
            error={
              tried && reason.trim().length < 1 ? 'Say why this is being credited.' : undefined
            }
          />
          {tried && chosen.length === 0 && (
            <Alert tone="danger">Choose at least one item to credit.</Alert>
          )}
          <div className="form-actions submit-first">
            <Button type="submit" loading={s.pending}>
              Save credit note
            </Button>
            <Link className="btn btn-ghost" href={`/accounting/invoices/${invoice.id}`}>
              Cancel
            </Link>
          </div>
        </form>
      </Card>
    </>
  );
}

export default function NewCreditNotePage() {
  return (
    <Suspense fallback={null}>
      <NewCreditNote />
    </Suspense>
  );
}
