'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  formatNaira,
  Icon,
  PageHead,
  Skeleton,
  TextAreaField,
  useToast,
} from '@barakah/ui';
import {
  FUNDING_DISCRETION_NOTICE,
  SIMPLE_FUNDING_FORM,
  type FundingApplicationStatus,
  type FundingConfig,
  type FundingProductKey,
} from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Attachments } from '@/components/attachments';
import { BackLink } from '@/components/back-link';
import { FundingConsentDialog } from '@/components/funding/consent-dialog';
import {
  FundingRequestForm,
  fundingRequestProblem,
  SubmittedAnswers,
  type VerifiedVendorOption,
} from '@/components/funding/funding-request-form';
import { api } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';

interface FundingEventRow {
  id: string;
  eventType: string;
  actorKind: string;
  actorName: string;
  isMaterialChange: boolean;
  message: string | null;
  createdAt: string;
}

interface FundingDetailPayload {
  config: FundingConfig;
  notice: string;
  application: {
    id: string;
    reference: string | null;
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
    estimatedCostKobo: number | null;
    priceSource: string | null;
    eligibilityScore: number | null;
    eligibilityBand: string | null;
    eligibilityCheckedAt: string | null;
    infoRequestMessage: string | null;
    applicantResponse: string | null;
    materialCorrectionPending: boolean;
    materialCorrectionSummary: string | null;
    decisionReason: string | null;
    reviewedByName: string | null;
    decidedAt: string | null;
    submittedAt: string | null;
  };
  events: FundingEventRow[];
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

export default function FundingApplicationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const qc = useQueryClient();

