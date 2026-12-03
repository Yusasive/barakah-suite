'use client';
import {
  Alert,
  Badge,
  EmptyState,
  Icon,
  Money,
  PageHead,
  Skeleton,
  StatusBadge,
} from '@barakah/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { docHref, docIcon } from '@/lib/approval-ui';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import type { WorkflowItem } from '@/lib/types';

const waited = (s: number) =>
  s < 3600
    ? `${Math.max(1, Math.round(s / 60))} min`
    : s < 86_400
      ? `${Math.round(s / 3600)} h`
      : `${Math.round(s / 86_400)} days`;

function Approvals() {
  const mine = useSearchParams().get('tab') === 'mine';
  const inbox = useApi<{ items: WorkflowItem[] }>('/workflow/inbox');
  const own = useApi<{ items: WorkflowItem[] }>('/workflow/mine');
  const q = mine ? own : inbox;
  const waiting = inbox.data?.items.length ?? 0;
  return (
    <>
      <PageHead
        title="Approvals"
        sub="Requests that need a decision, and the ones you have made."
      />
      <nav className="tabs" aria-label="Approvals">
        <Link className="tab" href="/approvals" aria-current={mine ? undefined : 'page'}>
          Waiting for me
          {waiting > 0 && <span className="tab-count">{waiting}</span>}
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
        <ul className="approval-list" aria-label={mine ? 'My requests' : 'Waiting for my approval'}>
          {q.data.items.map((i) => {
            const late = !mine && (i.waitingSeconds ?? 0) >= 86_400;
            const multi = i.approvalsRequired > 1;
            const target = docHref(i.docType, i.docId) ?? `/approvals/${i.id}`;
            return (
              <li key={i.id}>
                <Link
                  className="approval-row"
                  href={target}
                  style={{ textDecoration: 'none', color: 'inherit' }}
                >
                  <span className="approval-icon" aria-hidden="true">
                    <Icon name={docIcon(i.docType)} />
                  </span>
                  <div className="approval-main">
                    <span className="approval-title">{i.title}</span>
                    <span className="approval-meta">
                      {i.label}
                      {!mine && i.requestedBy && <> · from {i.requestedBy.name}</>}
                      {mine && i.updatedAt && <> · updated {showDate(i.updatedAt)}</>}
                    </span>
                  </div>
                  <div className="approval-status">
                    {mine ? (
                      <>
                        <StatusBadge status={i.state ?? ''} />
                        {multi && i.state === 'pending_approval' && (
                          <span className="approval-meta">
                            {i.approvalsGiven} of {i.approvalsRequired} approvals
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <Badge tone={late ? 'warning' : 'neutral'}>
                          Waiting {waited(i.waitingSeconds ?? 0)}
                        </Badge>
                        {multi && (
                          <span className="approval-meta">
                            {i.approvalsGiven} of {i.approvalsRequired} approvals
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  <div className="approval-amount">
                    {i.amount ? <Money kobo={i.amount} /> : <span className="muted">—</span>}
                  </div>
                  <Icon name="chevron-right" />
                </Link>
              </li>
            );
          })}
        </ul>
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
