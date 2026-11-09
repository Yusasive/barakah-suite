'use client';
import { Alert, EmptyState, Money, PageHead, Skeleton } from '@barakah/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useApi } from '@/lib/queries';
import { showDate } from '@/lib/invoice-form';
import type { WorkflowItem } from '@/lib/types';

const waited = (s: number) =>
  s < 3600
    ? `${Math.max(1, Math.round(s / 60))} min`
    : s < 86_400
      ? `${Math.round(s / 3600)} h`
      : `${Math.round(s / 86_400)} days`;
const STATE: Record<string, string> = {
  draft: 'Draft',
  pending_approval: 'Waiting for approval',
  approved: 'Approved',
  rejected: 'Rejected',
  paid: 'Paid',
  posted: 'Posted',
  cancelled: 'Cancelled',
};

function Approvals() {
  const mine = useSearchParams().get('tab') === 'mine';
  const inbox = useApi<{ items: WorkflowItem[] }>('/workflow/inbox', undefined, { enabled: !mine });
  const own = useApi<{ items: WorkflowItem[] }>('/workflow/mine', undefined, { enabled: mine });
  const q = mine ? own : inbox;
  return (
    <>
      <PageHead
        title="Approvals"
        sub="Requests that need a decision, and the ones you have made."
      />
      <nav className="tabs" aria-label="Approvals">
        <Link className="tab" href="/approvals" aria-current={mine ? undefined : 'page'}>
          Waiting for me
        </Link>
        <Link className="tab" href="/approvals?tab=mine" aria-current={mine ? 'page' : undefined}>
          My requests
        </Link>
      </nav>
      {q.isPending ? (
        <Skeleton lines={4} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.items.length === 0 ? (
        <EmptyState
          icon="check-check"
          title={mine ? 'You have not made any requests' : 'Nothing is waiting for you'}
        >
          {mine
            ? 'Requisitions, payments and other requests you raise appear here with where they stand.'
            : 'When someone needs your approval it shows up here, and you get a notification.'}
        </EmptyState>
      ) : (
        <div
          className="table-wrap"
          tabIndex={0}
          role="region"
          aria-label={mine ? 'My requests' : 'Waiting for my approval'}
        >
          <table className="table">
            <caption className="visually-hidden">
              {mine ? 'My requests' : 'Waiting for my approval'}
            </caption>
            <thead>
              <tr>
                <th>Request</th>
                <th>Type</th>
                {mine ? <th>Status</th> : <th>From</th>}
                <th>{mine ? 'Updated' : 'Waiting'}</th>
                <th className="num-col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {q.data.items.map((i) => (
                <tr key={i.id}>
                  <td>
                    <Link className="link" href={`/approvals/${i.id}`}>
                      {i.title}
                    </Link>
                  </td>
                  <td>{i.label}</td>
                  {mine ? (
                    <td>
                      {STATE[i.state ?? ''] ?? i.state}
                      {i.approvalsRequired > 1 && i.state === 'pending_approval'
                        ? ` (${i.approvalsGiven} of ${i.approvalsRequired})`
                        : ''}
                    </td>
                  ) : (
                    <td>{i.requestedBy?.name}</td>
                  )}
                  <td>{mine ? showDate(i.updatedAt) : waited(i.waitingSeconds ?? 0)}</td>
                  <td className="num-col">{i.amount ? <Money kobo={i.amount} /> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function ApprovalsPage() {
  return (
    <Suspense>
      <Approvals />
    </Suspense>
  );
}
