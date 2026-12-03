'use client';
import { Card, Icon, StatusBadge } from '@barakah/ui';
import { ApprovalDecisionCard } from '@/components/approval-actions';
import { STEP_ICON, STEP_TONE } from '@/lib/approval-ui';
import { useApi } from '@/lib/queries';
import type { WorkflowDetail } from '@/lib/types';

const PAST: Record<string, string> = {
  create: 'Created',
  submit: 'Submitted for approval',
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
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Lagos',
  });

/** Who did what and when on a document that goes through approval: submitted, approved, rejected, paid. Read only. */
export function ApprovalTrail({ workflowId }: { workflowId: string | null }) {
  const q = useApi<WorkflowDetail>(`/workflow/instances/${workflowId}`, undefined, {
    enabled: Boolean(workflowId),
  });
  if (!workflowId || !q.data) return null;
  const d = q.data;
  return (
    <>
      <ApprovalDecisionCard workflowId={workflowId} />
      <Card title="Approval trail">
        <p className="muted small">
          <StatusBadge status={d.state} /> {d.approvalsGiven} of {d.approvalsRequired} approvals
          given
        </p>
        <ol className="steplist">
          {[...d.history].reverse().map((h, i) => (
            <li key={i}>
              <span className={`step-icon ${STEP_TONE[h.action] ?? 'grey'}`} aria-hidden="true">
                <Icon name={STEP_ICON[h.action] ?? 'check-check'} />
              </span>
              <div>
                <strong>{PAST[h.action] ?? h.action}</strong> by {h.by?.name ?? 'the system'}
                <br />
                <span className="muted small">{when(h.at)}</span>
                {h.comment && <p className="step-comment">“{h.comment}”</p>}
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}
