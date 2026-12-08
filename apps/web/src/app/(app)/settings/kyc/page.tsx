'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  Modal,
  PageHead,
  RowActions,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import type { KycCriterionKey, KycStatus } from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Attachments, MAX_ATTACHMENT_BYTES, toBase64 } from '@/components/attachments';
import { api } from '@/lib/api';
import { invalidateApi, useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface KycItem {
  id: string | null;
  criterion: KycCriterionKey;
  label: string;
  points: number;
  mandatory: boolean;
  status: KycStatus;
  referenceNo: string | null;
  evidenceNote: string | null;
  submittedAt: string | null;
  reviewReason: string | null;
  expiresAt: string | null;
}

interface AmanahKycSummary {
  kyc: KycItem[];
  score: {
    kycScore: number;
    mandatoryKycComplete: boolean;
  };
}

const kycTone = (s: KycStatus): 'success' | 'warning' | 'danger' | 'info' | 'neutral' => {
  if (s === 'approved') return 'success';
  if (s === 'pending') return 'info';
  if (s === 'rejected' || s === 'revoked') return 'danger';
  if (s === 'expired') return 'warning';
  return 'neutral';
};

export default function OrganizationKycPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<AmanahKycSummary>('/amanah/summary');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<KycItem | null>(null);
  const [refNo, setRefNo] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const openSubmit = (item: KycItem) => {
    setEditing(item);
    setRefNo(item.referenceNo ?? '');
    setNote(item.evidenceNote ?? '');
    setFile(null);
  };

  const submitKyc = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (refNo.trim().length < 2) {
      toast('Enter the reference or registration number', 'danger');
      return;
    }
    // a first submission needs evidence; an update keeps the documents already uploaded
    if (!editing.id && !file) {
      toast('Upload a supporting document', 'danger');
      return;
    }
    if (file && file.size > MAX_ATTACHMENT_BYTES) {
      toast('Supporting document must be under 10 MB', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api<{ items: KycItem[] }>(`/amanah/kyc/${editing.criterion}`, {
        method: 'POST',
        body: {
          referenceNo: refNo.trim(),
          evidenceNote: note.trim() || undefined,
          // sent with the submission, so the check is never saved without its evidence
          document: file ? { name: file.name, dataBase64: await toBase64(file) } : undefined,
        },
      });
      await invalidateApi(qc, '/amanah/summary');
      toast(`${editing.label} submitted for verification`, 'success');
      setEditing(null);
      setFile(null);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const d = q.data;
  const approvedCount = d ? d.kyc.filter((x) => x.status === 'approved').length : 0;
  const totalCount = d ? d.kyc.length : 6;

  return (
    <>
      <PageHead
        title="KYC & Business Verification"
        sub="Complete verification once for your organization. Approved checks automatically power the Barakah Amanah Index and the Barakah Vendor Network."
      />

      {q.isLoading && (
        <div className="stats">
          <Card>
            <Skeleton />
          </Card>
          <Card>
            <Skeleton />
          </Card>
          <Card>
            <Skeleton />
          </Card>
        </div>
      )}

      {q.isError && <Alert tone="danger">{q.error.message}</Alert>}

      {d && (
        <>
          <div className="stats">
            <Stat
              label="Verified Criteria"
              value={`${approvedCount} / ${totalCount}`}
              icon="shield-check"
              tone={d.score.mandatoryKycComplete ? undefined : 'danger'}
              hint={
                d.score.mandatoryKycComplete
                  ? 'All mandatory checks approved'
                  : `${totalCount - approvedCount} remaining`
              }
            />
            <Stat
              label="Amanah Index KYC Points"
              value={`${d.score.kycScore.toFixed(1)} / 30`}
              icon="circle-check"
              hint="Contributes 30% to your Barakah Amanah Index"
            />
            <Stat
              label="Verification Status"
              value={d.score.mandatoryKycComplete ? 'Verified' : 'Incomplete'}
              icon="building-2"
              hint="Shared across Funding & Vendor Network"
            />
          </div>

          <Card>
            <div className="card-head">
              <div>
                <h2>Mandatory Business & Identity Checks</h2>
                <p className="small muted">
                  Points and verified status are granted once each check is approved by the platform
                  verification team.
                </p>
              </div>
              <Badge tone={d.score.mandatoryKycComplete ? 'success' : 'warning'}>
                {d.score.mandatoryKycComplete ? 'KYC complete' : 'Action needed'}
              </Badge>
            </div>
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Verification criterion</th>
                    <th className="num-col">Points</th>
                    <th>Reference</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {d.kyc.map((item) => (
                    <tr key={item.criterion}>
                      <td>
                        <strong>{item.label}</strong>
                        {item.reviewReason && (
                          <div className="small muted">{item.reviewReason}</div>
                        )}
                      </td>
                      <td className="num-col num">{item.points}</td>
                      <td>{item.referenceNo ?? <span className="muted">—</span>}</td>
                      <td>
                        <Badge tone={kycTone(item.status)}>{item.status.replace('_', ' ')}</Badge>
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={item.label}
                          actions={[
                            {
                              label: item.status === 'not_submitted' ? 'Submit' : 'Update',
                              hidden: !(can('org:settings:edit') && item.status !== 'approved'),
                              onSelect: () => openSubmit(item),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Alert tone="info">
            Your KYC verification is connected to{' '}
            <Link className="link" href="/halal-finance/funding">
              Halal Finance → Funding
            </Link>{' '}
            (Barakah Amanah Index) and your{' '}
            <Link className="link" href="/vendor">
              Barakah Vendor Network
            </Link>{' '}
            profile.
          </Alert>
        </>
      )}

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? editing.label : 'Submit verification'}
      >
        <form onSubmit={submitKyc} style={{ display: 'grid', gap: 16 }}>
          <TextField
            label="Reference / Registration Number"
            name="referenceNo"
            value={refNo}
            onChange={(e) => setRefNo(e.target.value)}
            placeholder="e.g. RC-1489203, TIN, NIN, or account reference"
            required
            minLength={2}
            maxLength={120}
          />
          <TextField
            label="Verification Notes / Evidence Details"
            name="evidenceNote"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional details for the verification officer"
          />
          <div className="field">
            <label htmlFor="kyc-doc-file">
              Upload supporting document (PDF, PNG, JPG — max 10 MB)
              {editing?.id ? ' — optional, your earlier documents are kept' : ''}
            </label>
            <input
              id="kyc-doc-file"
              className="input"
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              required={!editing?.id}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              style={{ paddingBlock: 8 }}
            />
          </div>
          {editing?.id && (
            <Attachments
              type="kyc"
              id={editing.id}
              canAdd={can('org:settings:edit')}
              title="Uploaded evidence"
            />
          )}
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Submit for verification
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
