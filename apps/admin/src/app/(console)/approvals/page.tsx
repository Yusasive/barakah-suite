'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHead,
  Skeleton,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ActionForm } from '@/components/company/action-form';
import { act, ApiError, get } from '@/lib/api';
import { relative, when } from '@/lib/companies';

interface Approval {
  id: string;
  action: string;
  companyId: string;
  companyName: string;
  userEmail: string | null;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  expiresAt: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired';
  decidedBy: string | null;
  decidedAt: string | null;
  note: string | null;
  mine: boolean;
  canDecide: boolean;
}

const LABEL: Record<string, string> = {
  close_company: 'Close a business',
  reset_two_step: "Reset a person's two-step sign-in",
};
const TONE = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
  expired: 'neutral',
} as const;
const WORDS = {
  pending: 'Waiting',
  approved: 'Approved',
  rejected: 'Refused',
  cancelled: 'Withdrawn',
  expired: 'Lapsed',
} as const;

export default function ApprovalsPage() {
  const toast = useToast();
  const [rows, setRows] = useState<Approval[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<'pending' | 'all'>('pending');
  const [deciding, setDeciding] = useState<{ a: Approval; how: 'approve' | 'reject' } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    () =>
      get<{ approvals: Approval[] }>(`/admin/approvals?status=${scope}&limit=100`)
        .then((r) => {
          setRows(r.approvals);
          setError(null);
        })
        .catch((e: ApiError) =>
          setError(e.status === 403 ? 'Your role does not use approvals.' : e.message),
        ),
    [scope],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function withdraw(a: Approval) {
    setBusy(a.id);
    try {
      await act('POST', `/admin/approvals/${a.id}/cancel`);
      toast('Request withdrawn');
      void load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'That did not work.', 'danger');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHead
        title="Approvals"
        sub="Closing a business or resetting someone's two-step sign-in needs a second person. Requests lapse after a week."
      />
      <nav className="tabs" aria-label="Which requests">
        <button
          type="button"
          className="tab"
          aria-current={scope === 'pending' ? 'page' : undefined}
          onClick={() => setScope('pending')}
        >
          Waiting
        </button>
        <button
          type="button"
          className="tab"
          aria-current={scope === 'all' ? 'page' : undefined}
          onClick={() => setScope('all')}
        >
          All requests
        </button>
      </nav>
      {error && <Alert tone="danger">{error}</Alert>}
      {!error && !rows && <Skeleton lines={5} />}
      {rows && rows.length === 0 && (
        <EmptyState
          icon="check-check"
          title={scope === 'pending' ? 'Nothing is waiting' : 'No requests yet'}
        >
          Requests appear here when someone asks to close a business or reset a person&apos;s
          two-step sign-in.
        </EmptyState>
      )}
      {rows?.map((a) => (
        <Card key={a.id} title={LABEL[a.action] ?? a.action}>
          <p>
            <Link href={`/companies/${a.companyId}`}>{a.companyName}</Link>
            {a.userEmail && <> · {a.userEmail}</>}{' '}
            <Badge tone={TONE[a.status]}>{WORDS[a.status]}</Badge>
          </p>
          <p>{a.reason}</p>
          <p className="muted small">
            Asked by {a.requestedBy} {relative(a.requestedAt)}.{' '}
            {a.status === 'pending'
              ? `Lapses ${relative(a.expiresAt)}.`
              : a.decidedBy
                ? `${WORDS[a.status]} by ${a.decidedBy}, ${when(a.decidedAt)}.`
                : ''}
            {a.note && <> Note: {a.note}</>}
          </p>
          {a.status === 'pending' && (
            <div className="toolbar">
              {a.canDecide && (
                <>
                  <Button type="button" small onClick={() => setDeciding({ a, how: 'approve' })}>
                    <Icon name="check" size="sm" /> Approve
                  </Button>
                  <Button
                    type="button"
                    small
                    variant="secondary"
                    onClick={() => setDeciding({ a, how: 'reject' })}
                  >
                    <Icon name="x" size="sm" /> Refuse
                  </Button>
                </>
              )}
              {(a.mine || a.canDecide) && (
                <Button
                  type="button"
                  small
                  variant="ghost"
                  loading={busy === a.id}
                  onClick={() => withdraw(a)}
                >
                  Withdraw
                </Button>
              )}
              {a.mine && !a.canDecide && (
                <span className="muted small">Someone else has to decide this.</span>
              )}
            </div>
          )}
        </Card>
      ))}
      {deciding && (
        <ActionForm
          title={`${deciding.how === 'approve' ? 'Approve' : 'Refuse'}: ${LABEL[deciding.a.action]}`}
          sub={`${deciding.a.companyName}. Asked by ${deciding.a.requestedBy}.`}
          consequence={
            deciding.how === 'approve'
              ? 'It happens as soon as you approve. This cannot be undone.'
              : undefined
          }
          reasonLabel={deciding.how === 'approve' ? 'Note (optional)' : 'Why are you refusing?'}
          reasonHint="Kept in the staff record."
          noReason={deciding.how === 'approve'}
          submit={deciding.how === 'approve' ? 'Approve' : 'Refuse'}
          danger={deciding.how === 'approve'}
          done={deciding.how === 'approve' ? 'Approved' : 'Refused'}
          onClose={() => setDeciding(null)}
          onDone={() => void load()}
          run={(note) =>
            act('POST', `/admin/approvals/${deciding.a.id}/${deciding.how}`, note ? { note } : {})
          }
        />
      )}
    </>
  );
}
