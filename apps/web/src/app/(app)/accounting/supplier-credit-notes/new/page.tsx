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
import type { Bill, SupplierCreditNote } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

function NewSupplierCreditNote() {
  const { can } = useSession();
  const billId = useSearchParams().get('billId') ?? '';
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const bill = useApi<Bill>(`/accounting/bills/${billId}`, undefined, {
    enabled: Boolean(billId),
  });
  const [qty, setQty] = useState<Record<number, string>>({});
  // Lines whose goods are sent back to the supplier: they leave stock when the credit note is issued.
  const [back, setBack] = useState<Record<number, boolean>>({});
  const [reason, setReason] = useState('');
  const [ref, setRef] = useState('');
  const [date, setDate] = useState(lagosToday());
  const [tried, setTried] = useState(false);
  const s = useSubmit();
  if (!can('accounting:bill:create'))
    return (
      <Alert tone="warning">
        You do not have permission to record supplier credit notes. Ask the owner or an
        administrator.
      </Alert>
    );
  if (!billId)
    return (
      <Alert tone="warning">
        Open a recorded bill and choose “Supplier credit note” to start one.
      </Alert>
    );
  if (bill.isPending) return <Skeleton lines={4} />;
  if (bill.isError) return <Alert tone="danger">{bill.error.message}</Alert>;
  const b = bill.data;
  const asked = (n: number, full: string) => qty[n] ?? milliText(full);
  const lineBad = (n: number, full: string) => {
    const m = toMilliExact(asked(n, full));
    return m === null || m > BigInt(full);
  };
  const chosen = b.lines.filter((l) => toMilliExact(asked(l.lineNo, l.quantityMilli)) !== 0n);
  const invalid =
    b.lines.some((l) => lineBad(l.lineNo, l.quantityMilli)) ||
    chosen.length === 0 ||
    reason.trim().length < 1;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (invalid) return;
    void s.run(async () => {
      const cn = await api<SupplierCreditNote>('/accounting/supplier-credit-notes', {
        method: 'POST',
        body: {
          billId,
          issueDate: date,
          reason: reason.trim(),
          ...(ref.trim() ? { supplierRef: ref.trim() } : {}),
          lines: chosen.map((l) => ({
            description: l.description,
            accountId: l.account.id,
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
      toast('Supplier credit note saved as a draft');
      router.push(`/accounting/supplier-credit-notes/${cn.id}`);
    });
  };
  return (
    <>
      <PageHead
        title="Supplier credit note"
        sub={`Against bill ${b.number ?? 'draft'} from ${b.contact.name}. Choose how much of each item the supplier is crediting you.`}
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
                  <th className="num-col">On the bill</th>
                  <th>Credit</th>
                  <th>Goods sent back?</th>
                </tr>
              </thead>
              <tbody>
                {b.lines.map((l) => (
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
                          Out of stock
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
            <TextField
              label="Supplier’s credit note number"
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              hint="Optional: the number on their document."
            />
          </div>
          <TextAreaField
            label="Reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            maxLength={500}
            error={
              tried && reason.trim().length < 1
                ? 'Say why the supplier is crediting you.'
                : undefined
            }
          />
          {tried && chosen.length === 0 && (
            <Alert tone="danger">Choose at least one item to credit.</Alert>
          )}
          <div className="form-actions submit-first">
            <Button type="submit" loading={s.pending}>
              Save credit note
            </Button>
            <Link className="btn btn-ghost" href={`/accounting/bills/${b.id}`}>
              Cancel
            </Link>
          </div>
        </form>
      </Card>
    </>
  );
}

export default function NewSupplierCreditNotePage() {
  return (
    <Suspense fallback={null}>
      <NewSupplierCreditNote />
    </Suspense>
  );
}
