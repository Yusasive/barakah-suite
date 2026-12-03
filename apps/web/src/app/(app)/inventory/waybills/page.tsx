'use client';
import { Alert, EmptyState, PageHead, SelectField, Skeleton, StatusBadge } from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { PartyCell } from '@/components/list-kit';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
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

/** Where the orders stand, at a glance. Each figure filters the list below when clicked. */
function SummaryCards({ onPick }: { onPick: (status: string) => void }) {
  const q = useApi<Summary>('/inventory/waybills/summary');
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
        <strong className="approval-big" data-testid="inventory-waybills-pending">
          {s.pending}
        </strong>
      </div>
    </section>
  );
}

export default function InventoryWaybillsPage() {
  const { can } = useSession();
  const [status, setStatus] = useState('');
  const q = useApi<{ waybills: WaybillRow[] }>('/inventory/waybills', { status, limit: 100 });
  const canOpenCustomer = can('accounting:contact:read');
  const canOpenInvoice = can('accounting:invoice:read');

  return (
    <>
      <PageHead
        title="Waybills"
        sub="Approved waybills from accounting. Pack goods, dispatch, and monitor delivery movement."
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
          Waybills created by accounting appear here once ready for packing, dispatch, and delivery
          tracking.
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
                    <Link className="link" href={`/inventory/waybills/${w.id}`}>
                      {w.number ?? 'Draft'}
                    </Link>
                  </td>
                  <td>
                    {canOpenCustomer ? (
                      <Link className="link" href={`/accounting/customers/${w.contact.id}`}>
                        <PartyCell name={w.contact.name} />
                      </Link>
                    ) : (
                      <PartyCell name={w.contact.name} />
                    )}
                  </td>
                  <td>
                    {w.invoice ? (
                      canOpenInvoice ? (
                        <Link className="link" href={`/accounting/invoices/${w.invoice.id}`}>
                          {w.invoice.number}
                        </Link>
                      ) : (
                        w.invoice.number
                      )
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
