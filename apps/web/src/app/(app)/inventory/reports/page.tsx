'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  TextField,
} from '@barakah/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { SectionSelect } from '@/components/list-kit';
import { apiFile, saveFile } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { fmtQty, type InventoryItem, type Warehouse } from '@/lib/inventory-types';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

type ReportKey = 'balance' | 'ledger' | 'low' | 'profit';

const REPORTS: Array<{ key: ReportKey; label: string; blurb: string }> = [
  {
    key: 'balance',
    label: 'Stock balance & valuation',
    blurb:
      'Quantity, weighted average cost and total value by item and warehouse, reconciled against the Inventory (1400) ledger account.',
  },
  {
    key: 'ledger',
    label: 'Stock ledger',
    blurb: 'Every stock movement in date order with opening balance, in, out and running balance.',
  },
  {
    key: 'low',
    label: 'Low stock alerts',
    blurb: 'Tracked items currently at or below their reorder level, ordered by largest shortfall.',
  },
  {
    key: 'profit',
    label: 'Item profitability',
    blurb:
      'Sales revenue, cost of goods sold, gross profit and margin by item from issued invoices.',
  },
];

export default function InventoryReportsPage() {
  return (
    <Suspense fallback={<Skeleton lines={5} />}>
      <InventoryReportsView />
    </Suspense>
  );
}

