'use client';

import {
  Alert,
  Badge,
  Button,
  buttonClass,
  Card,
  Icon,
  Modal,
  PageHead,
  Skeleton,
  Stat,
  useToast,
} from '@barakah/ui';
import { MANDATORY_AMANAH_NOTICE, type KycCriterionKey, type KycStatus } from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';

interface KycItem {
  id: string | null;
  criterion: KycCriterionKey;
  label: string;
  points: number;
  mandatory: boolean;
  status: KycStatus;
}

interface AmanahSummary {
  snapshotDate: string;
  activeHistoryDays: number;
  notice: string;
  kyc: KycItem[];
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

/** Semicircular Amanah Index Gauge (0–100) matching the Board Proposal visual bands. */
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
        {/* Background track arcs for the 5 bands: 0-40, 40-60, 60-75, 75-90, 90-100 */}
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
        {/* Needle */}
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

export default function HalalFinanceFundingPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<AmanahSummary>('/amanah/summary');
  const [busy, setBusy] = useState(false);
  const [applyOpen, setApplyOpen] = useState(false);

  const recalculate = async () => {
    setBusy(true);
    try {
      await api('/amanah/recalculate', { method: 'POST' });
      await qc.invalidateQueries({ queryKey: ['/amanah/summary'] });
      toast('Amanah Index refreshed', 'success');
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const d = q.data;
  const canApply = Boolean(d?.score.eligibleToApply);
  const approvedKyc = d ? d.kyc.filter((x) => x.status === 'approved').length : 0;
  const totalKyc = d ? d.kyc.length : 6;

  return (
    <>
      <PageHead
        title="Funding & Barakah Amanah Index"
        sub="Continuous financial-readiness and ethical financing compliance assessment (40–30–30 framework)."
        actions={
          <div className="actions">
            <Button variant="secondary" loading={busy} onClick={recalculate}>
              <Icon name="refresh-cw" size="sm" /> Recalculate score
            </Button>
            <Button
              disabled={!canApply}
              title={
                canApply
                  ? 'Start a Shari’ah-compliant financing application'
                  : 'Requires BAI score 75+, 30-day streak, 90-day history, and approved mandatory KYC'
              }
              onClick={() => setApplyOpen(true)}
            >
              <Icon name={canApply ? 'hand-coins' : 'lock'} size="sm" /> Apply for funding
            </Button>
          </div>
        }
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

      {d && (
        <>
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
                    All mandatory BAI & KYC eligibility criteria are currently satisfied.
                  </Alert>
                  <Button onClick={() => setApplyOpen(true)}>
                    <Icon name="hand-coins" size="sm" /> Apply for funding
                  </Button>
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

          <Card>
            <div className="card-head">
              <div>
                <h2>Business KYC & Verification</h2>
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

          <Alert tone="info">{d.notice || MANDATORY_AMANAH_NOTICE}</Alert>
        </>
      )}

      <Modal open={applyOpen} onClose={() => setApplyOpen(false)} title="Apply for Halal Funding">
        <div style={{ display: 'grid', gap: 16 }}>
          <Alert tone="success">
            Your business meets the Barakah Amanah Index readiness threshold (
            <strong>{d ? d.score.effectiveScore.toFixed(1) : '75.0'} / 100</strong>) and all
            mandatory KYC checks are approved.
          </Alert>
          <p className="small muted">
            Qualification to apply for financing does not guarantee financing. Approval remains at
            the bank’s discretion.
          </p>
          <p className="small muted">
            Eligible businesses can apply for Shari’ah-compliant facilities including{' '}
            <strong>Murabahah</strong>, <strong>Micro-Murabahah</strong>, <strong>Ijarah</strong>,{' '}
            <strong>Istisna</strong>, <strong>Qard Hasan</strong>, <strong>Salam</strong>,{' '}
            <strong>Musharakah</strong>, and <strong>Mudarabah</strong>.
          </p>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" onClick={() => setApplyOpen(false)}>
              Got it
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
