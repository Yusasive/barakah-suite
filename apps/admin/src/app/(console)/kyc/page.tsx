'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Drawer, eachOf, PAGE_SIZE, Pager, SelectionBar, useSelection } from '@/components/console';
import { act, ApiError, get } from '@/lib/api';

interface KycRow {
  id: string;
  tenant_id: string;
  company_name: string;
  criterion: string;
  status: string;
  reference_no: string | null;
  evidence_note: string | null;
  submitted_at: string | null;
  reviewed_at?: string | null;
  expires_at?: string | null;
  review_reason: string | null;
}

const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('en-NG', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Not yet';
const label = (c: string) => c.replace(/_/g, ' ').replace(/^\w/, (x) => x.toUpperCase());

const tone = (s: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' => {
  if (s === 'approved') return 'success';
  if (s === 'pending') return 'info';
  if (s === 'rejected' || s === 'revoked') return 'danger';
  return 'neutral';
};

export default function AdminKycPage() {
  const toast = useToast();
  const [scope, setScope] = useState<'pending' | 'all'>('pending');
  const [rows, setRows] = useState<KycRow[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState<number>();
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<KycRow | null>(null);
  const [reason, setReason] = useState('');
  // the submission open in the review panel (ADM-03)
  const [reviewing, setReviewing] = useState<KycRow | null>(null);
  // ticked rows and the shared reason for rejecting them together (ADM-04)
  const sel = useSelection();
  const [bulkReject, setBulkReject] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = useCallback(
    () =>
      get<{ items: KycRow[]; total: number }>(
        `/admin/kyc?status=${scope}&limit=${PAGE_SIZE}&offset=${offset}`,
      )
        .then((r) => {
          sel.clear();
          setRows(r.items);
          setTotal(r.total);
          setError(null);
        })
        .catch((e: ApiError) => setError(e.message)),
    [scope, offset],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const approve = async (row: KycRow) => {
    setBusyId(row.id);
    try {
      await act('POST', `/admin/kyc/${row.tenant_id}/${row.criterion}/review`, {
        decision: 'approved',
      });
      toast(`Approved ${row.criterion.replace(/_/g, ' ')} for ${row.company_name}`, 'success');
      setReviewing(null);
      await load();
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejecting) return;
    setBusyId(rejecting.id);
    try {
      await act('POST', `/admin/kyc/${rejecting.tenant_id}/${rejecting.criterion}/review`, {
        decision: 'rejected',
        reason,
      });
      toast(`Rejected ${rejecting.criterion.replace(/_/g, ' ')}`, 'info');
      setRejecting(null);
      setReason('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const ticked = (rows ?? []).filter((r) => sel.has(r.id));
  const decideTicked = async (decision: 'approved' | 'rejected') => {
    const targets = ticked.filter((r) => r.status !== decision);
    setBulkBusy(true);
    const { done, failed } = await eachOf(
      targets.map((r) => r.id),
      (id) => {
        const r = targets.find((x) => x.id === id)!;
        return act('POST', `/admin/kyc/${r.tenant_id}/${r.criterion}/review`, {
          decision,
          ...(decision === 'rejected' ? { reason } : {}),
        });
      },
    );
    setBulkBusy(false);
    setBulkReject(false);
    setReason('');
    toast(
      `${decision === 'approved' ? 'Approved' : 'Rejected'} ${done}${failed ? `, ${failed} could not be changed` : ''}`,
      failed ? 'danger' : 'success',
    );
    await load();
  };

  return (
    <>
      <PageHead
        title="KYC Review Queue"
        sub="Approve or reject business verification submissions. Approvals immediately update the tenant's Barakah Amanah Index."
        actions={
          <div className="segmented">
            <button
              type="button"
              aria-pressed={scope === 'pending'}
              onClick={() => {
                setScope('pending');
                setOffset(0);
              }}
            >
              Pending
            </button>
            <button
              type="button"
              aria-pressed={scope === 'all'}
              onClick={() => {
                setScope('all');
                setOffset(0);
              }}
            >
              All
            </button>
          </div>
        }
      />
      {error && <Alert tone="danger">{error}</Alert>}
      {!rows ? (
        <Card>
          <Skeleton />
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon="shield-check" title="No KYC submissions in this queue">
            When businesses submit NIN, CAC, TIN, Address, or BVN checks, they appear here oldest
            first.
          </EmptyState>
        </Card>
      ) : (
        <Card>
          <SelectionBar count={ticked.length} noun="submissions" onClear={sel.clear}>
            <Button small loading={bulkBusy} onClick={() => void decideTicked('approved')}>
              <Icon name="check" size="sm" />
              Approve ticked
            </Button>
            <Button small variant="secondary" onClick={() => setBulkReject(true)}>
              Reject ticked
            </Button>
          </SelectionBar>
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th className="check-cell">
                    <input
                      type="checkbox"
                      aria-label="Tick every submission on this page"
                      checked={rows.length > 0 && ticked.length === rows.length}
                      onChange={(e) =>
                        sel.setAll(
                          rows.map((r) => r.id),
                          e.target.checked,
                        )
                      }
                    />
                  </th>
                  <th>Business</th>
                  <th>Criterion</th>
                  <th>Reference / Notes</th>
                  <th>Status</th>
                  <th className="num-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="check-cell">
                      <input
                        type="checkbox"
                        aria-label={`Tick ${label(r.criterion)} for ${r.company_name}`}
                        checked={sel.has(r.id)}
                        onChange={() => sel.toggle(r.id)}
                      />
                    </td>
                    <td>
                      <strong>{r.company_name}</strong>
                    </td>
                    <td>{r.criterion.replace(/_/g, ' ')}</td>
                    <td>
                      <div>{r.reference_no ?? '—'}</div>
                      {r.evidence_note && <div className="small muted">{r.evidence_note}</div>}
                    </td>
                    <td>
                      <Badge tone={tone(r.status)}>{r.status}</Badge>
                    </td>
                    <td className="num-col">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        <Button small variant="secondary" onClick={() => setReviewing(r)}>
                          <Icon name="eye" size="sm" />
                          Review
                        </Button>
                        {r.status !== 'approved' && (
                          <Button small loading={busyId === r.id} onClick={() => approve(r)}>
                            Approve
                          </Button>
                        )}
                        {r.status !== 'rejected' && (
                          <Button
                            small
                            variant="secondary"
                            onClick={() => {
                              setRejecting(r);
                              setReason('');
                            }}
                          >
                            Reject
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager total={total} offset={offset} onChange={setOffset} noun="submissions" />
        </Card>
      )}

      <Modal
        open={bulkReject}
        onClose={() => setBulkReject(false)}
        title={`Reject ${ticked.length} submission${ticked.length === 1 ? '' : 's'}?`}
        sub="Each business sees this reason and can submit again."
      >
        <form
          className="stack-form"
          onSubmit={(e) => {
            e.preventDefault();
            void decideTicked('rejected');
          }}
        >
          <TextField
            label="Reason"
            required
            minLength={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setBulkReject(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={bulkBusy}>
              Reject all
            </Button>
          </div>
        </form>
      </Modal>

      <Drawer
        open={Boolean(reviewing)}
        onClose={() => setReviewing(null)}
        title={reviewing ? `${label(reviewing.criterion)} check` : ''}
        sub={reviewing?.company_name}
        footer={
          reviewing && (
            <>
              {reviewing.status !== 'rejected' && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setRejecting(reviewing);
                    setReason('');
                    setReviewing(null);
                  }}
                >
                  Reject
                </Button>
              )}
              {reviewing.status !== 'approved' && (
                <Button loading={busyId === reviewing.id} onClick={() => approve(reviewing)}>
                  <Icon name="check" size="sm" />
                  Approve
                </Button>
              )}
            </>
          )
        }
      >
        {reviewing && (
          <>
            <section className="drawer-section">
              <h3>Submission</h3>
              <dl className="kv">
                <dt>Business</dt>
                <dd>
                  <Link className="link" href={`/companies/${reviewing.tenant_id}`}>
                    {reviewing.company_name}
                  </Link>
                </dd>
                <dt>Check</dt>
                <dd>{label(reviewing.criterion)}</dd>
                <dt>Status</dt>
                <dd>
                  <Badge tone={tone(reviewing.status)}>{label(reviewing.status)}</Badge>
                </dd>
                <dt>Submitted</dt>
                <dd>{when(reviewing.submitted_at)}</dd>
                <dt>Reference</dt>
                <dd className="mono">{reviewing.reference_no ?? 'None given'}</dd>
                {reviewing.expires_at && (
                  <>
                    <dt>Valid until</dt>
                    <dd>{when(reviewing.expires_at)}</dd>
                  </>
                )}
              </dl>
            </section>
            <section className="drawer-section">
              <h3>Evidence notes from the business</h3>
              <div className="evidence-box">
                {reviewing.evidence_note || 'The business added no notes.'}
              </div>
            </section>
            {(reviewing.reviewed_at || reviewing.review_reason) && (
              <section className="drawer-section">
                <h3>Last decision</h3>
                <dl className="kv">
                  <dt>Decided</dt>
                  <dd>{when(reviewing.reviewed_at)}</dd>
                  {reviewing.review_reason && (
                    <>
                      <dt>Reason</dt>
                      <dd>{reviewing.review_reason}</dd>
                    </>
                  )}
                </dl>
              </section>
            )}
            {(rows ?? []).filter(
              (x) => x.tenant_id === reviewing.tenant_id && x.id !== reviewing.id,
            ).length > 0 && (
              <section className="drawer-section">
                <h3>Other checks from this business</h3>
                <ul className="list">
                  {(rows ?? [])
                    .filter((x) => x.tenant_id === reviewing.tenant_id && x.id !== reviewing.id)
                    .map((x) => (
                      <li key={x.id}>
                        <span>{label(x.criterion)}</span>
                        <Badge tone={tone(x.status)}>{label(x.status)}</Badge>
                      </li>
                    ))}
                </ul>
              </section>
            )}
            <p className="muted small" style={{ margin: 0 }}>
              Approving updates the business&rsquo;s Barakah Amanah Index straight away. Every
              decision is recorded in the staff audit log.
            </p>
          </>
        )}
      </Drawer>

      <Modal
        open={Boolean(rejecting)}
        onClose={() => setRejecting(null)}
        title="Reject KYC submission"
      >
        <form onSubmit={reject} style={{ display: 'grid', gap: 14 }}>
          <TextField
            label="Rejection reason (shown to the business)"
            name="reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Document is blurred or TIN does not match registered name"
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busyId === rejecting?.id}>
              Reject
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
