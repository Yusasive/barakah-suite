'use client';
import { ExportCsv } from '@/components/list-export';
import {
  Alert,
  buttonClass,
  EmptyState,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  StatusBadge,
} from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { PartyCell } from '@/components/list-kit';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Requisition } from '@/lib/types';

const STATES: Array<[string, string]> = [
  ['draft', 'Draft'],
  ['pending_approval', 'Waiting for approval'],
  ['approved', 'Approved'],
  ['rejected', 'Rejected'],
  ['paid', 'Paid'],
  ['cancelled', 'Cancelled'],
];

export default function RequisitionsPage() {
  const { can } = useSession();
  const [state, setState] = useState('');
  const q = useApi<{ requisitions: Requisition[] }>('/accounting/requisitions', {
    state,
    limit: 100,
  });
  return (
    <>
      <PageHead
        title="Requisitions"
        sub={
          can('accounting:requisition:approve')
            ? 'Requests for money from everyone in the business.'
            : 'Your requests for money.'
        }
        actions={
          <div className="actions">
            <ExportCsv preset="requisitions" query={{ state }} />
            {can('accounting:requisition:create') && (
              <Link className={buttonClass('primary')} href="/accounting/requisitions/new">
                New requisition
              </Link>
            )}
          </div>
        }
      />
      <div className="toolbar">
        <SelectField label="Status" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">All</option>
          {STATES.map(([v, l]) => (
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
      ) : q.data.requisitions.length === 0 ? (
        <EmptyState title={state ? 'No requisitions match' : 'No requisitions yet'}>
          Ask for money for a stated purpose, and it goes to someone for approval.
        </EmptyState>
      ) : (
        <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Requisitions">
          <table className="table">
            <caption className="visually-hidden">Requisitions</caption>
            <thead>
              <tr>
                <th>Number</th>
                <th>Request</th>
                <th>Requested by</th>
                <th>Needed by</th>
                <th>Status</th>
                <th className="num-col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {q.data.requisitions.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link className="link" href={`/accounting/requisitions/${r.id}`}>
                      {r.number}
                    </Link>
                  </td>
                  <td>
                    <strong>{r.title}</strong>
                  </td>
                  <td>
                    <PartyCell name={r.requester.name} />
                  </td>
                  <td
                    className={
                      r.neededBy &&
                      r.neededBy < lagosToday() &&
                      !['paid', 'cancelled', 'rejected'].includes(r.state)
                        ? 'due-late'
                        : undefined
                    }
                  >
                    {r.neededBy ? showDate(r.neededBy) : '—'}
                  </td>
                  <td>
                    <StatusBadge status={r.state} />
                  </td>
                  <td className="num-col">
                    <Money kobo={r.amount} />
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
