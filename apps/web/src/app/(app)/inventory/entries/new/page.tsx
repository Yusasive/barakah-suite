'use client';
import {
  Alert,
  Button,
  Card,
  Icon,
  Money,
  PageHead,
  parseNairaToKobo,
  SelectField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import type { InventoryItem, Uom, Warehouse } from '@/lib/inventory-types';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

interface LineDraft {
  itemId: string;
  uomId: string;
  quantity: string;
  unitCost: string;
  /** Only for consumables coming in: the dates printed on the pack. */
  manufactureDate: string;
  expiryDate: string;
}
const blank = (): LineDraft => ({
  itemId: '',
  uomId: '',
  quantity: '1',
  unitCost: '',
  manufactureDate: '',
  expiryDate: '',
});

const toKobo = (naira: string): bigint => parseNairaToKobo(naira) ?? 0n;

const estimateLineKobo = (qtyStr: string, unitCostNaira: string): bigint => {
  const q = Number(qtyStr.replace('-', ''));
  if (!Number.isFinite(q) || q <= 0) return 0n;
  const uc = toKobo(unitCostNaira);
  return BigInt(Math.round(Number(uc) * q));
};

export default function NewStockEntryPage() {
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [kind, setKind] = useState<'receipt' | 'issue' | 'transfer' | 'adjustment' | 'opening'>(
    'receipt',
  );
  const [entryDate, setEntryDate] = useState(lagosToday());
  const [warehouseId, setWarehouseId] = useState('');
  const [toWarehouseId, setToWarehouseId] = useState('');
  const [contraAccountId, setContraAccountId] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([blank()]);

  // stock items and consumables are both counted; services are not
  const itemsQ = useApi<{ items: InventoryItem[] }>('/inventory/items', { limit: 200 });
  const whQ = useApi<{ warehouses: Warehouse[] }>('/inventory/warehouses');
  const uomsQ = useApi<{ uoms: Uom[] }>('/inventory/uoms');
  const accQ = useApi<{
    accounts: Array<{ id: string; code: string; name: string; type: string }>;
  }>('/accounting/accounts');

  const stockItems = (itemsQ.data?.items ?? []).filter(
    (it) => it.itemType !== 'service' && it.isActive !== false,
  );
  const typeOf = (id: string) => stockItems.find((x) => x.id === id)?.itemType;
  const warehouses = whQ.data?.warehouses ?? [];
  const uoms = uomsQ.data?.uoms ?? [];
  const accounts = (accQ.data?.accounts ?? []).filter((a) =>
    ['expense', 'equity', 'income', 'asset', 'liability'].includes(a.type),
  );

  const needsUnitCost = kind === 'receipt' || kind === 'opening' || kind === 'adjustment';
  // Stock coming in may carry pack dates; consumables are the items that have them.
  const incoming = (l: LineDraft) =>
    kind === 'receipt' ||
    kind === 'opening' ||
    (kind === 'adjustment' && !l.quantity.trim().startsWith('-'));
  const datesFor = (l: LineDraft) => incoming(l) && typeOf(l.itemId) === 'consumable';
  const showDates = lines.some(datesFor);
  const today = lagosToday();
  const badDates = lines.some(
    (l) => datesFor(l) && l.manufactureDate && l.expiryDate && l.expiryDate < l.manufactureDate,
  );
  const totalEstimated = lines.reduce(
    (sum, l) => sum + estimateLineKobo(l.quantity, l.unitCost),
    0n,
  );

  const updateLine = (idx: number, patch: Partial<LineDraft>) =>
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const addLine = () => setLines((prev) => [...prev, blank()]);

  const removeLine = (idx: number) =>
    setLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (badDates) return;
    void s.run(async () => {
      const body = {
        kind,
        entryDate,
        warehouseId: warehouseId || undefined,
        toWarehouseId: kind === 'transfer' ? toWarehouseId || undefined : undefined,
        contraAccountId: kind !== 'transfer' && contraAccountId ? contraAccountId : undefined,
        note: note || undefined,
        lines: lines.map((l) => ({
          itemId: l.itemId,
          uomId: l.uomId || undefined,
          quantity: l.quantity.trim(),
          unitCost: needsUnitCost && l.unitCost.trim() ? toKobo(l.unitCost).toString() : undefined,
          ...(datesFor(l) && l.manufactureDate ? { manufactureDate: l.manufactureDate } : {}),
          ...(datesFor(l) && l.expiryDate ? { expiryDate: l.expiryDate } : {}),
        })),
      };
      const res = await api<{ id: string; number: string }>('/inventory/stock-entries', {
        method: 'POST',
        body,
      });
      await qc.invalidateQueries();
      toast(`Stock entry ${res.number} recorded`);
      router.push(`/inventory/entries/${res.id}`);
    });
  };

  return (
    <>
      <PageHead
        title="New stock entry"
        sub="Record stock receipts, issues, warehouse transfers, adjustments or opening balances."
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {badDates && (
        <Alert tone="danger">An expiry date cannot be before the manufacturing date.</Alert>
      )}

      <form onSubmit={submit}>
        <Card>
          <div className="card-head">
            <div>
              <h2>Entry details</h2>
              <p className="muted">
                {kind === 'transfer'
                  ? 'Transfers move stock between warehouses at weighted average cost without changing total inventory value.'
                  : 'Value changes post automatically between Inventory (1400) and the account you choose.'}
              </p>
            </div>
          </div>

          <div className="form-grid">
            <SelectField
              label="Entry type"
              value={kind}
              onChange={(e) =>
                setKind(
                  e.target.value as 'receipt' | 'issue' | 'transfer' | 'adjustment' | 'opening',
                )
              }
            >
              <option value="receipt">Stock receipt</option>
              <option value="issue">Stock issue</option>
              <option value="transfer">Warehouse transfer</option>
              <option value="adjustment">Stock adjustment (positive or negative)</option>
              <option value="opening">Opening stock</option>
            </SelectField>
            <TextField
              label="Date"
              type="date"
              value={entryDate}
              onChange={(e) => setEntryDate(e.target.value)}
              required
            />
            <SelectField
              label={kind === 'transfer' ? 'From warehouse' : 'Warehouse'}
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
            >
              <option value="">Default warehouse</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.code})
                </option>
              ))}
            </SelectField>
            {kind === 'transfer' ? (
              <SelectField
                label="To warehouse"
                value={toWarehouseId}
                onChange={(e) => setToWarehouseId(e.target.value)}
                required
              >
                <option value="">Select destination warehouse</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </SelectField>
            ) : (
              <SelectField
                label="Ledger account"
                value={contraAccountId}
                onChange={(e) => setContraAccountId(e.target.value)}
              >
                <option value="">Choose account (e.g. Owner’s capital or Expense)</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </SelectField>
            )}
            <div className="full">
              <TextField
                label="Note / Reason"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Reason or reference for this stock entry"
              />
            </div>
          </div>
        </Card>

        <Card>
          <div className="card-head">
            <div>
              <h2>Items</h2>
              <p className="muted">
                Choose stock items to move. If you pick an alternate unit of measure, quantities
                convert automatically to the item’s base unit.
              </p>
            </div>
            <Button type="button" variant="secondary" small onClick={addLine}>
              <Icon name="plus" size="sm" /> Add line
            </Button>
          </div>

          <div className="table-wrap">
            <table className="table doc-lines">
              <thead>
                <tr>
                  <th>Stock item</th>
                  <th>Unit</th>
                  <th className="num-col">{kind === 'adjustment' ? 'Qty (+/-)' : 'Quantity'}</th>
                  {needsUnitCost && <th className="num-col">Unit cost (NGN)</th>}
                  {needsUnitCost && <th className="num-col">Line value</th>}
                  {showDates && <th>Manufactured</th>}
                  {showDates && <th>Expires</th>}
                  <th>
                    <span className="visually-hidden">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, idx) => (
                  <tr key={idx}>
                    <td>
                      <select
                        className="input"
                        aria-label={`Item on line ${idx + 1}`}
                        value={l.itemId}
                        onChange={(e) => {
                          const it = stockItems.find((x) => x.id === e.target.value);
                          updateLine(idx, {
                            itemId: e.target.value,
                            unitCost:
                              it?.costPrice && !l.unitCost
                                ? (Number(it.costPrice) / 100).toFixed(2)
                                : l.unitCost,
                          });
                        }}
                        required
                      >
                        <option value="">Choose stock item</option>
                        {stockItems.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name} {it.sku ? `(${it.sku})` : ''}
                            {it.itemType === 'consumable' ? ' · consumable' : ''}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select
                        className="input"
                        aria-label={`Unit on line ${idx + 1}`}
                        value={l.uomId}
                        onChange={(e) => updateLine(idx, { uomId: e.target.value })}
                      >
                        <option value="">Base unit</option>
                        {uoms.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.symbol} ({u.name})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="num-col">
                      <input
                        className="input"
                        aria-label={`Quantity on line ${idx + 1}`}
                        inputMode="decimal"
                        value={l.quantity}
                        onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                        required
                      />
                    </td>
                    {needsUnitCost && (
                      <td className="num-col">
                        <input
                          className="input"
                          aria-label={`Unit cost on line ${idx + 1}`}
                          inputMode="decimal"
                          value={l.unitCost}
                          onChange={(e) => updateLine(idx, { unitCost: e.target.value })}
                          placeholder="0.00"
                        />
                      </td>
                    )}
                    {needsUnitCost && (
                      <td className="num-col">
                        <Money kobo={estimateLineKobo(l.quantity, l.unitCost).toString()} />
                      </td>
                    )}
                    {showDates &&
                      (datesFor(l) ? (
                        <>
                          <td>
                            <input
                              className="input"
                              type="date"
                              aria-label={`Manufacturing date on line ${idx + 1}`}
                              value={l.manufactureDate}
                              max={today}
                              onChange={(e) => updateLine(idx, { manufactureDate: e.target.value })}
                            />
                          </td>
                          <td>
                            <input
                              className="input"
                              type="date"
                              aria-label={`Expiry date on line ${idx + 1}`}
                              value={l.expiryDate}
                              min={l.manufactureDate || undefined}
                              aria-invalid={Boolean(
                                l.manufactureDate &&
                                  l.expiryDate &&
                                  l.expiryDate < l.manufactureDate,
                              )}
                              onChange={(e) => updateLine(idx, { expiryDate: e.target.value })}
                            />
                            {l.expiryDate && l.expiryDate < today && (
                              <span className="field-error small">Already expired</span>
                            )}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="muted small">—</td>
                          <td className="muted small">—</td>
                        </>
                      ))}
                    <td>
                      {lines.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          small
                          aria-label={`Remove line ${idx + 1}`}
                          onClick={() => removeLine(idx)}
                        >
                          <Icon name="trash-2" size="sm" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {needsUnitCost && (
                  <tr className="report-total">
                    <td colSpan={4}>Estimated total value</td>
                    <td className="num-col">
                      <Money kobo={totalEstimated.toString()} />
                    </td>
                    {showDates && <td colSpan={2} />}
                    <td />
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="form-actions">
            <Button
              allowReadOnly
              type="button"
              variant="ghost"
              onClick={() => router.push('/inventory/entries')}
            >
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Record stock entry
            </Button>
          </div>
        </Card>
      </form>
    </>
  );
}
