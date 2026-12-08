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
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { act, ApiError, download, fetchBlob, get } from '@/lib/api';

interface KycDocument {
  id: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
}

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
  documents?: KycDocument[];
}

const ALL_CRITERIA: Array<{ key: string; label: string }> = [
  { key: 'business_registration', label: 'Business Registration (CAC)' },
  { key: 'tax_identification', label: 'Tax Identification (TIN)' },
  { key: 'director_id', label: 'Director / Owner Identity' },
  { key: 'bank_account_ownership', label: 'Bank Account Ownership' },
  { key: 'physical_address', label: 'Physical Business Address' },
  { key: 'shariah_activity', label: 'Shari’ah Activity Declaration' },
];

const criterionLabel = (key: string) =>
  ALL_CRITERIA.find((c) => c.key === key)?.label ??
  key.replace(/_/g, ' ').replace(/^\w/, (x) => x.toUpperCase());

const tone = (s: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' => {
  if (s === 'approved') return 'success';
  if (s === 'pending') return 'info';
  if (s === 'rejected' || s === 'revoked') return 'danger';
  return 'neutral';
};

const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('en-NG', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '—';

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
      get<{ items: KycRow[]; total: number }>(`/admin/kyc?status=${scope}&limit=200&offset=0`)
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

  // Group all verification criteria by customer so every criterion appears on one consolidated page per business
  const grouped = useMemo(() => {
    const map = new Map<
      string,
      { tenantId: string; companyName: string; byCriterion: Map<string, KycRow> }
    >();
    for (const r of rows ?? []) {
      let g = map.get(r.tenant_id);
      if (!g) {
        g = { tenantId: r.tenant_id, companyName: r.company_name, byCriterion: new Map() };
        map.set(r.tenant_id, g);
      }
      g.byCriterion.set(r.criterion, r);
    }
    return [...map.values()];
  }, [rows]);

  const previewDoc = async (row: KycRow, doc: KycDocument) => {
    try {
      const blob = await fetchBlob(`/admin/kyc/${row.tenant_id}/${row.id}/documents/${doc.id}`);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      toast((e as Error).message, 'danger');
    }
  };

  const downloadDoc = async (row: KycRow, doc: KycDocument) => {
    try {
      await download(`/admin/kyc/${row.tenant_id}/${row.id}/documents/${doc.id}`, doc.fileName);
    } catch (e) {
      toast((e as Error).message, 'danger');
    }
  };

  const approve = async (row: KycRow) => {
    setBusyId(row.id);
    try {
      await act('POST', `/admin/kyc/${row.tenant_id}/${row.criterion}/review`, {
        decision: 'approved',
      });
      toast(`Approved ${criterionLabel(row.criterion)} for ${row.company_name}`, 'success');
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
      toast(`Rejected ${criterionLabel(rejecting.criterion)}`, 'info');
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
        title="KYC Review"
        sub="Review all verification criteria and uploaded documents for each customer on a single page. Approvals immediately update the business's Barakah Amanah Index."
        actions={
          <div className="segmented">
            <button
              type="button"
              aria-pressed={scope === 'pending'}
              onClick={() => setScope('pending')}
            >
              Businesses with pending checks
            </button>
            <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
              All businesses
            </button>
          </div>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}

      {!rows ? (
        <Skeleton lines={6} />
      ) : grouped.length === 0 ? (
        <Card>
          <EmptyState icon="shield-check" title="No KYC submissions waiting">
            Business verification documents will appear here as soon as a customer submits them.
          </EmptyState>
        </Card>
      ) : (
        <div style={{ display: 'grid', gap: 18 }}>
          {grouped.map((g) => {
            const extraKeys = [...g.byCriterion.keys()].filter(
              (k) => !ALL_CRITERIA.some((c) => c.key === k),
            );
            const criteriaList = [
              ...ALL_CRITERIA,
              ...extraKeys.map((k) => ({ key: k, label: criterionLabel(k) })),
            ];
            const approvedCount = criteriaList.filter(
              (c) => g.byCriterion.get(c.key)?.status === 'approved',
            ).length;
            const pendingCount = criteriaList.filter(
              (c) => g.byCriterion.get(c.key)?.status === 'pending',
            ).length;

            return (
              <Card key={g.tenantId}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                    marginBottom: 14,
                  }}
                >
                  <div>
                    <Link className="link" href={`/companies/${g.tenantId}`}>
                      <strong style={{ fontSize: '1.05rem' }}>{g.companyName}</strong>
                    </Link>
                    <div className="small muted">
                      {approvedCount} of {criteriaList.length} criteria approved
                      {pendingCount > 0 ? ` · ${pendingCount} awaiting review` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Badge tone={approvedCount === criteriaList.length ? 'success' : 'info'}>
                      {approvedCount}/{criteriaList.length} verified
                    </Badge>
                    {pendingCount > 0 && <Badge tone="warning">{pendingCount} pending</Badge>}
                  </div>
                </div>

                <div className="table-wrap stack">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Verification Criterion</th>
                        <th>Status</th>
                        <th>Reference &amp; Notes</th>
                        <th>Uploaded Document</th>
                        <th>Submitted</th>
                        <th className="num-col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {criteriaList.map((crit) => {
                        const r = g.byCriterion.get(crit.key);
                        const docs = r?.documents ?? [];
                        return (
                          <tr key={crit.key}>
                            <td>
                              <strong>{crit.label}</strong>
                            </td>
                            <td>
                              {r ? (
                                <Badge tone={tone(r.status)}>{r.status}</Badge>
                              ) : (
                                <Badge tone="neutral">Not submitted</Badge>
                              )}
                            </td>
                            <td className="small">
                              {r ? (
                                <>
                                  {r.reference_no && (
                                    <div>
                                      Ref: <code>{r.reference_no}</code>
                                    </div>
                                  )}
                                  {r.evidence_note && (
                                    <div className="muted">{r.evidence_note}</div>
                                  )}
                                  {r.review_reason && (
                                    <div style={{ color: 'var(--danger-text)' }}>
                                      Note: {r.review_reason}
                                    </div>
                                  )}
                                  {!r.reference_no && !r.evidence_note && !r.review_reason && '—'}
                                </>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                            <td>
                              {docs.length > 0 ? (
                                <div style={{ display: 'grid', gap: 6 }}>
                                  {docs.map((doc) => (
                                    <div
                                      key={doc.id}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 6,
                                        flexWrap: 'wrap',
                                      }}
                                    >
                                      <span className="small" style={{ fontWeight: 500 }}>
                                        {doc.fileName}
                                      </span>
                                      <Button
                                        small
                                        variant="secondary"
                                        onClick={() => void previewDoc(r!, doc)}
                                      >
                                        View
                                      </Button>
                                      <Button
                                        small
                                        variant="ghost"
                                        onClick={() => void downloadDoc(r!, doc)}
                                      >
                                        Download
                                      </Button>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span className="small muted">No file uploaded</span>
                              )}
                            </td>
                            <td className="small">{when(r?.submitted_at)}</td>
                            <td className="num-col">
                              {r ? (
                                <div className="actions" style={{ justifyContent: 'flex-end' }}>
                                  {r.status !== 'approved' && (
                                    <Button
                                      small
                                      loading={busyId === r.id}
                                      onClick={() => void approve(r)}
                                    >
                                      Approve
                                    </Button>
                                  )}
                                  {r.status !== 'rejected' && (
                                    <Button
                                      small
                                      variant="danger"
                                      onClick={() => {
                                        setRejecting(r);
                                        setReason(r.review_reason ?? '');
                                      }}
                                    >
                                      Reject
                                    </Button>
                                  )}
                                </div>
                              ) : (
                                <span className="small muted">Awaiting upload</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(rejecting)}
        title={`Reject ${rejecting ? criterionLabel(rejecting.criterion) : ''} · ${rejecting?.company_name ?? ''}`}
        onClose={() => setRejecting(null)}
      >
        <form onSubmit={reject} className="stack-form">
          <TextField
            label="Reason for rejection (shown to the business)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busyId === rejecting?.id}>
              Confirm rejection
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
