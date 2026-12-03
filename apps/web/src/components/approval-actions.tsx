'use client';
import { Alert, Button, Card, Modal, TextAreaField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import type { WorkflowDetail } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const VERB: Record<string, string> = {
  approve: 'Approve',
  reject: 'Reject',
  start_review: 'Start review',
  request_changes: 'Request changes',
  reopen: 'Reopen and edit',
  cancel: 'Cancel request',
};

const PAST: Record<string, string> = {
  approve: 'Approved',
  reject: 'Rejected',
  start_review: 'Review started',
  request_changes: 'Changes requested',
  reopen: 'Reopened',
  cancel: 'Cancelled',
};

/**
 * Primary inline Approve button for a document header (e.g. Sales Invoice).
 * Shown only when the current user is allowed to approve right now — so a solo user / Owner
 * or an approver arriving from /approvals can approve directly on the document without leaving.
 */
export function InlineApproveButton({ workflowId }: { workflowId: string | null }) {
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const q = useApi<WorkflowDetail>(`/workflow/instances/${workflowId}`, undefined, {
    enabled: Boolean(workflowId),
  });
  const d = q.data;
  const approve = d?.actions.find((a) => a.action === 'approve' && a.allowed);
  if (!workflowId || !d || !approve) return null;

  const runApprove = () =>
    void s.run(async () => {
      await api(`/workflow/instances/${workflowId}/approve`, {
        method: 'POST',
        body: { expectedVersion: d.version },
      });
      await qc.invalidateQueries();
      toast('Approved', 'success');
    });

  return (
    <Button loading={s.pending} onClick={runApprove}>
      Approve
    </Button>
  );
}

/**
 * Inline decision controls rendered directly on a document page so owners and admins
 * can review full document details and approve, request changes, or reject in place.
 */
export function ApprovalDecisionCard({ workflowId }: { workflowId: string | null }) {
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const q = useApi<WorkflowDetail>(`/workflow/instances/${workflowId}`, undefined, {
    enabled: Boolean(workflowId),
  });
  const [commentAction, setCommentAction] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [commentError, setCommentError] = useState(false);

  const d = q.data;
  if (!workflowId || !d) return null;

  // Exclude 'submit' (handled by the document's own header CTA) and 'pay'/'post' (handled by document actions).
  const actions = d.actions.filter(
    (a) =>
      a.allowed &&
      ['approve', 'reject', 'request_changes', 'start_review', 'reopen', 'cancel'].includes(
        a.action,
      ),
  );
  if (actions.length === 0) return null;

  const execute = (action: string, text?: string) =>
    void s.run(async () => {
      await api(`/workflow/instances/${workflowId}/${action}`, {
        method: 'POST',
        body: {
          ...(text ? { comment: text } : {}),
          expectedVersion: d.version,
        },
      });
      setCommentAction(null);
      setComment('');
      setCommentError(false);
      await qc.invalidateQueries();
      toast(PAST[action] ?? action, action === 'approve' ? 'success' : undefined);
    });

  const onClickAction = (action: string, requireComment: boolean) => {
    if (requireComment) {
      setCommentAction(action);
      setComment('');
      setCommentError(false);
      return;
    }
    execute(action);
  };

  const confirmCommentAction = () => {
    if (!commentAction) return;
    const trimmed = comment.trim();
    if (trimmed.length < 3) {
      setCommentError(true);
      return;
    }
    execute(commentAction, trimmed);
  };

  return (
    <>
      <Card title="Approval decision">
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <p className="muted small">
          Review the document details on this page, then record your decision below.
        </p>
        <div className="actions" style={{ marginBlockStart: 12 }}>
          {actions.map((a) => (
            <Button
              key={a.action}
              variant={
                a.action === 'reject' || a.action === 'cancel'
                  ? 'danger'
                  : a.action === 'approve'
                    ? 'primary'
                    : 'secondary'
              }
              loading={s.pending}
              onClick={() => onClickAction(a.action, a.requireComment)}
            >
              {VERB[a.action] ?? a.action}
            </Button>
          ))}
        </div>
      </Card>

      <Modal
        open={Boolean(commentAction)}
        onClose={() => setCommentAction(null)}
        title={commentAction ? (VERB[commentAction] ?? commentAction) : 'Add comment'}
      >
        <div style={{ display: 'grid', gap: 16 }}>
          <TextAreaField
            label="Reason / comment"
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
              if (commentError) setCommentError(false);
            }}
            hint="Please say why, in a few words."
            error={commentError ? 'Enter at least 3 characters.' : undefined}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setCommentAction(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant={
                commentAction === 'reject' || commentAction === 'cancel' ? 'danger' : 'primary'
              }
              loading={s.pending}
              onClick={confirmCommentAction}
            >
              {commentAction ? (VERB[commentAction] ?? 'Confirm') : 'Confirm'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
