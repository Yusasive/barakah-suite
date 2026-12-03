'use client';
import {
  Alert,
  Button,
  buttonClass,
  Card,
  Icon,
  Money,
  PageHead,
  Skeleton,
  StatusBadge,
  TextAreaField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { use, useState } from 'react';
import { BackLink } from '@/components/back-link';
import { api } from '@/lib/api';
import { docHref, STEP_ICON, STEP_TONE } from '@/lib/approval-ui';
import { useApi } from '@/lib/queries';
import type { WorkflowDetail } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const VERB: Record<string, string> = {
  submit: 'Submit for approval',
  approve: 'Approve',
  reject: 'Reject',
  start_review: 'Start review',
  request_changes: 'Request changes',
  reopen: 'Reopen and edit',
  cancel: 'Cancel request',
  pay: 'Mark as paid',
  post: 'Post',
};
const PAST: Record<string, string> = {
  create: 'Created',
  submit: 'Submitted',
  approve: 'Approved',
  reject: 'Rejected',
  start_review: 'Review started',
  request_changes: 'Changes requested',
  issue: 'Issued to the customer',
  void: 'Cancelled',
  reopen: 'Reopened',
  cancel: 'Cancelled',
  pay: 'Paid',
  post: 'Posted',
};

export default function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<WorkflowDetail>(`/workflow/instances/${id}`);
  const [comment, setComment] = useState('');
  const [needs, setNeeds] = useState<string | null>(null);
  const s = useSubmit();
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404
          ? 'That request was not found, or you are not involved in it.'
          : q.error.message}
      </Alert>
    );
  const d = q.data;

  const run = (action: string, requireComment: boolean) => {
    if (requireComment && comment.trim().length < 3) return setNeeds(action);
    void s.run(async () => {
      await api(`/workflow/instances/${id}/${action}`, {
        method: 'POST',
        body: {
          ...(comment.trim() ? { comment: comment.trim() } : {}),
          expectedVersion: d.version,
        },
      });
      setComment('');
      setNeeds(null);
      await qc.invalidateQueries();
      toast(`${PAST[action] ?? action}`);
    });
  };

  const starter = d.history.find((h) => h.action === 'create' || h.action === 'submit');
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString('en-NG', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Africa/Lagos',
    });
  const history = [...d.history].reverse();

  return (
    <>
      <BackLink fallback={{ href: '/approvals', label: 'Back to approvals' }} />
      <PageHead
        title={d.title}
        sub={d.label}
        actions={
          <>
            {docHref(d.docType, d.docId) && (
              <Link className={buttonClass('secondary')} href={docHref(d.docType, d.docId)!}>
                View document
              </Link>
            )}
            <Link className={buttonClass('ghost')} href="/approvals">
              All approvals
            </Link>
          </>
        }
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <section className="approval-summary" aria-label="Summary">
        <div>
          <span className="muted small">Amount</span>
          <strong className="approval-big">{d.amount ? <Money kobo={d.amount} /> : '—'}</strong>
        </div>
        <div>
          <span className="muted small">Status</span>
          <StatusBadge status={d.state} />
        </div>
        <div>
          <span className="muted small">Requested by</span>
          <strong>{starter?.by?.name ?? '—'}</strong>
          {starter && <span className="muted small">{fmt(starter.at)}</span>}
        </div>
        <div>
          <span className="muted small">Approvals</span>
          <strong>
            {d.approvalsGiven} of {d.approvalsRequired}
          </strong>
          <div
            className="steps"
            role="img"
            aria-label={`${d.approvalsGiven} of ${d.approvalsRequired} approvals given`}
          >
            {Array.from({ length: d.approvalsRequired }, (_, k) => (
              <span key={k} className={k < d.approvalsGiven ? 'done' : undefined} />
            ))}
          </div>
        </div>
      </section>
      <div className="cols-3-1">
        <Card title="Your decision">
          {d.actions.length === 0 ? (
            <p className="muted">Nothing for you to do here.</p>
          ) : (
            <div className="decision">
              {d.actions.some((a) => a.requireComment && a.allowed) && (
                <TextAreaField
                  label="Comment"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  hint="Needed to reject, request changes or cancel: say why."
                  error={needs ? 'Please say why, in a few words.' : undefined}
                />
              )}
              <div className="decision-actions">
                {d.actions.map((a) => (
                  <span key={a.action}>
                    <Button
                      variant={
                        a.action === 'reject' || a.action === 'cancel' ? 'danger' : 'primary'
                      }
                      disabled={!a.allowed}
                      loading={s.pending}
                      onClick={() => run(a.action, a.requireComment)}
                      aria-describedby={a.reason ? `why-${a.action}` : undefined}
                    >
                      {VERB[a.action] ?? a.action}
                    </Button>
                    {!a.allowed && a.reason && (
                      <small id={`why-${a.action}`} className="muted decision-why">
                        {a.reason}
                      </small>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}
        </Card>
        <Card title="History">
          <ol className="steplist">
            {history.map((h, i) => (
              <li key={i}>
                <span className={`step-icon ${STEP_TONE[h.action] ?? 'grey'}`} aria-hidden="true">
                  <Icon name={STEP_ICON[h.action] ?? 'check-check'} />
                </span>
                <div>
                  <strong>{PAST[h.action] ?? h.action}</strong> by {h.by?.name ?? 'the system'}
                  <br />
                  <span className="muted small">{fmt(h.at)}</span>
                  {h.comment && <p className="step-comment">“{h.comment}”</p>}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </>
  );
}
