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
  PageHead,
  Skeleton,
  Stat,
  useToast,
} from '@barakah/ui';
import {
  FUNDING_CATEGORIES,
  FUNDING_DISCRETION_NOTICE,
  FUNDING_PRODUCTS,
  MANDATORY_AMANAH_NOTICE,
  type FundingApplicationStatus,
  type FundingProductKey,
  type KycCriterionKey,
  type KycStatus,
} from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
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

interface FundingAppRow {
  id: string;
  reference: string | null;
  productKey: FundingProductKey;
  productName: string;
  status: FundingApplicationStatus;
  requestedAmountKobo: number;
  materialCorrectionPending: boolean;
  submittedAt: string | null;
  createdAt: string;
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

export default function HalalFinanceFundingPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const router = useRouter();
  const q = useApi<AmanahSummary>('/amanah/summary');
  const appsQ = useApi<{ applications: FundingAppRow[] }>('/funding/applications');
  const [busy, setBusy] = useState(false);
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  const [expandedCat, setExpandedCat] = useState<string>('asset_trade');
  const [selectedProduct, setSelectedProduct] = useState<FundingProductKey | null>('murabaha');
  const [starting, setStarting] = useState(false);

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

  const startApplication = async () => {
    if (!selectedProduct) return;
    setStarting(true);
    try {
      const res = await api<{ application: { id: string } }>('/funding/applications', {
        method: 'POST',
        body: { productKey: selectedProduct },
      });
      await qc.invalidateQueries({ queryKey: ['/funding/applications'] });
      setCatalogueOpen(false);
      router.push(`/halal-finance/funding/applications/${res.application.id}`);
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setStarting(false);
    }
  };

  const d = q.data;
  const canApply = Boolean(d && d.score.effectiveScore >= 75 && d.score.eligibleToApply);
  const approvedKyc = d ? d.kyc.filter((x) => x.status === 'approved').length : 0;
  const totalKyc = d ? d.kyc.length : 6;
  const pickedMeta = FUNDING_PRODUCTS.find((p) => p.key === selectedProduct) ?? null;

