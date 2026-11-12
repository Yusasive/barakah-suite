'use client';
import { Alert, EmptyState, PageHead, SelectField, Skeleton, StatusBadge } from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { showDate } from '@/lib/invoice-form';
import { PartyCell } from '@/components/list-kit';
import { useApi } from '@/lib/queries';
import type { WaybillRow } from '@/lib/types';

const LABEL: Record<string, string> = {
  draft: 'Draft',
  dispatched: 'On the way',
  partially_delivered: 'Partly delivered',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export default function WaybillsPage() {
  const [status, setStatus] = useState('');
  const q = useApi<{ waybills: WaybillRow[] }>('/accounting/waybills', { status, limit: 100 });
  return (
    <>
      <PageHead
        title="Waybills"
        sub="Goods sent to customers. Start one from an issued invoice, so you never send more than was sold."
      />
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
                    <PartyCell name={w.contact.name} />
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
