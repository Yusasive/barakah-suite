'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  SelectField,
  Skeleton,
  TextAreaField,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { PAGE_SIZE, Pager } from '@/components/console';
import { act, get } from '@/lib/api';
import {
  type AdminApplication,
  APP_TONE,
  FACILITY_STRUCTURE_LABELS,
  FUNDING_NEED_LABELS,
  REJECTION_CATEGORIES,
  REJECTION_CATEGORY_LABELS,
  type RejectionCategory,
} from '@/lib/funding-admin';
import {
  FacilityModal,
  loadError,
  type OnError,
  useCompanies,
  useFundingAction,
  usePartners,
} from './shared';

const FILTERS = ['all', 'submitted', 'under_review', 'approved', 'disbursed', 'rejected'] as const;

/** AFCR disbursements: review financing applications and disburse the approved ones (ADM-07). */
export function DisbursementsTab({ onError }: { onError: OnError }) {
  const { busyId, run } = useFundingAction();
  const { partners } = usePartners(onError);
  const companies = useCompanies();
  const [rows, setRows] = useState<AdminApplication[] | null>(null);
  const [total, setTotal] = useState<number>();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [offset, setOffset] = useState(0);
  const [rejectTarget, setRejectTarget] = useState<AdminApplication | null>(null);
  const [rejectCategory, setRejectCategory] = useState<RejectionCategory>('partner_policy');
  const [infoTarget, setInfoTarget] = useState<AdminApplication | null>(null);
  const [note, setNote] = useState('');
  const [disburseTarget, setDisburseTarget] = useState<AdminApplication | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await get<{ applications: AdminApplication[]; total: number }>(
        `/admin/funding/afcr-applications?status=${filter}&limit=${PAGE_SIZE}&offset=${offset}`,
      );
      setRows(r.applications);
      setTotal(r.total);
      onError(null);
    } catch (e) {
      onError(loadError(e));
    }
  }, [filter, offset, onError]);
  useEffect(() => {
    void load();
  }, [load]);

  const review = (a: AdminApplication, action: 'start_review' | 'approve') =>
    run(a.id, () => act('POST', `/admin/funding/applications/${a.id}/review`, { action }), {
      message: `Application ${a.applicationNo} updated`,
    }).then(async (ok) => {
      if (ok) await load();
    });

  const submitReject = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const t = rejectTarget;
    const ok = await run(
      t.id,
      () =>
        act('POST', `/admin/funding/applications/${t.id}/review`, {
          action: 'reject',
          rejectionCategory: rejectCategory,
          decisionNote: note,
        }),
      { message: `Recorded non-punitive rejection for ${t.applicationNo}`, tone: 'info' },
    );
    if (ok) {
      setRejectTarget(null);
      setNote('');
      await load();
    }
  };

  const submitInfo = async (e: FormEvent) => {
    e.preventDefault();
    if (!infoTarget) return;
    const t = infoTarget;
    const ok = await run(
      t.id,
      () =>
        act('POST', `/admin/funding/applications/${t.id}/review`, {
          action: 'request_info',
          decisionNote: note,
        }),
      { message: `Requested information on ${t.applicationNo}`, tone: 'info' },
    );
    if (ok) {
      setInfoTarget(null);
      setNote('');
      await load();
    }
  };

  return (
    <>
      <Card>
        <div className="card-head">
          <div>
            <h2>Financing Applications</h2>
            <p className="small muted">
              Rejections are strictly non-punitive and never alter the tenant&rsquo;s AFCR or BAI.
            </p>
          </div>
          <div className="segmented">
            {FILTERS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={filter === s}
                onClick={() => {
                  setFilter(s);
                  setOffset(0);
                }}
              >
                {s.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </div>

        {!rows ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <EmptyState icon="hand-coins" title="No financing applications">
            Submitted business financing applications will appear here for partner routing and
            review.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Application</th>
                  <th>Company</th>
                  <th>Structure &amp; Need</th>
                  <th className="num-col">Requested</th>
                  <th className="num-col">BAI at Submit</th>
                  <th>Status</th>
                  <th className="num-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong className="num">{a.applicationNo}</strong>
                      <div className="small muted">{a.title}</div>
                    </td>
                    <td>
                      <div>{a.companyName}</div>
                      <div className="small muted">{a.partnerName ?? 'Unassigned'}</div>
                    </td>
                    <td>
                      <div>{FACILITY_STRUCTURE_LABELS[a.facilityStructure]}</div>
                      <div className="small muted">
                        {FUNDING_NEED_LABELS[a.fundingNeed]} · {a.preferredTenureMonths}m
                      </div>
                    </td>
                    <td className="num num-col">{formatNaira(a.requestedAmountKobo)}</td>
                    <td className="num num-col">
                      {a.snapshotEffectiveScore !== null
                        ? `${a.snapshotEffectiveScore.toFixed(1)}`
                        : '—'}
                    </td>
                    <td>
                      <Badge tone={APP_TONE[a.status]}>{a.status.replace(/_/g, ' ')}</Badge>
                    </td>
                    <td className="num-col">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        {a.status === 'submitted' && (
                          <Button
                            small
                            variant="secondary"
                            loading={busyId === a.id}
                            onClick={() => void review(a, 'start_review')}
                          >
                            Start review
                          </Button>
                        )}
                        {(a.status === 'submitted' ||
                          a.status === 'under_review' ||
                          a.status === 'more_info_needed') && (
                          <>
                            <Button
                              small
                              loading={busyId === a.id}
                              onClick={() => void review(a, 'approve')}
                            >
                              Approve
                            </Button>
                            <Button
                              small
                              variant="secondary"
                              onClick={() => {
                                setInfoTarget(a);
                                setNote('');
                              }}
                            >
                              Request info
                            </Button>
                            <Button
                              small
                              variant="danger"
                              onClick={() => {
                                setRejectTarget(a);
                                setRejectCategory('partner_policy');
                                setNote('');
                              }}
                            >
                              Reject
                            </Button>
                          </>
                        )}
                        {a.status === 'approved' && (
                          <Button small onClick={() => setDisburseTarget(a)}>
                            Disburse facility
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager total={total} offset={offset} onChange={setOffset} noun="applications" />
      </Card>

      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title={`Reject ${rejectTarget?.applicationNo ?? ''} (Non-Punitive)`}
      >
        <form onSubmit={submitReject} style={{ display: 'grid', gap: 14 }}>
          <Alert tone="info">
            Application rejection is non-punitive and will not penalize the business&rsquo;s Amanah
            Index or compliance standing.
          </Alert>
          <SelectField
            label="Rejection category"
            value={rejectCategory}
            onChange={(e) => setRejectCategory(e.target.value as RejectionCategory)}
          >
            {REJECTION_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {REJECTION_CATEGORY_LABELS[c]}
              </option>
            ))}
          </SelectField>
          <TextAreaField
            label="Explanation for the business"
            required
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busyId === rejectTarget?.id}>
              Confirm rejection
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(infoTarget)}
        onClose={() => setInfoTarget(null)}
        title={`Request More Info · ${infoTarget?.applicationNo ?? ''}`}
      >
        <form onSubmit={submitInfo} style={{ display: 'grid', gap: 14 }}>
          <TextAreaField
            label="What additional documentation or clarification is needed?"
            required
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setInfoTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === infoTarget?.id}>
              Send request
            </Button>
          </div>
        </form>
      </Modal>

      <FacilityModal
        open={disburseTarget !== null}
        application={disburseTarget}
        partners={partners ?? []}
        companies={companies}
        onClose={() => setDisburseTarget(null)}
        onSaved={() => void load()}
      />
    </>
  );
}
