'use client';

import {
  Icon,
  Alert,
  Badge,
  Button,
  buttonClass,
  Card,
  formatNaira,
  Modal,
  PageHead,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import type { FundingApplicationStatus, FundingProductKey } from '@/lib/funding-types';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { act, ApiError, download, get } from '@/lib/api';

interface AdminAppDetail {
  application: {
    id: string;
    reference: string | null;
    companyName: string | null;
    productKey: FundingProductKey;
    productName: string;
    categoryKey: string;
    status: FundingApplicationStatus;
    applicantProfile: Record<string, any>;
    answers: Record<string, unknown>;
    requestedAmountKobo: number;
    vendorId: string | null;
    vendorName: string | null;
    vendorCode: string | null;
    priceSource: string | null;
    quotationReference: string | null;
    supplierVerification: Record<string, any>;
    eligibilityScore: number | null;
    eligibilityBand: string | null;
    eligibilityCheckedAt: string | null;
    eligibilityResult: Record<string, any>;
    infoRequestMessage: string | null;
    applicantResponse: string | null;
    materialCorrectionPending: boolean;
    materialCorrectionSummary: string | null;
    decisionReason: string | null;
    reviewedByName: string | null;
    decidedAt: string | null;
    submittingUserName: string | null;
    submittingUserEmail: string | null;
    submittedAt: string | null;
  };
  calculations: Record<string, unknown>;
  vendor: {
    id: string;
    vendor_code: string;
    trading_name: string;
    business_type: string;
    category: string;
    contact_phone: string | null;
    contact_email: string | null;
    state: string | null;
    verification_status: string;
  } | null;
  attachments: Array<{
    id: string;
    fileName: string;
    mime: string;
    size: number;
    uploadedAt: string;
    scanStatus: string;
  }>;
  events: Array<{
    id: string;
    eventType: string;
    actorKind: string;
    actorName: string;
    isInternal: boolean;
    isMaterialChange: boolean;
    message: string | null;
    createdAt: string;
  }>;
}

const STATUS_TONE: Record<
  FundingApplicationStatus,
  'neutral' | 'info' | 'warning' | 'success' | 'danger'
> = {
  draft: 'neutral',
  submitted: 'info',
  under_review: 'info',
  additional_info_required: 'warning',
  approved: 'success',
  declined: 'danger',
  withdrawn: 'neutral',
};

export default function AdminFundingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [data, setData] = useState<AdminAppDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [infoOpen, setInfoOpen] = useState(false);
  const [infoMsg, setInfoMsg] = useState('');

  const [declineOpen, setDeclineOpen] = useState(false);
  const [declineReason, setDeclineReason] = useState('');

  const [noteText, setNoteText] = useState('');
  const [corrOpen, setCorrOpen] = useState(false);
  const [corrSummary, setCorrSummary] = useState('');
  const [corrMaterial, setCorrMaterial] = useState(true);

  const [checks, setChecks] = useState({
    quotationConfirmed: false,
    priceConfirmed: false,
    quantityConfirmed: false,
    stockAvailableConfirmed: false,
    supplierConfirmed: false,
    notes: '',
  });

  const load = useCallback(
    () =>
      get<AdminAppDetail>(`/admin/funding/applications/${id}`)
        .then((r) => {
          setData(r);
          const sv = r.application.supplierVerification ?? {};
          setChecks({
            quotationConfirmed: Boolean(sv.quotationConfirmed),
            priceConfirmed: Boolean(sv.priceConfirmed),
            quantityConfirmed: Boolean(sv.quantityConfirmed),
            stockAvailableConfirmed: Boolean(sv.stockAvailableConfirmed),
            supplierConfirmed: Boolean(sv.supplierConfirmed),
            notes: String(sv.notes ?? ''),
          });
          setError(null);
        })
        .catch((e: ApiError) => setError(e.message)),
    [id],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (path: string, body: unknown, msg: string) => {
    setBusy(true);
    try {
      await act('POST', `/admin/funding/applications/${id}/${path}`, body);
      toast(msg, 'success');
      await load();
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  if (!data && !error) return <Skeleton lines={8} />;
  if (error || !data) return <Alert tone="danger">{error ?? 'Not found'}</Alert>;

  const { application: app, calculations, vendor, attachments, events } = data;
  const isMurabaha = app.productKey === 'murabaha' || app.productKey === 'micro_murabaha';
  const activeReview = ['submitted', 'under_review', 'additional_info_required'].includes(
    app.status,
  );
  const profile = app.applicantProfile ?? {};

  return (
    <>
      <div>
        <Link className={buttonClass('ghost', true)} href="/funding">
          <Icon name="arrow-left" size="sm" />
          Back to funding queue
        </Link>
      </div>

      <PageHead
        title={`${app.reference ?? 'Draft'} · ${app.productName}`}
        sub={`${app.companyName ?? profile.businessName ?? 'Business'} · Submitted by ${app.submittingUserName ?? profile.applicantName ?? '—'}`}
        actions={
          <div className="actions">
            <Badge tone={STATUS_TONE[app.status]}>{app.status.replace(/_/g, ' ')}</Badge>
            {app.status === 'submitted' && (
              <Button
                loading={busy}
                onClick={() => runAction('start-review', {}, 'Application moved to Under Review')}
              >
                Start review
              </Button>
            )}
            {activeReview && (
              <>
                <Button variant="secondary" onClick={() => setInfoOpen(true)}>
                  Request more info
                </Button>
                <Button variant="secondary" onClick={() => setCorrOpen(true)}>
                  Log correction
                </Button>
                <Button
                  loading={busy}
                  disabled={app.materialCorrectionPending}
                  onClick={() => runAction('approve', {}, 'Approved at application-review stage')}
                >
                  Approve
                </Button>
                <Button variant="danger" onClick={() => setDeclineOpen(true)}>
                  Decline
                </Button>
              </>
            )}
          </div>
        }
      />

      {app.materialCorrectionPending && (
        <Alert tone="warning">
          <strong>Approval paused:</strong> Material correction pending applicant confirmation —{' '}
          {app.materialCorrectionSummary}
        </Alert>
      )}

      {app.applicantResponse && (
        <Alert tone="info">
          <strong>Latest applicant response:</strong> {app.applicantResponse}
        </Alert>
      )}

      <div className="cols-2">
        <Card>
          <div className="card-head">
            <h2>Business Profile & Eligibility</h2>
            {app.eligibilityScore !== null && (
              <Badge tone="success">
                BAI {app.eligibilityScore.toFixed(1)} ({app.eligibilityBand})
              </Badge>
            )}
          </div>
          <dl className="kv compact">
            <dt>Business</dt>
            <dd>{app.companyName || profile.businessName || '—'}</dd>
            <dt>Category</dt>
            <dd>{profile.businessCategory || '—'}</dd>
            <dt>State / Address</dt>
            <dd>{[profile.address, profile.state].filter(Boolean).join(', ') || '—'}</dd>
            <dt>Contact</dt>
            <dd>{[profile.phone, profile.email].filter(Boolean).join(' · ') || '—'}</dd>
            <dt>Eligibility check time</dt>
            <dd>
              {app.eligibilityCheckedAt
                ? new Date(app.eligibilityCheckedAt).toLocaleString('en-NG')
                : '—'}
            </dd>
          </dl>
        </Card>

        <Card>
          <div className="card-head">
            <h2>Calculations & Summary</h2>
          </div>
          <dl className="kv compact">
            <dt>Requested / Estimated</dt>
            <dd className="money">{formatNaira(String(app.requestedAmountKobo))}</dd>
            {calculations.kind === 'murabaha_cost' && (
              <>
                <dt>Quantity × Unit price</dt>
                <dd>
                  {String(calculations.quantity)} ×{' '}
                  {formatNaira(String(calculations.unitPriceKobo))} ={' '}
                  <strong>{formatNaira(String(calculations.estimatedCostKobo))}</strong>
                </dd>
                <dt>Price source</dt>
                <dd>{String(calculations.priceSource).replace(/_/g, ' ')}</dd>
              </>
            )}
            {calculations.kind === 'musharakah_split' && (
              <>
                <dt>Total project cost</dt>
                <dd className="money">{formatNaira(String(calculations.totalProjectCostKobo))}</dd>
                <dt>Applicant / Financier ratio</dt>
                <dd>
                  {String(calculations.applicantSharePercent)}% /{' '}
                  {String(calculations.bankSharePercent)}%
                </dd>
              </>
            )}
          </dl>
        </Card>
      </div>

      {isMurabaha && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Murabaha Transaction & Supplier Verification</h2>
              <p className="small muted">
                Confirm vendor, quotation, price, quantity, and stock availability before approval.
              </p>
            </div>
            {vendor && (
              <Badge tone="success">
                {vendor.trading_name} ({vendor.vendor_code})
              </Badge>
            )}
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            <label className="check-row">
              <input
                type="checkbox"
                checked={checks.quotationConfirmed}
                onChange={(e) => setChecks({ ...checks, quotationConfirmed: e.target.checked })}
              />
              <span>Quotation / catalogue price verified</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={checks.priceConfirmed}
                onChange={(e) => setChecks({ ...checks, priceConfirmed: e.target.checked })}
              />
              <span>Unit price & total estimated cost confirmed</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={checks.quantityConfirmed}
                onChange={(e) => setChecks({ ...checks, quantityConfirmed: e.target.checked })}
              />
              <span>Quantity confirmed for transaction</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={checks.stockAvailableConfirmed}
                onChange={(e) =>
                  setChecks({ ...checks, stockAvailableConfirmed: e.target.checked })
                }
              />
              <span>Stock availability confirmed</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={checks.supplierConfirmed}
                onChange={(e) => setChecks({ ...checks, supplierConfirmed: e.target.checked })}
              />
              <span>Verified supplier confirmation obtained</span>
            </label>
            <TextField
              label="Supplier verification notes"
              value={checks.notes}
              onChange={(e) => setChecks({ ...checks, notes: e.target.value })}
            />
            <div className="actions">
              <Button
                small
                loading={busy}
                onClick={() => runAction('supplier-check', checks, 'Supplier confirmation saved')}
              >
                Save supplier confirmation
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card>
        <div className="card-head">
          <h2>Submitted Answers</h2>
        </div>
        <dl className="kv compact">
          {Object.entries(app.answers).map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt>{k.replace(/([A-Z])/g, ' $1')}</dt>
              <dd style={{ whiteSpace: 'pre-wrap' }}>
                {isDocumentRef(v) ? (
                  <button
                    type="button"
                    className="link"
                    onClick={() =>
                      void download(
                        `/admin/funding/applications/${id}/attachments/${v.attachmentId}`,
                        v.fileName,
                      )
                    }
                  >
                    {v.fileName}
                  </button>
                ) : k.endsWith('Kobo') ? (
                  formatNaira(String(v ?? 0))
                ) : typeof v === 'boolean' ? (
                  v ? (
                    'Yes'
                  ) : (
                    'No'
                  )
                ) : (
                  String(v ?? '—')
                )}
              </dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card>
        <div className="card-head">
          <h2>Supporting Documents ({attachments.length})</h2>
        </div>
        {attachments.length === 0 ? (
          <p className="small muted">No supporting documents uploaded.</p>
        ) : (
          <ul className="list">
            {attachments.map((att) => (
              <li key={att.id}>
                <span>
                  <strong>{att.fileName}</strong>{' '}
                  <span className="small muted">
                    ({Math.max(1, Math.round(att.size / 1024))} KB)
                  </span>
                </span>
                <Button
                  small
                  variant="secondary"
                  onClick={() =>
                    void download(
                      `/admin/funding/applications/${id}/attachments/${att.id}`,
                      att.fileName,
                    )
                  }
                >
                  Download
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <h2>Activity History & Internal Notes</h2>
        </div>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!noteText.trim()) return;
            void runAction('notes', { note: noteText }, 'Internal note added').then(() =>
              setNoteText(''),
            );
          }}
          style={{ display: 'grid', gap: 10, marginBlockEnd: 16 }}
        >
          <TextAreaField
            label="Add internal reviewer note (staff-only)"
            rows={2}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
          />
          <div className="actions">
            <Button small type="submit" variant="secondary" loading={busy}>
              Add internal note
            </Button>
          </div>
        </form>
        <ul className="list">
          {events.map((ev) => (
            <li key={ev.id} style={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
              <div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <strong>{ev.eventType.replace(/_/g, ' ')}</strong>
                  <span className="small muted">{ev.actorName}</span>
                  {ev.isInternal && <Badge tone="neutral">Internal note</Badge>}
                  {ev.isMaterialChange && <Badge tone="warning">Material change</Badge>}
                </div>
                {ev.message && <div className="small">{ev.message}</div>}
              </div>
              <span className="small muted">{new Date(ev.createdAt).toLocaleString('en-NG')}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Modal open={infoOpen} onClose={() => setInfoOpen(false)} title="Request more information">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void runAction('request-info', { message: infoMsg }, 'Information request sent').then(
              () => {
                setInfoOpen(false);
                setInfoMsg('');
              },
            );
          }}
          style={{ display: 'grid', gap: 12 }}
        >
          <TextAreaField
            label="Information or documents required from applicant"
            rows={3}
            required
            value={infoMsg}
            onChange={(e) => setInfoMsg(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setInfoOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Send request
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={declineOpen} onClose={() => setDeclineOpen(false)} title="Decline application">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void runAction('decline', { reason: declineReason }, 'Application declined').then(
              () => {
                setDeclineOpen(false);
                setDeclineReason('');
              },
            );
          }}
          style={{ display: 'grid', gap: 12 }}
        >
          <TextAreaField
            label="Reason for declining (sent to customer)"
            rows={3}
            required
            value={declineReason}
            onChange={(e) => setDeclineReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDeclineOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busy}>
              Confirm decline
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={corrOpen} onClose={() => setCorrOpen(false)} title="Log correction">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void runAction(
              'corrections',
              { summary: corrSummary, material: corrMaterial },
              'Correction recorded',
            ).then(() => {
              setCorrOpen(false);
              setCorrSummary('');
            });
          }}
          style={{ display: 'grid', gap: 12 }}
        >
          <TextAreaField
            label="Summary of correction"
            rows={3}
            required
            value={corrSummary}
            onChange={(e) => setCorrSummary(e.target.value)}
          />
          <label className="check-row">
            <input
              type="checkbox"
              checked={corrMaterial}
              onChange={(e) => setCorrMaterial(e.target.checked)}
            />
            <span>Material change (requires applicant confirmation before approval)</span>
          </label>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setCorrOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Record correction
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

/** An answer given as an uploaded document (business plan, CV, ...). */
function isDocumentRef(v: unknown): v is { attachmentId: string; fileName: string } {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { attachmentId?: unknown }).attachmentId === 'string' &&
    typeof (v as { fileName?: unknown }).fileName === 'string'
  );
}