function InventoryReportsView() {
  const pick = (useSearchParams().get('r') ?? 'balance') as ReportKey;
  const rep = REPORTS.find((r) => r.key === pick) ?? REPORTS[0]!;

  const [warehouseId, setWarehouseId] = useState('');
  const [itemId, setItemId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const exp = useSubmit();

  const whQ = useApi<{ warehouses: Warehouse[] }>('/inventory/warehouses');
  const itemsQ = useApi<{ items: InventoryItem[] }>(
    '/inventory/items',
    { itemType: 'stock', limit: 200 },
    { enabled: rep.key === 'ledger' },
  );

  const balQ = useApi<{
    asOf: string;
    totalValue: string;
    ledgerInventoryBalance: string;
    variance: string;
    rows: Array<{
      itemId: string;
      itemName: string;
      sku: string | null;
      unit: string | null;
      warehouseName: string;
      quantityMilli: string;
      avgCost: string;
      value: string;
    }>;
  }>(
    '/inventory/reports/stock-balance',
    { warehouseId: warehouseId || undefined },
    { enabled: rep.key === 'balance' },
  );

  const ledgerQ = useApi<{
    openingQtyMilli: string;
    totalInMilli: string;
    totalOutMilli: string;
    closingQtyMilli: string;
    rows: Array<{
      id: string;
      date: string;
      itemName: string;
      unit: string | null;
      warehouseName: string;
      kind: string;
      inMilli: string;
      outMilli: string;
      closingMilli: string;
      value: string;
    }>;
  }>(
    '/inventory/reports/stock-ledger',
    {
      warehouseId: warehouseId || undefined,
      itemId: itemId || undefined,
      from: from || undefined,
      to: to || undefined,
    },
    { enabled: rep.key === 'ledger' },
  );

  const lowQ = useApi<{
    items: Array<{
      itemId: string;
      itemName: string;
      sku: string | null;
      unit: string | null;
      onHandMilli: string;
      reorderLevelMilli: string;
      shortfallMilli: string;
    }>;
  }>('/inventory/reports/low-stock', undefined, { enabled: rep.key === 'low' });

  const profQ = useApi<{
    totalRevenue: string;
    totalCogs: string;
    totalGrossProfit: string;
    rows: Array<{
      itemId: string;
      itemName: string;
      sku: string | null;
      unit: string | null;
      qtySoldMilli: string;
      revenue: string;
      cogs: string;
      grossProfit: string;
      marginBp: number;
    }>;
  }>(
    '/inventory/reports/item-profitability',
    { from: from || undefined, to: to || undefined },
    { enabled: rep.key === 'profit' },
  );

  const exportReport = (path: string, format: 'xlsx' | 'pdf', filename: string) =>
    void exp.run(async () => {
      const query: Record<string, string> = { format };
      if (warehouseId) query.warehouseId = warehouseId;
      if (rep.key === 'ledger') {
        if (itemId) query.itemId = itemId;
        if (from) query.from = from;
        if (to) query.to = to;
      }
      const { blob, fileName } = await apiFile(path, { query });
      saveFile(blob, fileName || filename);
    });

  return (
    <>
      <PageHead
        title="Inventory reports"
        sub="Stock valuation reconciled to the ledger, movement history, reorder alerts and item margins."
      />

      <nav className="subnav report-nav" aria-label="Inventory reports">
        <SectionSelect
          label="Report"
          current={`/inventory/reports?r=${rep.key}`}
          groups={[
            {
              items: REPORTS.map((r) => ({
                href: `/inventory/reports?r=${r.key}`,
                label: r.label,
              })),
            },
          ]}
        />
        <div className="subnav-items">
          {REPORTS.map((r) => (
            <Link
              key={r.key}
              className="subnav-item"
              href={`/inventory/reports?r=${r.key}`}
              aria-current={r.key === rep.key ? 'page' : undefined}
            >
              {r.label}
            </Link>
          ))}
        </div>
      </nav>

      {exp.message && <Alert tone="danger">{exp.message}</Alert>}

      <Card>
        <p className="report-blurb">{rep.blurb}</p>

        {rep.key !== 'low' && (
          <div className="toolbar">
            {(rep.key === 'balance' || rep.key === 'ledger') && (
              <SelectField
                label="Warehouse"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
              >
                <option value="">All warehouses</option>
                {(whQ.data?.warehouses ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </SelectField>
            )}
            {rep.key === 'ledger' && (
              <SelectField label="Item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
                <option value="">All items</option>
                {(itemsQ.data?.items ?? []).map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.name}
                  </option>
                ))}
              </SelectField>
            )}
            {(rep.key === 'ledger' || rep.key === 'profit') && (
              <>
                <TextField
                  label="From"
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
                <TextField
                  label="To"
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </>
            )}
            {(rep.key === 'balance' || rep.key === 'ledger') && (
              <div className="toolbar-end">
                <Button
                  allowReadOnly
                  small
                  variant="secondary"
                  loading={exp.pending}
                  onClick={() =>
                    exportReport(
                      rep.key === 'balance'
                        ? '/inventory/reports/stock-balance'
                        : '/inventory/reports/stock-ledger',
                      'xlsx',
                      rep.key === 'balance' ? 'stock-balance.xlsx' : 'stock-ledger.xlsx',
                    )
                  }
                >
                  <Icon name="download" size="sm" /> Excel
                </Button>
                <Button
                  allowReadOnly
                  small
                  variant="secondary"
                  loading={exp.pending}
                  onClick={() =>
                    exportReport(
                      rep.key === 'balance'
                        ? '/inventory/reports/stock-balance'
                        : '/inventory/reports/stock-ledger',
                      'pdf',
                      rep.key === 'balance' ? 'stock-balance.pdf' : 'stock-ledger.pdf',
                    )
                  }
                >
                  <Icon name="download" size="sm" /> PDF
                </Button>
              </div>
            )}
          </div>
        )}

        {rep.key === 'balance' &&
          (balQ.isPending ? (
            <Skeleton lines={5} />
          ) : balQ.isError ? (
            <Alert tone="danger">{balQ.error.message}</Alert>
          ) : (
            <>
              {balQ.data.variance !== '0' && (
                <Alert tone="warning">
                  Stock valuation differs from the Inventory control account (1400) by{' '}
                  <Money kobo={balQ.data.variance} />. Check for manual journals posted directly to
                  account 1400 or unposted stock adjustments.
                </Alert>
              )}
              <div className="stats">
                <Stat
                  icon="coins"
                  label="Total stock valuation"
                  value={<Money kobo={balQ.data.totalValue} />}
                />
                <Stat
                  icon="book-open-text"
                  label="Ledger Inventory (1400)"
                  value={<Money kobo={balQ.data.ledgerInventoryBalance} />}
                />
                <Stat
                  icon="book-open-text"
                  label="Ledger reconciliation"
                  value={
                    balQ.data.variance === '0' ? (
                      <Badge tone="success">Reconciled</Badge>
                    ) : (
                      <Badge tone="warning">
                        Variance <Money kobo={balQ.data.variance} />
                      </Badge>
                    )
                  }
                />
              </div>
              {balQ.data.rows.length === 0 ? (
                <EmptyState icon="package" title="No stock on hand">
                  Record an opening stock entry or purchase bill to see stock balances.
                </EmptyState>
              ) : (
                <div className="table-wrap stack">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Warehouse</th>
                        <th>Item</th>
                        <th>SKU</th>
                        <th className="num-col">Quantity</th>
                        <th className="num-col">Avg cost</th>
                        <th className="num-col">Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {balQ.data.rows.map((r) => (
                        <tr key={`${r.warehouseName}-${r.itemId}`}>
                          <td>{r.warehouseName}</td>
                          <td>{r.itemName}</td>
                          <td className="mono">{r.sku ?? '—'}</td>
                          <td className="num-col">
                            {fmtQty(r.quantityMilli)}
                            {r.unit ? ` ${r.unit}` : ''}
                          </td>
                          <td className="num-col">
                            <Money kobo={r.avgCost} />
                          </td>
                          <td className="num-col">
                            <Money kobo={r.value} />
                          </td>
                        </tr>
                      ))}
                      <tr className="report-total">
                        <td colSpan={5}>Total stock value</td>
                        <td className="num-col">
                          <Money kobo={balQ.data.totalValue} />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ))}

        {rep.key === 'ledger' &&
          (ledgerQ.isPending ? (
            <Skeleton lines={5} />
          ) : ledgerQ.isError ? (
            <Alert tone="danger">{ledgerQ.error.message}</Alert>
          ) : (
            <>
              <div className="stats">
                <Stat
                  icon="package"
                  label="Opening qty"
                  value={fmtQty(ledgerQ.data.openingQtyMilli)}
                />
                <Stat icon="package" label="Total in" value={fmtQty(ledgerQ.data.totalInMilli)} />
                <Stat icon="package" label="Total out" value={fmtQty(ledgerQ.data.totalOutMilli)} />
                <Stat
                  icon="package"
                  label="Closing qty"
                  value={fmtQty(ledgerQ.data.closingQtyMilli)}
                />
              </div>
              {ledgerQ.data.rows.length === 0 ? (
                <EmptyState icon="book-open-text" title="No stock movements in this period">
                  Stock receipts, issues, transfers and sales will appear here.
                </EmptyState>
              ) : (
                <div className="table-wrap stack">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Item</th>
                        <th>Warehouse</th>
                        <th>Type</th>
                        <th className="num-col">In</th>
                        <th className="num-col">Out</th>
                        <th className="num-col">Balance</th>
                        <th className="num-col">Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerQ.data.rows.map((r) => (
                        <tr key={r.id}>
                          <td>{showDate(r.date)}</td>
                          <td>{r.itemName}</td>
                          <td>{r.warehouseName}</td>
                          <td>
                            <Badge tone="neutral">{r.kind.replace(/_/g, ' ')}</Badge>
                          </td>
                          <td className="num-col">
                            {BigInt(r.inMilli) > 0n ? fmtQty(r.inMilli) : '—'}
                          </td>
                          <td className="num-col">
                            {BigInt(r.outMilli) > 0n ? fmtQty(r.outMilli) : '—'}
                          </td>
                          <td className="num-col">{fmtQty(r.closingMilli)}</td>
                          <td className="num-col">
                            <Money kobo={r.value} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ))}

        {rep.key === 'low' &&
          (lowQ.isPending ? (
            <Skeleton lines={4} />
          ) : lowQ.isError ? (
            <Alert tone="danger">{lowQ.error.message}</Alert>
          ) : lowQ.data.items.length === 0 ? (
            <EmptyState icon="circle-check" title="All stock levels are healthy">
              No tracked items are currently at or below their reorder level.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>SKU</th>
                    <th className="num-col">On hand</th>
                    <th className="num-col">Reorder level</th>
                    <th className="num-col">Shortfall</th>
                  </tr>
                </thead>
                <tbody>
                  {lowQ.data.items.map((it) => (
                    <tr key={it.itemId}>
                      <td>
                        <strong>{it.itemName}</strong> <Badge tone="warning">Reorder</Badge>
                      </td>
                      <td className="mono">{it.sku ?? '—'}</td>
                      <td className="num-col">
                        {fmtQty(it.onHandMilli)}
                        {it.unit ? ` ${it.unit}` : ''}
                      </td>
                      <td className="num-col">{fmtQty(it.reorderLevelMilli)}</td>
                      <td className="num-col">{fmtQty(it.shortfallMilli)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

        {rep.key === 'profit' &&
          (profQ.isPending ? (
            <Skeleton lines={4} />
          ) : profQ.isError ? (
            <Alert tone="danger">{profQ.error.message}</Alert>
          ) : profQ.data.rows.length === 0 ? (
            <EmptyState icon="trending-up" title="No item sales recorded yet">
              Issue sales invoices with items picked from your catalogue to see gross margins here.
            </EmptyState>
          ) : (
            <>
              <div className="stats">
                <Stat
                  icon="trending-up"
                  label="Item revenue"
                  value={<Money kobo={profQ.data.totalRevenue} />}
                />
                <Stat
                  icon="arrow-down-right"
                  label="Cost of goods sold"
                  value={<Money kobo={profQ.data.totalCogs} />}
                />
                <Stat
                  icon="trending-up"
                  label="Gross profit"
                  value={<Money kobo={profQ.data.totalGrossProfit} />}
                />
              </div>
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th className="num-col">Qty sold</th>
                      <th className="num-col">Revenue</th>
                      <th className="num-col">COGS</th>
                      <th className="num-col">Gross profit</th>
                      <th className="num-col">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {profQ.data.rows.map((r) => (
                      <tr key={r.itemId}>
                        <td>{r.itemName}</td>
                        <td className="num-col">
                          {fmtQty(r.qtySoldMilli)}
                          {r.unit ? ` ${r.unit}` : ''}
                        </td>
                        <td className="num-col">
                          <Money kobo={r.revenue} />
                        </td>
                        <td className="num-col">
                          <Money kobo={r.cogs} />
                        </td>
                        <td className="num-col">
                          <Money kobo={r.grossProfit} />
                        </td>
                        <td className="num-col">{(r.marginBp / 100).toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ))}
      </Card>
    </>
  );
}
