'use client';
import { Alert, Badge, Card, Money, PageHead, Skeleton, Stat } from '@barakah/ui';
import { useParams } from 'next/navigation';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { fmtQty } from '@/lib/inventory-types';
import { useApi } from '@/lib/queries';

const KIND_LABEL: Record<string, string> = {
  opening: 'Opening stock',
  receipt: 'Stock receipt',
  issue: 'Stock issue',
  transfer: 'Transfer',
  adjustment: 'Adjustment',
};

export default function StockEntryDetailPage() {
  const { id } = useParams<{ id: string }>();
  const q = useApi<{
    id: string;
    number: string;
    kind: string;
    entryDate: string;
    warehouseName: string;
    toWarehouseName: string | null;
    contraAccount: string | null;
    journalEntryId: string | null;
    note: string | null;
    createdByName: string | null;
    lines: Array<{
      lineNo: number;
      itemId: string;
      itemName: string;
      sku: string | null;
      unit: string | null;
      uomSymbol: string | null;
      quantityMilli: string;
      baseQuantityMilli: string;
      unitCost: string;
      value: string;
      note: string | null;
      itemType?: 'stock' | 'service' | 'consumable';
      manufactureDate?: string | null;
      expiryDate?: string | null;
    }>;
  }>(`/inventory/stock-entries/${id}`);

  if (q.isPending) return <Skeleton lines={6} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;

  const d = q.data;
  const totalVal = d.lines.reduce(
    (s, l) => s + (BigInt(l.value) < 0n ? -BigInt(l.value) : BigInt(l.value)),
    0n,
  );
  const hasDates = d.lines.some((l) => l.manufactureDate || l.expiryDate);

  return (
    <>
      <PageHead
        title={`Stock entry ${d.number}`}
        sub={`${KIND_LABEL[d.kind] ?? d.kind} recorded on ${showDate(d.entryDate)}${d.createdByName ? ` by ${d.createdByName}` : ''}`}
        actions={<Badge tone="info">{KIND_LABEL[d.kind] ?? d.kind}</Badge>}
      />

      <div className="stats">
        <Stat
          icon="building"
          label={d.toWarehouseName ? 'From / To warehouse' : 'Warehouse'}
          value={d.toWarehouseName ? `${d.warehouseName} to ${d.toWarehouseName}` : d.warehouseName}
        />
        <Stat icon="coins" label="Total value" value={<Money kobo={totalVal.toString()} />} />
        <Stat
          icon="book-open-text"
          label="Ledger account"
          value={d.contraAccount ?? 'No ledger posting'}
        />
      </div>

      {d.note && (
        <Alert tone="info">
          <strong>Note:</strong> {d.note}
        </Alert>
      )}

      <Card>
        <div className="card-head">
          <h2>Items moved</h2>
        </div>
        <div className="table-wrap stack">
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Item</th>
                <th>SKU</th>
                <th className="num-col">Entered qty</th>
                <th className="num-col">Base qty</th>
                <th className="num-col">Unit cost</th>
                <th className="num-col">Value</th>
                {hasDates && <th>Manufactured</th>}
                {hasDates && <th>Expires</th>}
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l) => (
                <tr key={l.lineNo}>
                  <td>{l.lineNo}</td>
                  <td>{l.itemName}</td>
                  <td className="mono">{l.sku ?? '—'}</td>
                  <td className="num-col">
                    {fmtQty(l.quantityMilli)}
                    {l.uomSymbol ? ` ${l.uomSymbol}` : l.unit ? ` ${l.unit}` : ''}
                  </td>
                  <td className="num-col">
                    {fmtQty(l.baseQuantityMilli)}
                    {l.unit ? ` ${l.unit}` : ''}
                  </td>
                  <td className="num-col">
                    <Money kobo={l.unitCost} />
                  </td>
                  <td className="num-col">
                    <Money kobo={l.value} />
                  </td>
                  {hasDates && <td>{l.manufactureDate ? showDate(l.manufactureDate) : '—'}</td>}
                  {hasDates && (
                    <td>
                      {l.expiryDate ? (
                        <>
                          {showDate(l.expiryDate)}
                          {l.expiryDate < lagosToday() && (
                            <>
                              {' '}
                              <Badge tone="danger">Expired</Badge>
                            </>
                          )}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                  )}
                </tr>
              ))}
              <tr className="report-total">
                <td colSpan={6}>Total</td>
                <td className="num-col">
                  <Money kobo={totalVal.toString()} />
                </td>
                {hasDates && <td colSpan={2} />}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