  return (
    <>
      <PageHead
        title="Funding & Barakah Amanah Index"
        sub="Continuous financial-readiness and ethical financing compliance assessment (40–30–30 framework)."
        actions={
          <div style={{ display: 'grid', justifyItems: 'end', gap: 6 }}>
            <div className="actions">
              <Button variant="secondary" loading={busy} onClick={recalculate}>
                <Icon name="refresh-cw" size="sm" /> Recalculate score
              </Button>
              <Button
                disabled={!canApply}
                title={
                  canApply
                    ? 'Open the Shari’ah financing catalogue'
                    : 'Requires BAI score 75+, active eligibility criteria, and approved mandatory KYC'
                }
                onClick={() => setCatalogueOpen(true)}
              >
                <Icon name={canApply ? 'hand-coins' : 'lock'} size="sm" /> Apply for Funding
              </Button>
            </div>
            <span className="small muted">{FUNDING_DISCRETION_NOTICE}</span>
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
                <Badge tone={canApply ? 'success' : 'warning'}>
                  {canApply ? 'Eligible to apply' : 'Application locked'}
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
              {d.score.lockReasons.length === 0 && canApply ? (
                <div style={{ display: 'grid', gap: 12 }}>
                  <Alert tone="success">
                    All mandatory BAI & KYC eligibility criteria are satisfied.
                  </Alert>
                  <Button onClick={() => setCatalogueOpen(true)}>
                    <Icon name="hand-coins" size="sm" /> Apply for Funding
                  </Button>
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

          <Card>
            <div className="card-head">
              <div>
                <h2>My Financing Applications</h2>
                <p className="small muted">
                  Track drafts, submitted references, information requests, and financing decisions.
                </p>
              </div>
              {canApply && (
                <Button small onClick={() => setCatalogueOpen(true)}>
                  <Icon name="plus" size="sm" /> New application
                </Button>
              )}
            </div>
            {!appsQ.data ? (
              <Skeleton lines={3} />
            ) : appsQ.data.applications.length === 0 ? (
              <EmptyState icon="hand-coins" title="No financing applications yet">
                {canApply
                  ? 'Click Apply for Funding to browse available Shari’ah-compliant products.'
                  : 'Reach a Barakah Amanah Index of 75+ and satisfy eligibility requirements to apply.'}
              </EmptyState>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Product</th>
                      <th className="num-col">Requested / Estimated</th>
                      <th>Status</th>
                      <th>Submitted</th>
                      <th className="num-col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {appsQ.data.applications.map((a) => (
                      <tr key={a.id}>
                        <td className="num">
                          <strong>{a.reference ?? 'Draft'}</strong>
                        </td>
                        <td>{a.productName}</td>
                        <td className="num-col money">
                          {a.requestedAmountKobo > 0
                            ? formatNaira(String(a.requestedAmountKobo))
                            : '—'}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <Badge tone={STATUS_TONE[a.status]}>
                              {a.status.replace(/_/g, ' ')}
                            </Badge>
                            {a.materialCorrectionPending && (
                              <Badge tone="warning">Confirm change</Badge>
                            )}
                          </div>
                        </td>
                        <td>{a.submittedAt ? showDate(a.submittedAt) : showDate(a.createdAt)}</td>
                        <td className="num-col">
                          <Link
                            className={buttonClass('secondary')}
                            href={`/halal-finance/funding/applications/${a.id}`}
                          >
                            {a.status === 'draft'
                              ? 'Continue'
                              : a.status === 'additional_info_required' ||
                                  a.materialCorrectionPending
                                ? 'Respond'
                                : 'View'}
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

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

      <Modal
        open={catalogueOpen}
        onClose={() => setCatalogueOpen(false)}
        title="Halal Finance Catalogue"
      >
        <div style={{ display: 'grid', gap: 16 }}>
          <Alert tone="info">{FUNDING_DISCRETION_NOTICE}</Alert>

          {FUNDING_CATEGORIES.map((cat) => {
            const catProducts = FUNDING_PRODUCTS.filter((p) => p.categoryKey === cat.key);
            const isOpen = expandedCat === cat.key;
            return (
              <div
                key={cat.key}
                style={{ border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden' }}
              >
                <button
                  type="button"
                  onClick={() => setExpandedCat(isOpen ? '' : cat.key)}
                  style={{
                    width: '100%',
                    padding: '12px 14px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    background: 'var(--bg-muted)',
                    border: 0,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{cat.name}</div>
                    <div className="small muted">{cat.description}</div>
                  </div>
                  <Icon name={isOpen ? 'chevron-up' : 'chevron-down'} size="sm" />
                </button>
                {isOpen && (
                  <div style={{ padding: 12, display: 'grid', gap: 8 }}>
                    {catProducts.map((prod) => {
                      const active = selectedProduct === prod.key;
                      return (
                        <button
                          key={prod.key}
                          type="button"
                          onClick={() => setSelectedProduct(prod.key)}
                          style={{
                            padding: '10px 12px',
                            borderRadius: 6,
                            border: active ? '2px solid var(--primary)' : '1px solid var(--line)',
                            background: 'transparent',
                            textAlign: 'left',
                            cursor: 'pointer',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <span style={{ fontWeight: active ? 700 : 500 }}>{prod.name}</span>
                          {active && <Badge tone="success">Selected</Badge>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {pickedMeta && (
            <Card>
              <div style={{ display: 'grid', gap: 8 }}>
                <div
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                >
                  <h3>{pickedMeta.name}</h3>
                  {pickedMeta.supplierBased && <Badge tone="info">Verified Supplier</Badge>}
                </div>
                <p className="small muted">{pickedMeta.shortDescription}</p>
                <div
                  className="actions"
                  style={{ justifyContent: 'flex-end', marginBlockStart: 6 }}
                >
                  <Button type="button" variant="secondary" onClick={() => setCatalogueOpen(false)}>
                    Close
                  </Button>
                  <Button type="button" loading={starting} onClick={startApplication}>
                    Start Application
                  </Button>
                </div>
              </div>
            </Card>
          )}
        </div>
      </Modal>
    </>
  );
}
