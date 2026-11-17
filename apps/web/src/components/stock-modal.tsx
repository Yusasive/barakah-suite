'use client';
import { Alert, Button, Modal, SelectField, Skeleton, TextField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { messageFor } from '@/lib/messages';
import { useApi } from '@/lib/queries';
import type { Item, StockHistory } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

/** Thousandths as a plain number: 1500 is "1.5". */
export const stockText = (milli: string | null | undefined): string => {
  if (milli === null || milli === undefined) return '—';
  const v = BigInt(milli);
  const n = v < 0n ? -v : v;
  const f = (n % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${v < 0n ? '-' : ''}${n / 1000n}${f ? `.${f}` : ''}`;
};

const KIND: Record<string, string> = {
  purchase: 'Bought (bill)',
  sale: 'Sold (invoice)',
  sale_return: 'Customer return',
  purchase_return: 'Returned to supplier',
  adjustment: 'Adjustment',
  cancellation: 'Document cancelled',
};

/** One item's stock: how much is on hand, every movement that got it there, and a form to correct a count. */
export function StockModal({
  item,
  canAdjust,
  onClose,
}: {
  item: Item;
  canAdjust: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const h = useApi<StockHistory>(`/accounting/items/${item.id}/stock`);
  const accounts = useApi<{ accounts: Array<{ id: string; code: string; name: string }> }>(
    '/accounting/stock-adjustment-accounts',
    undefined,
    { enabled: canAdjust },
  );
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(lagosToday());
  const [accountId, setAccountId] = useState('');
  const s = useSubmit();
  const unit = item.unit ? ` ${item.unit}` : '';
  const ok =
    /^-?\d{1,9}(\.\d{1,3})?$/.test(qty.trim()) && Number(qty) !== 0 && reason.trim().length >= 3;

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    void s.run(async () => {
      await api(`/accounting/items/${item.id}/stock-adjustments`, {
        method: 'POST',
        body: {
          quantity: qty.trim(),
          reason: reason.trim(),
          date,
          ...(accountId ? { accountId } : {}),
        },
      });
      setQty('');
      setReason('');
      await qc.invalidateQueries();
      toast('Stock adjusted');
    });
  };

  return (
    <Modal open onClose={onClose} title={`Stock: ${item.name}`} wide>
      {h.isPending ? (
        <Skeleton lines={4} />
      ) : h.isError ? (
        <Alert tone="danger">{h.error.message}</Alert>
      ) : (
        <>
          <p>
            <strong data-testid="stock-on-hand">{stockText(h.data.onHandMilli)}</strong>
            {unit} in stock
          </p>
          {canAdjust && item.trackStock && (
            <form onSubmit={save} noValidate>
              {Boolean(s.error) && <Alert tone="danger">{messageFor(s.error)}</Alert>}
              <div className="form-grid">
                <TextField
                  label={`Add or remove${item.unit ? ` (${item.unit})` : ''}`}
                  inputMode="decimal"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  hint="5 adds five. -2 removes two."
                />
                <TextField
                  label="Date"
                  type="date"
                  value={date}
                  max={lagosToday()}
                  onChange={(e) => setDate(e.target.value)}
                />
                <TextField
                  label="Why"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  hint="A count, damage, opening stock…"
                />
                <SelectField
                  label="Value goes to"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  hint="Needed when the item has a cost price: an expense for a loss, for example."
                >
                  <option value="">Choose an account…</option>
                  {accounts.data?.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} {a.name}
                    </option>
                  ))}
                </SelectField>
              </div>
              <div className="modal-actions">
                <Button type="submit" loading={s.pending} disabled={!ok}>
                  Adjust stock
                </Button>
              </div>
            </form>
          )}
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Stock history">
            <table className="table compact">
              <caption className="visually-hidden">Stock history</caption>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>What happened</th>
                  <th className="num-col">Quantity</th>
                </tr>
              </thead>
              <tbody>
                {h.data.movements.map((m) => (
                  <tr key={m.id}>
                    <td>{showDate(m.date)}</td>
                    <td>
                      {KIND[m.kind] ?? m.kind}
                      {m.note ? <span className="muted small"> · {m.note}</span> : null}
                    </td>
                    <td className="num-col">
                      {BigInt(m.quantityMilli) > 0n ? '+' : ''}
                      {stockText(m.quantityMilli)}
                    </td>
                  </tr>
                ))}
                {h.data.movements.length === 0 && (
                  <tr>
                    <td colSpan={3} className="muted">
                      No movements yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
