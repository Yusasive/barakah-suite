'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  PageHead,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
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
  review_reason: string | null;
}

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
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<KycRow | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(
    () =>
      get<{ items: KycRow[] }>(`/admin/kyc?status=${scope}`)
        .then((r) => {
          setRows(r.items);
          setError(null);
        })
        .catch((e: ApiError) => setError(e.message)),
    [scope],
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
              onClick={() => setScope('pending')}
            >
              Pending
            </button>
            <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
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
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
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
        </Card>
      )}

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
