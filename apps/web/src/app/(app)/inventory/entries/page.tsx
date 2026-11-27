'use client';
import { ExportCsv } from '@/components/list-export';
import {
  Alert,
  Badge,
  Button,
  buttonClass,
  Card,
  EmptyState,
  Icon,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
} from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { Pager } from '@/components/list-kit';
import { showDate } from '@/lib/invoice-form';
import type { StockEntrySummary, Warehouse } from '@/lib/inventory-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

const PAGE = 20;

const KIND_LABEL: Record<string, string> = {
  opening: 'Opening stock',
  receipt: 'Stock receipt',
  issue: 'Stock issue',
  transfer: 'Transfer',
  adjustment: 'Adjustment',
};

const KIND_TONE: Record<string, 'success' | 'info' | 'warning' | 'neutral'> = {
  opening: 'info',
  receipt: 'success',
  issue: 'warning',
  transfer: 'info',
  adjustment: 'neutral',
};

export default function StockEntriesPage() {
  const { can } = useSession();
  const [kind, setKind] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);

  const q = useApi<{ entries: StockEntrySummary[]; more: boolean }>('/inventory/stock-entries', {
    kind: kind || undefined,
    warehouseId: warehouseId || undefined,
    from: from || undefined,
    to: to || undefined,
    limit: PAGE,
    offset,
  });
  const whQ = useApi<{ warehouses: Warehouse[] }>('/inventory/warehouses');
  const filtered = Boolean(kind || warehouseId || from || to);

  return (
    <>
      <PageHead
        title="Stock entries"
        sub="Receipts, issues, warehouse transfers, adjustments and opening stock."
        actions={
          <div className="actions">
            <ExportCsv
              preset="stockEntries"
              query={{
                kind: kind || undefined,
                warehouseId: warehouseId || undefined,
                from: from || undefined,
                to: to || undefined,
              }}
            />
            {can('inventory:stock_entry:create') && (
              <Link href="/inventory/entries/new" className={buttonClass('primary')}>
                <Icon name="plus" size="sm" /> New stock entry
              </Link>
            )}
          </div>
        }
      />

      <Card>
        <div className="toolbar">
          <SelectField
            label="Entry type"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All entry types</option>
            <option value="opening">Opening stock</option>
            <option value="receipt">Stock receipt</option>
            <option value="issue">Stock issue</option>
            <option value="transfer">Transfer</option>
            <option value="adjustment">Adjustment</option>
          </SelectField>
          <SelectField
            label="Warehouse"
            value={warehouseId}
            onChange={(e) => {
              setWarehouseId(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All warehouses</option>
            {(whQ.data?.warehouses ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="From"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setOffset(0);
            }}
          />
          <TextField
            label="To"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setOffset(0);
            }}
          />
          {filtered && (
            <Button
              allowReadOnly
              variant="ghost"
              small
              onClick={() => {
                setKind('');
                setWarehouseId('');
                setFrom('');
                setTo('');
                setOffset(0);
              }}
            >
              Clear filters
            </Button>
          )}
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : q.data.entries.length === 0 ? (
          <EmptyState
            icon="clipboard-list"
            title={filtered ? 'No stock entries match' : 'No stock entries yet'}
            action={
              !filtered && can('inventory:stock_entry:create') ? (
                <Link href="/inventory/entries/new" className={buttonClass('primary')}>
                  Record first stock entry
                </Link>
              ) : undefined
            }
          >
            {filtered
              ? 'Try another date range, warehouse, or entry type.'
              : 'Record opening stock, receipts, issues, transfers or adjustments. Every entry updates warehouse balances and posts to the ledger where value changes.'}
          </EmptyState>
        ) : (
          <>
            <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Stock entries">
              <table className="table">
                <caption className="visually-hidden">Stock entries</caption>
                <thead>
                  <tr>
                    <th>Number</th>
                    <th>Date</th>
                    <th>Type</th>
                    <th>Warehouse</th>
                    <th className="num-col">Lines</th>
                    <th className="num-col">Value</th>
                    <th>Recorded by</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.entries.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <Link className="link mono" href={`/inventory/entries/${e.id}`}>
                          {e.number}
                        </Link>
                      </td>
                      <td>{showDate(e.entryDate)}</td>
                      <td>
                        <Badge tone={KIND_TONE[e.kind] ?? 'neutral'}>
                          {KIND_LABEL[e.kind] ?? e.kind}
                        </Badge>
                      </td>
                      <td>
                        {e.toWarehouseName
                          ? `${e.warehouseName} to ${e.toWarehouseName}`
                          : e.warehouseName}
                      </td>
                      <td className="num-col">{e.lineCount}</td>
                      <td className="num-col">
                        <Money kobo={e.totalValue} />
                      </td>
                      <td>{e.createdByName ?? '—'}</td>
                      <td>{e.note ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              offset={offset}
              shown={q.data.entries.length}
              size={PAGE}
              more={q.data.more}
              onChange={setOffset}
            />
          </>
        )}
      </Card>
    </>
  );
}
