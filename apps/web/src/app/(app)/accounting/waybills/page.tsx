'use client';
import { ExportCsv } from '@/components/list-export';
import { Alert, EmptyState, PageHead, SelectField, Skeleton, StatusBadge } from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { showDate } from '@/lib/invoice-form';
import { PartyCell } from '@/components/list-kit';
import { useApi } from '@/lib/queries';
import type { WaybillRow } from '@/lib/types';

const LABEL: Record<string, string> = {
  draft: 'Draft',
  packed: 'Packed',
  dispatched: 'Dispatched',
  partially_delivered: 'Partly delivered',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

interface Summary {
  totalOrders: number;
  packed: number;
  onTheWay: number;
  delivered: number;
  pending: number;
}

/** Where the orders stand, at a glance. Each figure filters the list below when it is clicked. */
function SummaryCards({ onPick }: { onPick: (status: string) => void }) {
  const q = useApi<Summary>('/accounting/waybill-summary');
  if (!q.data) return null;
  const s = q.data;
  const cards: Array<[string, number, string, string]> = [
    ['Total orders', s.totalOrders, '', 'Every waybill that has not been cancelled'],
    ['Packed', s.packed, 'packed', 'Packed and waiting to be dispatched'],
    ['Dispatched', s.onTheWay, 'dispatched', 'Dispatched, including part-delivered'],
    ['Delivered', s.delivered, 'delivered', 'Handed over to the customer'],
  ];
  return (
    <section className="approval-summary" aria-label="Orders at a glance">
      {cards.map(([label, n, status, hint]) => (
        <div key={label}>
          <span className="muted small">{label}</span>
          <button
            type="button"
            className="link approval-big"
            title={hint}
            onClick={() => onPick(status)}
          >
            {n}
          </button>
        </div>
      ))}
      <div>
        <span className="muted small">Pending (not yet delivered)</span>
        <strong className="approval-big" data-testid="waybills-pending">
          {s.pending}
        </strong>
      </div>
    </section>
  );
}

export default function WaybillsPage() {
  const [status, setStatus] = useState('');
  const q = useApi<{ waybills: WaybillRow[] }>('/accounting/waybills', { status, limit: 100 });
  return (
    <>
      <PageHead
        title="Waybills"
        sub="Goods sent to customers. Start one from an issued invoice, so you never send more than was sold."
        actions={<ExportCsv preset="waybills" query={{ status }} />}
      />
      <SummaryCards onPick={setStatus} />
      <div className="toolbar">
        <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          {Object.entries(LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </SelectField>
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.waybills.length === 0 ? (
        <EmptyState title={status ? 'No waybills match' : 'No waybills yet'}>
          Open an issued invoice and choose “Send goods” to make one.
        </EmptyState>
      ) : (
        <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Waybills">
          <table className="table">
            <caption className="visually-hidden">Waybills</caption>
            <thead>
              <tr>
                <th>Number</th>
                <th>Customer</th>
                <th>Invoice</th>
                <th>Sent</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {q.data.waybills.map((w) => (
                <tr key={w.id}>
                  <td>
                    <Link className="link" href={`/accounting/waybills/${w.id}`}>
                      {w.number ?? 'Draft'}
                    </Link>
                  </td>
                  <td>
                    <Link className="link" href={`/accounting/customers/${w.contact.id}`}>
                      <PartyCell name={w.contact.name} />
                    </Link>
                  </td>
                  <td>
                    {w.invoice ? (
                      <Link className="link" href={`/accounting/invoices/${w.invoice.id}`}>
                        {w.invoice.number}
                      </Link>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{w.dispatchDate ? showDate(w.dispatchDate) : '—'}</td>
                  <td>
                    <StatusBadge status={w.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
