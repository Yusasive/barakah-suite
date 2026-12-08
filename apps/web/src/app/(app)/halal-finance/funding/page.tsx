'use client';

import {
  Alert,
  Badge,
  Button,
  buttonClass,
  Card,
  EmptyState,
  formatNaira,
  Icon,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  RowActions,
  SelectField,
  Skeleton,
  Stat,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import {
  DISPUTE_CATEGORIES,
  DISPUTE_CATEGORY_LABELS,
  FACILITY_STRUCTURES,
  FACILITY_STRUCTURE_LABELS,
  FUNDING_DISCRETION_NOTICE,
  FUNDING_NEEDS,
  FUNDING_NEED_LABELS,
  MANDATORY_AMANAH_NOTICE,
  REJECTION_CATEGORY_LABELS,
  type AfcrApplicationStatus as FundingApplicationStatus,
  type DisputeCategory,
  type DisputeStatus,
  type FacilityStatus,
  type FacilityStructure,
  type FundingNeed,
  type KycCriterionKey,
  type KycStatus,
  type RejectionCategory,
  type RepaymentStatus,
} from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import {
  FundingCatalogueModal,
  MyFundingApplicationsCard,
} from '@/components/funding/catalogue-and-applications';

interface KycItem {
  id: string | null;
  criterion: KycCriterionKey;
  label: string;
  points: number;
  mandatory: boolean;
  status: KycStatus;
}

interface ComplianceState {
  recoveryEndsAt: string | null;
  recoveryDaysRemaining: number;
  recoveryReason: string | null;
  hasFraudOrComplianceFlag: boolean;
  complianceFlagReason: string | null;
  manualDeductionOverride: number | null;
  manualOverrideExpiresAt: string | null;
  manualOverrideReason: string | null;
}

interface AmanahSummary {
  snapshotDate: string;
  activeHistoryDays: number;
  notice: string;
  kyc: KycItem[];
  complianceState: ComplianceState;
  score: {
    recordsScore: number;
    incomeScore: number;
    expenditureScore: number;
    recordQualityScore: number;
    vaScore: number;
    vaInflowScore: number;
    vaOutflowScore: number;
    reconciliationScore: number;
    kycScore: number;
    baseScore: number;
    complianceDeduction: number;
    effectiveScore: number;
    readinessBand: string;
    complianceClassification: string;
    mandatoryKycComplete: boolean;
    qualifyingStreakDays: number;
    eligibleToApply: boolean;
    applicationLocked: boolean;
    lockReasons: string[];
  };
}

interface PartnerItem {
  id: string;
  name: string;
  code: string;
  institutionType: string;
  supportedStructures: FacilityStructure[];
}

interface ApplicationItem {
  id: string;
  applicationNo: string;
  partnerId: string | null;
  partnerName: string | null;
  fundingNeed: FundingNeed;
  facilityStructure: FacilityStructure;
  title: string;
  purpose: string;
  requestedAmountKobo: string;
  preferredTenureMonths: number;
  status: FundingApplicationStatus;
  rejectionCategory: RejectionCategory | null;
  decisionNote: string | null;
  snapshotEffectiveScore: number | null;
  submittedAt: string | null;
  createdAt: string;
}

interface RepaymentItem {
  id: string;
  facilityId: string;
  instalmentNo: number;
  dueDate: string;
  amountDueKobo: string;
  amountPaidKobo: string;
  status: RepaymentStatus;
  effectiveStatus: RepaymentStatus;
  daysOverdue: number;
  paidAt: string | null;
  paymentReference: string | null;
  maxDaysOverdue: number;
}

interface FacilityItem {
  id: string;
  partnerName: string;
  facilityRef: string;
  facilityStructure: FacilityStructure;
  principalAmountKobo: string;
  markupAmountKobo: string;
  totalRepayableKobo: string;
  tenureMonths: number;
  disbursedAt: string;
  maturityDate: string;
  status: FacilityStatus;
  completedOnTime: boolean;
  hadArrears: boolean;
  defaultReason: string | null;
  repaidAt: string | null;
  repayments: RepaymentItem[];
}

interface DisputeItem {
  id: string;
  facilityId: string | null;
  facilityRef: string | null;
  repaymentId: string | null;
  category: DisputeCategory;
  description: string;
  evidenceReference: string | null;
  status: DisputeStatus;
  resolutionNote: string | null;
  createdAt: string;
}

interface FundingOverview {
  applications: ApplicationItem[];
  facilities: FacilityItem[];
  disputes: DisputeItem[];
  complianceState: ComplianceState;
}

const BAND_LABEL: Record<string, string> = {
  foundation: 'Foundation',
  developing: 'Developing',
  progressing: 'Progressing',
  finance_ready: 'Finance-Ready',
  advanced: 'Advanced',
};

const COMPLIANCE_LABEL: Record<string, string> = {
  first_time_applicant: 'First-Time Applicant',
  compliant: 'Compliant',
  proven: 'Proven',
  distinguished: 'Distinguished',
  under_recovery: 'Under Recovery',
  non_compliant: 'Non-Compliant',
  restricted: 'Restricted',
};

const APP_TONE: Record<
  FundingApplicationStatus,
  'neutral' | 'info' | 'warning' | 'success' | 'danger'
> = {
  draft: 'neutral',
  submitted: 'info',
  under_review: 'info',
  more_info_needed: 'warning',
  approved: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
  disbursed: 'success',
};

const FAC_TONE: Record<FacilityStatus, 'success' | 'info' | 'danger' | 'warning' | 'neutral'> = {
  active: 'info',
  repaid: 'success',
  defaulted: 'danger',
  written_off: 'danger',
  restructured: 'warning',
};

function AmanahGauge({ score, band }: { score: number; band: string }) {
  const clamped = Math.min(100, Math.max(0, score));
  const angleDeg = -90 + (clamped / 100) * 180;
  return (
    <div style={{ display: 'grid', justifyItems: 'center', gap: 6 }}>
      <svg
        viewBox="0 0 240 138"
        style={{ inlineSize: '100%', maxInlineSize: 280 }}
        aria-hidden="true"
      >
        <path d="M 24 120 A 96 96 0 0 1 90.3 28.7" fill="none" stroke="#b94a43" strokeWidth="18" />
        <path d="M 93 27.9 A 96 96 0 0 1 147 27.9" fill="none" stroke="#d38b37" strokeWidth="18" />
        <path
          d="M 149.7 28.7 A 96 96 0 0 1 187.9 52.1"
          fill="none"
          stroke="#d5b523"
          strokeWidth="18"
        />
        <path
          d="M 189.8 54.3 A 96 96 0 0 1 211.3 90.3"
          fill="none"
          stroke="#6aa078"
          strokeWidth="18"
        />
        <path d="M 212.1 93 A 96 96 0 0 1 216 120" fill="none" stroke="#1f6b45" strokeWidth="18" />
        <g transform={`translate(120, 120) rotate(${angleDeg})`}>
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="-76"
            stroke="#0f2f1f"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <circle cx="0" cy="0" r="6.5" fill="#0f2f1f" />
          <circle cx="0" cy="0" r="2.5" fill="#d5b523" />
        </g>
        <text x="16" y="135" fontSize="9.5" fill="currentColor" opacity="0.6">
          0
        </text>
        <text x="208" y="135" fontSize="9.5" fill="currentColor" opacity="0.6">
          100
        </text>
      </svg>
      <div style={{ textAlign: 'center', marginBlockStart: -8 }}>
        <div
          className="num"
          style={{
            fontSize: '2rem',
            fontWeight: 700,
            letterSpacing: '-0.03em',
            color: 'var(--primary)',
          }}
        >
          {Math.round(clamped)}{' '}
          <span style={{ fontSize: '1rem', fontWeight: 500, color: 'var(--text-muted)' }}>
            / 100
          </span>
        </div>
        <div
          style={{
            fontSize: '0.75rem',
            fontWeight: 700,
            letterSpacing: '0.1em',
            textTransform: 'uppercase',
            marginBlockStart: 2,
          }}
        >
          {BAND_LABEL[band] ?? band}
        </div>
      </div>
    </div>
  );
}

/** The words for a trading business, and for a charity on the Zakah & Waqf plan asking partners for funding. */
const TERMS = {
  business: {
    title: 'Funding & Barakah Amanah Index',
    sub: 'Continuous financial-readiness and ethical financing compliance assessment (40-30-30 framework).',
    apply: 'Apply for Funding',
    kyc: 'Business KYC & Verification',
    ledger: 'Financing Ledger & Compliance Record',
    ledgerSub:
      'Track financing applications, partner-verified repayment schedules, and compliance disputes.',
    emptyTitle: 'No financing applications yet',
    empty:
      'Prepare a draft or submit a Shari’ah-compliant financing application when your business meets the readiness threshold.',
    modal: 'Halal Financing Application',
    eligible: 'Your business is eligible to submit.',
    purpose: 'Business purpose & utilisation plan',
    purposeHint: 'Describe what the facility will fund and expected repayment cash flow.',
  },
  charity: {
    title: 'Funding requests',
    sub: 'Request grants, donations and Shari’ah-compliant funding from Barakah partner foundations and funders. Your readiness score and verification help partners decide.',
    apply: 'Request funding',
    kyc: 'Organisation verification',
    ledger: 'Funding requests and partner record',
    ledgerSub:
      'Track your requests to partners, any agreed repayment schedules, and compliance disputes.',
    emptyTitle: 'No funding requests yet',
    empty:
      'Prepare a draft or submit a request to a partner foundation or funder when your organisation meets the readiness threshold.',
    modal: 'Funding request',
    eligible: 'Your organisation is eligible to submit.',
    purpose: 'Programme or project, and how the funds will be used',
    purposeHint:
      'Describe the programme, who it serves, what the funds will pay for, and how you will report back.',
  },
} as const;

export default function HalalFinanceFundingPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can, hasModule } = useSession();
  const t = TERMS[hasModule('foundation') ? 'charity' : 'business'];

  const q = useApi<AmanahSummary>('/amanah/summary');
  const overviewQ = useApi<FundingOverview>('/funding/overview');
  const partnersQ = useApi<{ partners: PartnerItem[] }>('/funding/partners');

  const [busy, setBusy] = useState(false);
  const [ledgerTab, setLedgerTab] = useState<'applications' | 'facilities' | 'disputes'>(
    'applications',
  );

  // Application creation modal state
  const [applyOpen, setApplyOpen] = useState(false);
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  const [partnerId, setPartnerId] = useState('');
  const [fundingNeed, setFundingNeed] = useState<FundingNeed>('working_capital');
  const [facilityStructure, setFacilityStructure] = useState<FacilityStructure>('murabahah');
  const [title, setTitle] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [tenureMonths, setTenureMonths] = useState('6');
  const [purpose, setPurpose] = useState('');
  const [noticeAck, setNoticeAck] = useState(false);
  const [consentAck, setConsentAck] = useState(false);
  const [submittingApp, setSubmittingApp] = useState(false);

  // Submit draft confirmation modal state
  const [submitDraftTarget, setSubmitDraftTarget] = useState<ApplicationItem | null>(null);
  const [draftNoticeAck, setDraftNoticeAck] = useState(false);
  const [draftConsentAck, setDraftConsentAck] = useState(false);

  // Dispute modal state
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeFacilityId, setDisputeFacilityId] = useState('');
  const [disputeRepaymentId, setDisputeRepaymentId] = useState('');
  const [disputeCategory, setDisputeCategory] = useState<DisputeCategory>('payment_not_reflected');
  const [disputeDescription, setDisputeDescription] = useState('');
  const [disputeEvidence, setDisputeEvidence] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);

  const canCreateApp = can('funding:application:create');
  const canEditApp = can('funding:application:edit');
  const consentQ = useApi<{
    consentGranted: boolean;
    version: string | null;
    grantedAt: string | null;
    revokedAt: string | null;
  }>('/funding/financial-consent');
  const [updatingConsent, setUpdatingConsent] = useState(false);

  const toggleFinancialConsent = async (granted: boolean) => {
    setUpdatingConsent(true);
    try {
      await api('/funding/financial-consent', { method: 'POST', body: { granted } });
      await qc.invalidateQueries();
      toast(
        granted
          ? 'Funding Terms & Conditions accepted — Admin Console financial records access enabled'
          : 'Admin Console financial records access revoked',
        'success',
      );
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setUpdatingConsent(false);
    }
  };

  const refreshAll = async () => {
    await qc.invalidateQueries();
  };

  const recalculate = async () => {
    setBusy(true);
    try {
      await api('/amanah/recalculate', { method: 'POST' });
      await refreshAll();
      toast('Amanah Index refreshed', 'success');
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const resetApplyForm = () => {
    setPartnerId('');
    setFundingNeed('working_capital');
    setFacilityStructure('murabahah');
    setTitle('');
    setAmountInput('');
    setTenureMonths('6');
    setPurpose('');
    setNoticeAck(false);
    setConsentAck(false);
  };

  const saveApplication = async (submitNow: boolean) => {
    const kobo = parseNairaToKobo(amountInput);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid positive financing amount.', 'danger');
      return;
    }
    const tenure = Number.parseInt(tenureMonths, 10);
    if (!Number.isInteger(tenure) || tenure < 1 || tenure > 120) {
      toast('Tenure must be between 1 and 120 months.', 'danger');
      return;
    }
    if (submitNow && (!noticeAck || !consentAck)) {
      toast('Please confirm both the mandatory notice and data-sharing consent.', 'danger');
      return;
    }

    setSubmittingApp(true);
    try {
      await api('/funding/applications', {
        method: 'POST',
        body: {
          partnerId: partnerId || null,
          fundingNeed,
          facilityStructure,
          title,
          purpose,
          requestedAmountKobo: kobo.toString(),
          preferredTenureMonths: tenure,
          submit: submitNow,
          noticeAcknowledged: submitNow ? true : undefined,
          consentGranted: submitNow ? true : undefined,
        },
      });
      toast(
        submitNow
          ? 'Financing application submitted for review'
          : 'Financing application saved as draft',
        'success',
      );
      setApplyOpen(false);
      resetApplyForm();
      await refreshAll();
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setSubmittingApp(false);
    }
  };

  const submitDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!submitDraftTarget) return;
    setSubmittingApp(true);
    try {
      await api(`/funding/applications/${submitDraftTarget.id}/submit`, {
        method: 'POST',
        body: {
          noticeAcknowledged: draftNoticeAck,
          consentGranted: draftConsentAck,
        },
      });
      toast(`Submitted ${submitDraftTarget.applicationNo}`, 'success');
      setSubmitDraftTarget(null);
      await refreshAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setSubmittingApp(false);
    }
  };

  const withdrawApplication = async (app: ApplicationItem) => {
    try {
      await api(`/funding/applications/${app.id}/withdraw`, { method: 'POST' });
      toast(`Withdrew application ${app.applicationNo}`, 'info');
      await refreshAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    }
  };

  const openDisputeModal = (facilityId = '', repaymentId = '') => {
    setDisputeFacilityId(facilityId);
    setDisputeRepaymentId(repaymentId);
    setDisputeCategory('payment_not_reflected');
    setDisputeDescription('');
    setDisputeEvidence('');
    setDisputeOpen(true);
  };

  const submitDispute = async (e: FormEvent) => {
    e.preventDefault();
    setSubmittingDispute(true);
    try {
      await api('/funding/disputes', {
        method: 'POST',
        body: {
          facilityId: disputeFacilityId || undefined,
          repaymentId: disputeRepaymentId || undefined,
          category: disputeCategory,
          description: disputeDescription,
          evidenceReference: disputeEvidence.trim() || undefined,
        },
      });
      toast('Compliance dispute submitted for investigation', 'success');
      setDisputeOpen(false);
      setLedgerTab('disputes');
      await refreshAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setSubmittingDispute(false);
    }
  };

  const d = q.data;
  const ov = overviewQ.data;
  const partners = partnersQ.data?.partners ?? [];
  const canApply = Boolean(d?.score.eligibleToApply);
  const approvedKyc = d ? d.kyc.filter((x) => x.status === 'approved').length : 0;
  const totalKyc = d ? d.kyc.length : 6;
  const complianceState = d?.complianceState ?? ov?.complianceState;

  return (
    <>
      <PageHead
        title={t.title}
        sub={t.sub}
        actions={
          <div style={{ display: 'grid', justifyItems: 'end', gap: 6 }}>
            <div className="actions">
              <Button variant="secondary" loading={busy} onClick={recalculate}>
                <Icon name="refresh-cw" size="sm" /> Recalculate score
              </Button>
              {canCreateApp && (
                <Button
                  disabled={!canApply}
                  title={
                    canApply
                      ? 'Open the Shari’ah financing catalogue'
                      : 'Your business does not yet meet the funding eligibility requirements'
                  }
                  onClick={() => setCatalogueOpen(true)}
                >
                  <Icon name={canApply ? 'hand-coins' : 'lock'} size="sm" /> {t.apply}
                </Button>
              )}
            </div>
            <span className="small muted">{FUNDING_DISCRETION_NOTICE}</span>
          </div>
        }
      />

      {consentQ.data && (
        <Alert tone={consentQ.data.consentGranted ? 'success' : 'info'}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <span>
              <strong>Financial Records Access Control:</strong>{' '}
              {consentQ.data.consentGranted
                ? `Enabled via Funding Terms & Conditions${consentQ.data.grantedAt ? ` (${new Date(consentQ.data.grantedAt).toLocaleDateString()})` : ''}. Barakah Admin Console and funding reviewers can inspect your company's financial records.`
                : 'Private. Your company financial records are hidden from the Barakah Admin Console until you accept the Funding Terms & Conditions while applying for funding.'}
            </span>
            {canCreateApp && consentQ.data.consentGranted && (
              <Button
                small
                variant="secondary"
                loading={updatingConsent}
                onClick={() => void toggleFinancialConsent(false)}
              >
                Revoke access
              </Button>
            )}
          </div>
        </Alert>
      )}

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

      {d && (
        <>
          {complianceState?.hasFraudOrComplianceFlag && (
            <Alert tone="danger">
              <strong>Compliance hold active:</strong>{' '}
              {complianceState.complianceFlagReason ??
                'An unresolved compliance or fraud investigation hold is active on your AFCR.'}
            </Alert>
          )}

          {complianceState && complianceState.recoveryDaysRemaining > 0 && (
            <Alert tone="warning">
              <strong>Post-arrears recovery period active:</strong>{' '}
              {complianceState.recoveryDaysRemaining} day
              {complianceState.recoveryDaysRemaining === 1 ? '' : 's'} remaining (until{' '}
              {complianceState.recoveryEndsAt}). Your arrears deduction has been lifted, and your
              30-day qualification streak runs concurrently.
              {complianceState.recoveryReason ? ` (${complianceState.recoveryReason})` : ''}
            </Alert>
          )}

          <div className="cols-3-1">
            <Card>
              <div className="card-head">
                <div>
                  <h2>Readiness Overview</h2>
                  <p className="small muted">Rolling 90-day evaluation as of {d.snapshotDate}</p>
                </div>
                <Badge tone={d.score.eligibleToApply ? 'success' : 'warning'}>
                  {d.score.eligibleToApply ? 'Eligible to apply' : 'Application locked'}
                </Badge>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 24,
                  alignItems: 'center',
                }}
              >
                <AmanahGauge score={d.score.effectiveScore} band={d.score.readinessBand} />
                <div style={{ display: 'grid', gap: 12 }}>
                  <div className="kv" style={{ gap: '8px 16px' }}>
                    <dt>Base score</dt>
                    <dd className="num">{d.score.baseScore.toFixed(1)} / 100</dd>
                    <dt>Compliance deduction</dt>
                    <dd className="num">-{d.score.complianceDeduction.toFixed(1)}</dd>
                    <dt>Effective index</dt>
                    <dd className="num">{d.score.effectiveScore.toFixed(1)} / 100</dd>
                    <dt>Compliance status</dt>
                    <dd>
                      {COMPLIANCE_LABEL[d.score.complianceClassification] ??
                        d.score.complianceClassification}
                    </dd>
                    <dt>30-day streak (75+)</dt>
                    <dd className="num">{d.score.qualifyingStreakDays} / 30 days</dd>
                    <dt>Activity history</dt>
                    <dd className="num">{d.activeHistoryDays} / 90 days</dd>
                  </div>
                </div>
              </div>
            </Card>

            <Card>
              <div className="card-head">
                <h3>Eligibility Checklist</h3>
              </div>
              {d.score.lockReasons.length === 0 ? (
                <div style={{ display: 'grid', gap: 12 }}>
                  <Alert tone="success">
                    All mandatory BAI &amp; KYC eligibility criteria are currently satisfied.
                  </Alert>
                  {canCreateApp && (
                    <Button onClick={() => setCatalogueOpen(true)}>
                      <Icon name="hand-coins" size="sm" /> Apply for Funding
                    </Button>
                  )}
                  <p className="small muted">{FUNDING_DISCRETION_NOTICE}</p>
                </div>
              ) : (
                <ul className="list">
                  {d.score.lockReasons.map((reason) => (
                    <li
                      key={reason}
                      style={{ alignItems: 'flex-start', justifyContent: 'flex-start' }}
                    >
                      <Icon name="lock" size="sm" />
                      <span>{reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="stats">
            <Stat
              label="Financial Records (Max 40)"
              value={`${d.score.recordsScore.toFixed(1)} / 40`}
              icon="receipt"
              hint={`Income ${d.score.incomeScore.toFixed(1)}/15 · Expenditure ${d.score.expenditureScore.toFixed(1)}/15 · Quality ${d.score.recordQualityScore.toFixed(1)}/10`}
            />
            <Stat
              label="Virtual Account (Max 30)"
              value={`${d.score.vaScore.toFixed(1)} / 30`}
              icon="landmark"
              hint={`Inflows ${d.score.vaInflowScore.toFixed(1)}/12 · Outflows ${d.score.vaOutflowScore.toFixed(1)}/12 · Recon ${d.score.reconciliationScore.toFixed(1)}/6`}
            />
            <Stat
              label="KYC & Verification (Max 30)"
              value={`${d.score.kycScore.toFixed(1)} / 30`}
              icon="shield-check"
              tone={d.score.mandatoryKycComplete ? undefined : 'danger'}
              hint={
                d.score.mandatoryKycComplete
                  ? 'All mandatory checks approved'
                  : 'Incomplete KYC caps index at 74'
              }
            />
          </div>

          <MyFundingApplicationsCard
            canApply={canApply && canCreateApp}
            onOpenCatalogue={() => setCatalogueOpen(true)}
          />
          <FundingCatalogueModal open={catalogueOpen} onClose={() => setCatalogueOpen(false)} />

          <Card>
            <div className="card-head">
              <div>
                <h2>{t.kyc}</h2>
                <p className="small muted">
                  {approvedKyc} of {totalKyc} mandatory checks approved (
                  {d.score.kycScore.toFixed(1)}
                  /30 points). KYC is managed centrally under Organization and shared with the
                  Barakah Amanah Index and Vendor Network.
                </p>
              </div>
              <Link className={buttonClass('secondary')} href="/settings/kyc">
                <Icon name="shield-check" size="sm" /> Manage KYC in Organization
              </Link>
            </div>
          </Card>

          {}
          <Card>
            <div className="card-head">
              <div>
                <h2>{t.ledger}</h2>
                <p className="small muted">{t.ledgerSub}</p>
              </div>
              <div className="actions">
                <div className="segmented" role="tablist" aria-label="Financing ledger sections">
                  <button
                    type="button"
                    aria-pressed={ledgerTab === 'applications'}
                    onClick={() => setLedgerTab('applications')}
                  >
                    Applications ({ov?.applications.length ?? 0})
                  </button>
                  <button
                    type="button"
                    aria-pressed={ledgerTab === 'facilities'}
                    onClick={() => setLedgerTab('facilities')}
                  >
                    Facilities ({ov?.facilities.length ?? 0})
                  </button>
                  <button
                    type="button"
                    aria-pressed={ledgerTab === 'disputes'}
                    onClick={() => setLedgerTab('disputes')}
                  >
                    Disputes ({ov?.disputes.length ?? 0})
                  </button>
                </div>
                {canCreateApp && (
                  <Button variant="secondary" onClick={() => openDisputeModal()}>
                    Raise dispute
                  </Button>
                )}
              </div>
            </div>

            {overviewQ.isLoading && <Skeleton />}

            {ov && ledgerTab === 'applications' && (
              <>
                {ov.applications.length === 0 ? (
                  <EmptyState icon="hand-coins" title={t.emptyTitle}>
                    {t.empty}
                  </EmptyState>
                ) : (
                  <div className="table-wrap stack">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Reference</th>
                          <th>Title &amp; Structure</th>
                          <th>Partner</th>
                          <th className="num-col">Amount</th>
                          <th>Status</th>
                          <th>Notes</th>
                          <th className="num-col">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ov.applications.map((a) => (
                          <tr key={a.id}>
                            <td className="num">
                              <strong>{a.applicationNo}</strong>
                            </td>
                            <td>
                              <div>{a.title}</div>
                              <div className="small muted">
                                {FACILITY_STRUCTURE_LABELS[a.facilityStructure]} ·{' '}
                                {FUNDING_NEED_LABELS[a.fundingNeed]} · {a.preferredTenureMonths}m
                              </div>
                            </td>
                            <td>{a.partnerName ?? 'Barakah routing'}</td>
                            <td className="num num-col">{formatNaira(a.requestedAmountKobo)}</td>
                            <td>
                              <Badge tone={APP_TONE[a.status]}>{a.status.replace(/_/g, ' ')}</Badge>
                            </td>
                            <td>
                              {a.rejectionCategory && (
                                <div className="small muted">
                                  Non-punitive ({REJECTION_CATEGORY_LABELS[a.rejectionCategory]} —
                                  does not lower BAI)
                                </div>
                              )}
                              <div className="small">{a.decisionNote ?? '—'}</div>
                            </td>
                            <td className="num-col">
                              <RowActions
                                title={a.applicationNo ?? a.title}
                                sub={a.title}
                                actions={[
                                  {
                                    label: 'Submit',
                                    disabled: !canApply,
                                    hidden: !(
                                      (a.status === 'draft' || a.status === 'more_info_needed') &&
                                      canCreateApp
                                    ),
                                    onSelect: () => {
                                      setSubmitDraftTarget(a);
                                      setDraftNoticeAck(false);
                                      setDraftConsentAck(false);
                                    },
                                  },
                                  {
                                    label: 'Withdraw',
                                    danger: true,
                                    hidden: !(
                                      (a.status === 'draft' ||
                                        a.status === 'submitted' ||
                                        a.status === 'under_review' ||
                                        a.status === 'more_info_needed') &&
                                      canEditApp
                                    ),
                                    onSelect: () => withdrawApplication(a),
                                  },
                                ]}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {ov && ledgerTab === 'facilities' && (
              <>
                {ov.facilities.length === 0 ? (
                  <EmptyState icon="landmark" title="No disbursed facilities">
                    Disbursed facilities and partner-verified repayment schedules appear here once a
                    financing facility is active.
                  </EmptyState>
                ) : (
                  <div style={{ display: 'grid', gap: 16 }}>
                    {ov.facilities.map((f) => (
                      <div
                        key={f.id}
                        style={{
                          border: '1px solid var(--border)',
                          borderRadius: 12,
                          padding: 16,
                          display: 'grid',
                          gap: 12,
                        }}
                      >
                        <div className="card-head" style={{ margin: 0 }}>
                          <div>
                            <strong>
                              {f.facilityRef} · {f.partnerName}
                            </strong>
                            <div className="small muted">
                              {FACILITY_STRUCTURE_LABELS[f.facilityStructure]} · Disbursed{' '}
                              {f.disbursedAt} · Maturity {f.maturityDate}
                            </div>
                          </div>
                          <div className="actions">
                            <Badge tone={FAC_TONE[f.status]}>{f.status}</Badge>
                            {f.status === 'repaid' && (
                              <Badge tone={f.completedOnTime ? 'success' : 'warning'}>
                                {f.completedOnTime ? 'Repaid on time' : 'Repaid with arrears'}
                              </Badge>
                            )}
                            {canCreateApp && (
                              <Button
                                small
                                variant="secondary"
                                onClick={() => openDisputeModal(f.id)}
                              >
                                Dispute
                              </Button>
                            )}
                          </div>
                        </div>

                        <div className="kv" style={{ gap: '6px 20px' }}>
                          <dt>Principal</dt>
                          <dd className="num">{formatNaira(f.principalAmountKobo)}</dd>
                          <dt>Markup / Return</dt>
                          <dd className="num">{formatNaira(f.markupAmountKobo)}</dd>
                          <dt>Total repayable</dt>
                          <dd className="num">{formatNaira(f.totalRepayableKobo)}</dd>
                        </div>

                        {f.defaultReason && (
                          <Alert tone="danger">
                            <strong>Default confirmed:</strong> {f.defaultReason}
                          </Alert>
                        )}

                        <div className="table-wrap stack">
                          <table className="table">
                            <thead>
                              <tr>
                                <th>#</th>
                                <th>Due date</th>
                                <th className="num-col">Due</th>
                                <th className="num-col">Paid</th>
                                <th>Status</th>
                                <th>Overdue</th>
                                <th>Reference</th>
                                <th className="num-col">Action</th>
                              </tr>
                            </thead>
                            <tbody>
                              {f.repayments.map((r) => (
                                <tr key={r.id}>
                                  <td className="num">{r.instalmentNo}</td>
                                  <td className="num">{r.dueDate}</td>
                                  <td className="num num-col">{formatNaira(r.amountDueKobo)}</td>
                                  <td className="num num-col">{formatNaira(r.amountPaidKobo)}</td>
                                  <td>
                                    <StatusBadge status={r.effectiveStatus} />
                                  </td>
                                  <td className="num">
                                    {r.daysOverdue > 0
                                      ? `${r.daysOverdue}d active`
                                      : r.maxDaysOverdue > 0
                                        ? `${r.maxDaysOverdue}d (resolved)`
                                        : 'On schedule'}
                                  </td>
                                  <td className="small">{r.paymentReference ?? '—'}</td>
                                  <td className="num-col">
                                    <RowActions
                                      title={`Instalment ${r.instalmentNo}`}
                                      actions={[
                                        {
                                          label: 'Dispute',
                                          hidden: !canCreateApp,
                                          onSelect: () => openDisputeModal(f.id, r.id),
                                        },
                                      ]}
                                    />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {ov && ledgerTab === 'disputes' && (
              <>
                {ov.disputes.length === 0 ? (
                  <EmptyState icon="shield-check" title="No compliance disputes">
                    If you notice an unreflected verified payment or an incorrect arrears count,
                    raise a dispute with your bank payment reference for review.
                  </EmptyState>
                ) : (
                  <div className="table-wrap stack">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Category</th>
                          <th>Facility</th>
                          <th>Description</th>
                          <th>Status</th>
                          <th>Resolution</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ov.disputes.map((dp) => (
                          <tr key={dp.id}>
                            <td>{DISPUTE_CATEGORY_LABELS[dp.category]}</td>
                            <td>{dp.facilityRef ?? 'General'}</td>
                            <td>
                              <div>{dp.description}</div>
                              {dp.evidenceReference && (
                                <div className="small muted">Ref: {dp.evidenceReference}</div>
                              )}
                            </td>
                            <td>
                              <StatusBadge status={dp.status} />
                            </td>
                            <td className="small">{dp.resolutionNote ?? 'Pending review'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </Card>

          <Alert tone="info">{d.notice || MANDATORY_AMANAH_NOTICE}</Alert>
        </>
      )}

      {}
      <Modal open={applyOpen} onClose={() => setApplyOpen(false)} title={t.modal}>
        <div style={{ display: 'grid', gap: 14 }}>
          {canApply ? (
            <Alert tone="success">
              Effective BAI score:{' '}
              <strong>{d ? d.score.effectiveScore.toFixed(1) : '75.0'} / 100</strong>. {t.eligible}
            </Alert>
          ) : (
            <Alert tone="warning">
              Applications are currently locked, so you can only save a draft until all readiness
              criteria are met.
            </Alert>
          )}

          <SelectField
            label="Partner financial institution"
            value={partnerId}
            onChange={(e) => setPartnerId(e.target.value)}
          >
            <option value="">Let Barakah route to a matching partner</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.code})
              </option>
            ))}
          </SelectField>

          <div className="form-row">
            <SelectField
              label="Funding need"
              value={fundingNeed}
              onChange={(e) => setFundingNeed(e.target.value as FundingNeed)}
            >
              {FUNDING_NEEDS.map((n) => (
                <option key={n} value={n}>
                  {FUNDING_NEED_LABELS[n]}
                </option>
              ))}
            </SelectField>

            <SelectField
              label="Shari’ah facility structure"
              value={facilityStructure}
              onChange={(e) => setFacilityStructure(e.target.value as FacilityStructure)}
            >
              {FACILITY_STRUCTURES.map((s) => (
                <option key={s} value={s}>
                  {FACILITY_STRUCTURE_LABELS[s]}
                </option>
              ))}
            </SelectField>
          </div>

          <TextField
            label="Application title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Dry season rice inventory restock"
          />

          <div className="form-row">
            <MoneyField
              label="Requested amount"
              required
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="2,500,000"
            />
            <TextField
              label="Preferred tenure (months)"
              type="number"
              min={1}
              max={120}
              required
              value={tenureMonths}
              onChange={(e) => setTenureMonths(e.target.value)}
            />
          </div>

          <TextAreaField
            label={t.purpose}
            required
            rows={3}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder={t.purposeHint}
          />

          <Alert tone="info">{MANDATORY_AMANAH_NOTICE}</Alert>

          <label
            style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: '0.875rem' }}
          >
            <input
              type="checkbox"
              checked={noticeAck}
              onChange={(e) => setNoticeAck(e.target.checked)}
            />
            <span>
              I understand that qualifying to apply does not guarantee financing and partner
              approval remains at the bank&rsquo;s independent discretion.
            </span>
          </label>

          <label
            style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: '0.875rem' }}
          >
            <input
              type="checkbox"
              checked={consentAck}
              onChange={(e) => setConsentAck(e.target.checked)}
            />
            <span>
              I accept the <strong>Funding Terms &amp; Conditions</strong> and consent to share our
              company data and full financial records (ledger, income &amp; expenses, cash &amp;
              bank balances, invoices, bills, receipts, payroll &amp; assets), verified KYC, Barakah
              Amanah Index, and AFCR compliance profile with the Barakah Admin Console and reviewing
              financing partners. I can revoke this access at any time.
            </span>
          </label>

          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setApplyOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="secondary"
              loading={submittingApp}
              onClick={() => saveApplication(false)}
            >
              Save draft
            </Button>
            <Button
              type="button"
              disabled={!canApply || !noticeAck || !consentAck}
              loading={submittingApp}
              onClick={() => saveApplication(true)}
            >
              Submit application
            </Button>
          </div>
        </div>
      </Modal>

      {}
      <Modal
        open={Boolean(submitDraftTarget)}
        onClose={() => setSubmitDraftTarget(null)}
        title={`Submit ${submitDraftTarget?.applicationNo ?? ''}`}
      >
        <form onSubmit={submitDraft} style={{ display: 'grid', gap: 14 }}>
          <Alert tone="info">{MANDATORY_AMANAH_NOTICE}</Alert>
          <label
            style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: '0.875rem' }}
          >
            <input
              type="checkbox"
              required
              checked={draftNoticeAck}
              onChange={(e) => setDraftNoticeAck(e.target.checked)}
            />
            <span>I acknowledge the mandatory financing disclosure notice above.</span>
          </label>
          <label
            style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: '0.875rem' }}
          >
            <input
              type="checkbox"
              required
              checked={draftConsentAck}
              onChange={(e) => setDraftConsentAck(e.target.checked)}
            />
            <span>
              I accept the <strong>Funding Terms &amp; Conditions</strong> and consent to share our
              company data and full financial records, verified KYC, and Amanah Index readiness
              profile with the Barakah Admin Console and reviewing partner. I can revoke this access
              at any time.
            </span>
          </label>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setSubmitDraftTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!canApply || !draftNoticeAck || !draftConsentAck}
              loading={submittingApp}
            >
              Confirm &amp; submit
            </Button>
          </div>
        </form>
      </Modal>

      {}
      <Modal
        open={disputeOpen}
        onClose={() => setDisputeOpen(false)}
        title="Raise Financing Compliance Dispute"
      >
        <form onSubmit={submitDispute} style={{ display: 'grid', gap: 14 }}>
          <SelectField
            label="Dispute category"
            value={disputeCategory}
            onChange={(e) => setDisputeCategory(e.target.value as DisputeCategory)}
          >
            {DISPUTE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {DISPUTE_CATEGORY_LABELS[c]}
              </option>
            ))}
          </SelectField>

          {ov && ov.facilities.length > 0 && (
            <SelectField
              label="Facility (optional)"
              value={disputeFacilityId}
              onChange={(e) => {
                setDisputeFacilityId(e.target.value);
                setDisputeRepaymentId('');
              }}
            >
              <option value="">General AFCR / no specific facility</option>
              {ov.facilities.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.facilityRef} ({f.partnerName})
                </option>
              ))}
            </SelectField>
          )}

          <TextField
            label="Bank / payment reference (optional)"
            value={disputeEvidence}
            onChange={(e) => setDisputeEvidence(e.target.value)}
            placeholder="e.g. NIP-20261201-88912"
          />

          <TextAreaField
            label="Explanation & evidence details"
            required
            rows={4}
            value={disputeDescription}
            onChange={(e) => setDisputeDescription(e.target.value)}
            placeholder="Explain the discrepancy and include dates, amounts, and bank receipt references."
          />

          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDisputeOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={submittingDispute}>
              Submit dispute
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