  const detailQ = useApi<FundingDetailPayload>(`/funding/applications/${id}`);
  const vendorsQ = useApi<{ vendors: VerifiedVendorOption[] }>('/funding/verified-vendors');

  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [hydrated, setHydrated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [responseText, setResponseText] = useState('');
  const [responding, setResponding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  useEffect(() => {
    if (detailQ.data && !hydrated) {
      setAnswers(detailQ.data.application.answers ?? {});
      setHydrated(true);
    }
  }, [detailQ.data, hydrated]);

  if (detailQ.isPending) return <Skeleton lines={8} />;
  if (detailQ.isError || !detailQ.data) {
    return <Alert tone="danger">{detailQ.error?.message ?? 'Application not found.'}</Alert>;
  }

  const { application: app, config, events } = detailQ.data;
  const isDraft = app.status === 'draft';
  const canWithdraw = config.allowWithdrawalStatuses.includes(app.status);
  const profile = app.applicantProfile ?? {};
  // drafts use the short form; applications sent on the older product forms show what was sent
  const shortForm = isDraft || app.answers?.form === SIMPLE_FUNDING_FORM;

  const startSubmit = () => {
    const problem = fundingRequestProblem(answers);
    if (problem) {
      toast(problem, 'danger');
      return;
    }
    setConsentOpen(true);
  };

  const refresh = async () => {
    await qc.invalidateQueries();
  };

  const saveDraft = async () => {
    setSaving(true);
    try {
      await api(`/funding/applications/${id}`, { method: 'PATCH', body: { answers } });
      await refresh();
      toast('Draft saved', 'success');
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setSaving(false);
    }
  };

  const submitApplication = async (termsVersion: string) => {
    setSubmitting(true);
    try {
      const res = await api<FundingDetailPayload>(`/funding/applications/${id}/submit`, {
        method: 'POST',
        body: { answers, termsVersion },
      });
      setConsentOpen(false);
      await refresh();
      toast(`Application submitted (${res.application.reference})`, 'success');
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const submitResponse = async () => {
    setResponding(true);
    try {
      await api(`/funding/applications/${id}/respond`, {
        method: 'POST',
        body: { response: responseText },
      });
      setResponseText('');
      await refresh();
      toast('Response sent to the financing team', 'success');
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setResponding(false);
    }
  };

  const confirmCorrection = async () => {
    setConfirming(true);
    try {
      await api(`/funding/applications/${id}/confirm-correction`, { method: 'POST', body: {} });
      await refresh();
      toast('Material correction confirmed', 'success');
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setConfirming(false);
    }
  };

  const withdrawApplication = async () => {
    setWithdrawing(true);
    try {
      await api(`/funding/applications/${id}/withdraw`, { method: 'POST', body: {} });
      await refresh();
      toast('Application withdrawn', 'info');
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setWithdrawing(false);
    }
  };

  return (
    <>
      <BackLink fallback={{ href: '/halal-finance/funding', label: 'Back to Funding & BAI' }} />
      <PageHead
        title={`${app.productName} ${app.reference ? `(${app.reference})` : 'Draft'}`}
        sub={
          app.submittedAt
            ? `Submitted ${showDate(app.submittedAt)} · Status: ${app.status.replace(/_/g, ' ')}`
            : 'Pre-filled from your business profile & eligibility assessment.'
        }
        actions={
          <div className="actions">
            <Badge tone={STATUS_TONE[app.status]}>{app.status.replace(/_/g, ' ')}</Badge>
            {canWithdraw && (
              <Button variant="ghost" loading={withdrawing} onClick={withdrawApplication}>
                Withdraw
              </Button>
            )}
          </div>
        }
      />

      {app.status === 'submitted' && (
        <Alert tone="success">
          Application received. Your unique reference is <strong>{app.reference}</strong> (Status:{' '}
          <strong>Submitted</strong>). You can track progress and upload extra documents here at any
          time.
        </Alert>
      )}

      {app.status === 'approved' && (
        <Alert tone="success">
          <strong>Application Approved (Review Stage):</strong>{' '}
          {app.decisionReason || 'Passed application review stage.'}{' '}
          {app.reviewedByName ? `Reviewed by ${app.reviewedByName}.` : ''}
        </Alert>
      )}

      {app.status === 'declined' && (
        <Alert tone="danger">
          <strong>Application Declined:</strong> {app.decisionReason || 'Declined after review.'}
        </Alert>
      )}

      {app.materialCorrectionPending && (
        <Alert tone="warning">
          <div style={{ display: 'grid', gap: 10 }}>
            <div>
              <strong>Action Required — Confirm Material Change:</strong>{' '}
              {app.materialCorrectionSummary}
            </div>
            <div>
              <Button small loading={confirming} onClick={confirmCorrection}>
                Confirm Material Correction
              </Button>
            </div>
          </div>
        </Alert>
      )}

      {app.status === 'additional_info_required' && (
        <Card>
          <div style={{ display: 'grid', gap: 12 }}>
            <Alert tone="warning">
              <strong>Additional Information Requested:</strong> {app.infoRequestMessage}
            </Alert>
            <TextAreaField
              label="Your response to the financing team"
              rows={3}
              value={responseText}
              onChange={(e) => setResponseText(e.target.value)}
              placeholder="Provide the requested clarifications or details, and upload any requested files below."
            />
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button loading={responding} onClick={submitResponse}>
                Submit response
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card>
        <div className="card-head">
          <h2>Applicant & Eligibility Snapshot</h2>
          {app.eligibilityScore !== null && (
            <Badge tone="success">BAI {app.eligibilityScore.toFixed(1)} / 100</Badge>
          )}
        </div>
        <div className="cols-2">
          <dl className="kv compact">
            <dt>Business</dt>
            <dd>{profile.businessName || '—'}</dd>
            <dt>Category</dt>
            <dd>{profile.businessCategory || '—'}</dd>
            <dt>State / Address</dt>
            <dd>{[profile.address, profile.state].filter(Boolean).join(', ') || '—'}</dd>
          </dl>
          <dl className="kv compact">
            <dt>Submitting user</dt>
            <dd>{profile.applicantName || profile.applicantEmail || '—'}</dd>
            <dt>Contact</dt>
            <dd>{[profile.phone, profile.email].filter(Boolean).join(' · ') || '—'}</dd>
            <dt>Amount requested</dt>
            <dd className="money">
              {app.requestedAmountKobo > 0 ? formatNaira(String(app.requestedAmountKobo)) : '—'}
            </dd>
          </dl>
        </div>
      </Card>

      <Card>
        <div className="card-head">
          <h2>{app.productName} application</h2>
        </div>
        {shortForm ? (
          <FundingRequestForm
            productKey={app.productKey}
            answers={answers}
            onChange={setAnswers}
            config={config}
            vendors={vendorsQ.data?.vendors ?? []}
            applicationId={id}
            readOnly={!isDraft}
          />
        ) : (
          <SubmittedAnswers answers={app.answers ?? {}} />
        )}
      </Card>

      {!isDraft && (
        <Attachments
          type="funding_application"
          id={id}
          canAdd={app.status === 'additional_info_required'}
          title="Supporting documents"
        />
      )}

      {isDraft && (
        <Card>
          <div style={{ display: 'grid', gap: 12 }}>
            <Alert tone="info">{FUNDING_DISCRETION_NOTICE}</Alert>
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button variant="secondary" loading={saving} onClick={saveDraft}>
                Save Draft
              </Button>
              <Button loading={submitting} onClick={startSubmit}>
                <Icon name="send" size="sm" /> Submit Application
              </Button>
            </div>
          </div>
        </Card>
      )}

      <FundingConsentDialog
        open={consentOpen}
        busy={submitting}
        onClose={() => setConsentOpen(false)}
        onAgree={(v) => void submitApplication(v)}
      />

      <Card>
        <div className="card-head">
          <h2>Activity History</h2>
        </div>
        {events.length === 0 ? (
          <p className="small muted">No recorded activity yet.</p>
        ) : (
          <ul className="list">
            {events.map((ev) => (
              <li key={ev.id} style={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <div>
                  <strong>{ev.eventType.replace(/_/g, ' ')}</strong> ·{' '}
                  <span className="small muted">{ev.actorName}</span>
                  {ev.message && <div className="small">{ev.message}</div>}
                </div>
                <span className="small muted">{showDate(ev.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
