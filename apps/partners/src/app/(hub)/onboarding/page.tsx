'use client';

import { TRAINING_WATCH_PCT } from '@barakah/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  Icon,
  PageHead,
  SelectField,
  TextField,
  type Tone,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { TrainingVideos } from '@/components/training-videos';
import { act, type PartnerProfile } from '@/lib/api';
import { showDate, showDateTime } from '@/lib/format';
import { usePartnerSession } from '@/lib/session';

/** the handbook a partner accepts; its version is recorded with the acceptance (CURRENT_AGREEMENT_VERSION) */
const HANDBOOK_URL = '/docs/barakah-suite-partner-handbook-v2.0.pdf';

type StepKey = 'identity' | 'agreement' | 'training';
const STEP_ORDER: StepKey[] = ['identity', 'agreement', 'training'];

function parseHashStep(): StepKey | null {
  if (typeof window === 'undefined') return null;
  const h = window.location.hash.replace(/^#/, '');
  return h === 'identity' || h === 'agreement' || h === 'training' ? h : null;
}

/** "handbook-2.0" as "Partner Handbook v2.0"; an older agreement keeps its own label */
function versionLabel(v: string): string {
  const m = /^handbook-(.+)$/.exec(v);
  return m ? `Partner Handbook v${m[1]}` : `agreement ${v}`;
}

type StepState = { tone: Tone; label: string; done: boolean };

/** where identity verification stands, in a partner's words */
function identityState(p: PartnerProfile): StepState {
  switch (p.kycStatus) {
    case 'approved':
      return { tone: 'success', label: 'Approved', done: true };
    case 'submitted':
      return { tone: 'info', label: 'We are checking it', done: false };
    case 'correction_requested':
      return { tone: 'warning', label: 'Needs a change', done: false };
    case 'rejected':
      return { tone: 'danger', label: 'Not approved', done: false };
    default:
      return { tone: 'neutral', label: 'To do', done: false };
  }
}

const ID_TYPES: Array<[string, string]> = [
  ['NIN', 'National Identity Number (NIN)'],
  ['BVN', 'Bank Verification Number (BVN)'],
  ['Passport', 'International passport'],
  ['DriversLicense', 'Driver’s licence'],
];

/** the last four digits only: enough to recognise the account, nothing more on screen */
const masked = (n: string | null) => (n ? `•••• ${n.slice(-4)}` : '—');

export default function PartnerOnboardingPage() {
  const { state, refreshProfile } = usePartnerSession();
  const toast = useToast();
  const partner = state.status === 'ready' ? state.partner : null;

  const [orgName, setOrgName] = useState(partner?.organizationName ?? '');
  const [phone, setPhone] = useState(partner?.phone ?? '');
  const [stateName, setStateName] = useState(partner?.locationState ?? '');
  const [city, setCity] = useState(partner?.locationCity ?? '');
  const [idType, setIdType] = useState('NIN');
  const [idNumber, setIdNumber] = useState('');
  const [cacNumber, setCacNumber] = useState('');
  const [bankName, setBankName] = useState(partner?.bankName ?? '');
  const [bankAccountNo, setBankAccountNo] = useState(partner?.bankAccountNo ?? '');
  const [bankAccountName, setBankAccountName] = useState(partner?.bankAccountName ?? '');
  const [sigName, setSigName] = useState(partner?.name ?? '');
  const [editingIdentity, setEditingIdentity] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState<'kyc' | 'agreement' | 'training' | null>(null);
  const [readHandbook, setReadHandbook] = useState(false);
  const [watchedAll, setWatchedAll] = useState(false);
  const [activeStep, setActiveStep] = useState<StepKey>('identity');
  const initializedStep = useRef(false);

  // Pick initial step once partner profile is ready (honouring URL hash like /onboarding#identity)
  useEffect(() => {
    if (!partner || initializedStep.current) return;
    initializedStep.current = true;
    const fromHash = parseHashStep();
    if (fromHash) {
      setActiveStep(fromHash);
      return;
    }
    const kycDoneOrSubmitted =
      partner.kycStatus === 'approved' || partner.kycStatus === 'submitted';
    if (!kycDoneOrSubmitted) {
      setActiveStep('identity');
    } else if (!partner.agreementSignedAt) {
      setActiveStep('agreement');
    } else if (!partner.trainingCompletedAt) {
      setActiveStep('training');
    } else {
      setActiveStep('identity');
    }
  }, [partner]);

  // Keep in sync with browser hash navigation
  useEffect(() => {
    const onHash = () => {
      const s = parseHashStep();
      if (s) setActiveStep(s);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (!partner) return null;

  const identity = identityState(partner);
  const signed = Boolean(partner.agreementSignedAt);
  const trained = Boolean(partner.trainingCompletedAt);
  const active = partner.onboardingStage === 'active';
  const doneCount = [identity.done, signed, trained].filter(Boolean).length;
  const progressPct = Math.round((doneCount / 3) * 100);

  // the form shows until details are sent, when staff ask for a change, or when the partner chooses to change them
  const showForm =
    editingIdentity ||
    partner.kycStatus === 'pending' ||
    partner.kycStatus === 'correction_requested';
  const idOk = idNumber.trim().length >= 4;
  const accountOk = /^\d{10}$/.test(bankAccountNo.trim());
  const kycMissing = !idOk || !bankName.trim() || !accountOk || !bankAccountName.trim();

  function goToStep(step: StepKey) {
    setActiveStep(step);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `#${step}`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  async function onSubmitKyc(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (kycMissing) return;
    setBusy('kyc');
    try {
      await act('POST', '/partner/onboarding/kyc', {
        organizationName: orgName.trim() || undefined,
        phone: phone.trim() || undefined,
        locationState: stateName.trim() || undefined,
        locationCity: city.trim() || undefined,
        kycIdType: idType,
        kycIdNumber: idNumber.trim(),
        kycCacNumber: cacNumber.trim() || undefined,
        bankName: bankName.trim(),
        bankAccountNo: bankAccountNo.trim(),
        bankAccountName: bankAccountName.trim(),
      });
      toast('Details submitted for verification.', 'success');
      setEditingIdentity(false);
      setTried(false);
      setIdNumber('');
      await refreshProfile();
      if (!signed) goToStep('agreement');
      else if (!trained) goToStep('training');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(null);
    }
  }

  async function onSignAgreement(e: FormEvent) {
    e.preventDefault();
    setBusy('agreement');
    try {
      await act('POST', '/partner/onboarding/agreement', { signatureName: sigName.trim() });
      toast('Partner Handbook accepted. Moving to training.', 'success');
      await refreshProfile();
      if (!trained) goToStep('training');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(null);
    }
  }

  async function onCompleteTraining() {
    setBusy('training');
    try {
      await act('POST', '/partner/onboarding/training', {});
      toast('Training complete!', 'success');
      await refreshProfile();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(null);
    }
  }

  const steps: Array<{
    key: StepKey;
    title: string;
    subtitle: string;
    state: StepState;
  }> = [
    {
      key: 'identity',
      title: 'Identity & bank',
      subtitle: 'KYC & payout details',
      state: identity,
    },
    {
      key: 'agreement',
      title: 'Partner Handbook',
      subtitle: 'Read & sign terms',
      state: signed
        ? { tone: 'success', label: 'Signed', done: true }
        : { tone: 'neutral', label: 'To do', done: false },
    },
    {
      key: 'training',
      title: 'Short training',
      subtitle: 'Watch 5 short videos',
      state: trained
        ? { tone: 'success', label: 'Done', done: true }
        : { tone: 'neutral', label: 'To do', done: false },
    },
  ];

  const activeIdx = STEP_ORDER.indexOf(activeStep);
  const prevStep = activeIdx > 0 ? steps[activeIdx - 1] : null;
  const nextStep = activeIdx < steps.length - 1 ? steps[activeIdx + 1] : null;

  return (
    <>
      <PageHead
        title={active ? 'Your partner account' : 'Set up your partner account'}
        sub={
          active
            ? 'Your details, agreement and training — switch between steps anytime.'
            : 'Complete these three steps to activate your referral links.'
        }
      />

      {active ? (
        <Alert tone="success">
          <span>
            <strong>You are an active partner.</strong> Your links are live on the{' '}
            <Link className="link" href="/referrals">
              Referred Businesses
            </Link>{' '}
            page.
          </span>
        </Alert>
      ) : (
        <div className="ph-wizard-summary">
          <div className="ph-wizard-summary-head">
            <span className="small">
              <strong>
                Step {activeIdx + 1} of {steps.length}
              </strong>{' '}
              <span className="muted">· {doneCount} of 3 completed</span>
            </span>
            <span className="small muted">{progressPct}% complete</span>
          </div>
          <div className="ph-wizard-bar" aria-hidden="true">
            <span style={{ inlineSize: `${progressPct}%` }} />
          </div>
        </div>
      )}

      <nav aria-label="Onboarding steps">
        <ol className="ph-progress" role="tablist">
          {steps.map((s, i) => {
            const isCurrent = s.key === activeStep;
            return (
              <li
                key={s.key}
                className={[s.state.done ? 'done' : '', isCurrent ? 'current' : '']
                  .filter(Boolean)
                  .join(' ')}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-controls={`panel-${s.key}`}
                  id={`tab-${s.key}`}
                  className="ph-step-btn"
                  onClick={() => goToStep(s.key)}
                >
                  <span className="ph-step-mark" aria-hidden="true">
                    {s.state.done ? <Icon name="check" size="sm" /> : i + 1}
                  </span>
                  <span className="ph-progress-text">
                    <strong>{s.title}</strong>
                    <span className="small muted">{s.subtitle}</span>
                    <Badge tone={s.state.tone}>{s.state.label}</Badge>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {activeStep === 'identity' && (
        <Card id="panel-identity" role="tabpanel" aria-labelledby="tab-identity">
          <div className="card-head">
            <div>
              <h2>1. Your identity and payout bank</h2>
              <p className="small muted" style={{ margin: 0 }}>
                So we know who you are, and where to pay your commission.
              </p>
            </div>
            <Badge tone={identity.tone}>{identity.label}</Badge>
          </div>

          {partner.kycStatus === 'correction_requested' && partner.kycNotes && (
            <Alert tone="warning">
              <span>
                <strong>What to change:</strong> {partner.kycNotes}
              </span>
            </Alert>
          )}
          {partner.kycStatus === 'rejected' && (
            <Alert tone="danger">
              <span>
                We could not approve these details. {partner.kycNotes ? `${partner.kycNotes} ` : ''}
                <Link className="link" href="/support">
                  Contact partner support
                </Link>{' '}
                to talk it through.
              </span>
            </Alert>
          )}

          {!showForm ? (
            <>
              <dl className="ph-facts">
                <div>
                  <dt>Organisation</dt>
                  <dd>{partner.organizationName || '—'}</dd>
                </div>
                <div>
                  <dt>Phone</dt>
                  <dd>{partner.phone || '—'}</dd>
                </div>
                <div>
                  <dt>Location</dt>
                  <dd>
                    {[partner.locationCity, partner.locationState].filter(Boolean).join(', ') ||
                      '—'}
                  </dd>
                </div>
                <div>
                  <dt>Payout bank</dt>
                  <dd>
                    {partner.bankName && partner.bankAccountNo ? (
                      <>
                        {partner.bankName} {masked(partner.bankAccountNo)}
                        {partner.bankVerified && (
                          <>
                            {' '}
                            <Badge tone="success">Verified</Badge>
                          </>
                        )}
                      </>
                    ) : (
                      <span className="muted">Not added yet</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Account name</dt>
                  <dd>{partner.bankAccountName || '—'}</dd>
                </div>
              </dl>
              {partner.kycStatus !== 'submitted' && (
                <div className="actions">
                  <Button variant="secondary" onClick={() => setEditingIdentity(true)}>
                    <Icon name="pencil" size="sm" /> Change details
                  </Button>
                </div>
              )}
            </>
          ) : (
            <form onSubmit={onSubmitKyc} className="stack-form" noValidate>
              {partner.kycStatus === 'approved' && (
                <Alert tone="info">
                  Changed details go back to our team to check. Your account stays active while they
                  do.
                </Alert>
              )}
              <fieldset className="ph-fieldset">
                <legend>About you</legend>
                <div className="form-grid">
                  <TextField
                    label="Organisation or practice"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    hint="Optional."
                  />
                  <TextField
                    label="Phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    hint="For example +234 803 000 0000"
                  />
                  <TextField
                    label="State"
                    value={stateName}
                    onChange={(e) => setStateName(e.target.value)}
                  />
                  <TextField
                    label="City or town"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                  />
                </div>
              </fieldset>
              <fieldset className="ph-fieldset">
                <legend>Proof of identity</legend>
                <div className="form-grid">
                  <SelectField
                    label="ID type"
                    value={idType}
                    onChange={(e) => setIdType(e.target.value)}
                  >
                    {ID_TYPES.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </SelectField>
                  <TextField
                    label="ID number"
                    value={idNumber}
                    onChange={(e) => setIdNumber(e.target.value)}
                    required
                    autoComplete="off"
                    error={tried && !idOk ? 'Enter the number on your ID.' : undefined}
                  />
                  <TextField
                    label="CAC number"
                    value={cacNumber}
                    onChange={(e) => setCacNumber(e.target.value)}
                    hint="Only if you partner as a registered business."
                  />
                </div>
              </fieldset>
              <fieldset className="ph-fieldset">
                <legend>Where to pay you</legend>
                <div className="form-grid">
                  <TextField
                    label="Bank"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    required
                    error={tried && !bankName.trim() ? 'Enter your bank.' : undefined}
                  />
                  <TextField
                    label="Account number"
                    inputMode="numeric"
                    value={bankAccountNo}
                    onChange={(e) =>
                      setBankAccountNo(e.target.value.replace(/\D/g, '').slice(0, 10))
                    }
                    required
                    hint="10 digits."
                    error={tried && !accountOk ? 'Enter the 10-digit account number.' : undefined}
                  />
                  <TextField
                    label="Account name"
                    value={bankAccountName}
                    onChange={(e) => setBankAccountName(e.target.value)}
                    required
                    hint="As your bank shows it. It must match your ID."
                    error={tried && !bankAccountName.trim() ? 'Enter the account name.' : undefined}
                  />
                </div>
              </fieldset>
              <div className="actions">
                <Button type="submit" loading={busy === 'kyc'}>
                  Save &amp; continue
                </Button>
                {editingIdentity && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setEditingIdentity(false);
                      setTried(false);
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          )}
        </Card>
      )}

      {activeStep === 'agreement' && (
        <Card id="panel-agreement" role="tabpanel" aria-labelledby="tab-agreement">
          <div className="card-head">
            <div>
              <h2>2. The Partner Handbook</h2>
              <p className="small muted" style={{ margin: 0 }}>
                Read the handbook, then accept it by typing your full legal name.
              </p>
            </div>
            <Badge tone={signed ? 'success' : 'neutral'}>{signed ? 'Accepted' : 'To do'}</Badge>
          </div>
          <a className="ph-handbook" href={HANDBOOK_URL} target="_blank" rel="noopener" download>
            <span className="ph-handbook-icon">
              <Icon name="book-open-text" />
            </span>
            <span className="ph-handbook-text">
              <strong>Barakah Suite Partner Handbook</strong>
              <span className="small muted">Version 2.0, December 2026 · PDF, 13 pages</span>
            </span>
            <span className="ph-handbook-action">
              <Icon name="download" size="sm" /> Download
            </span>
          </a>
          {signed ? (
            <Alert tone="success">
              <span>
                Accepted on <strong>{showDateTime(partner.agreementSignedAt)}</strong>
                {partner.agreementVersion ? ` (${versionLabel(partner.agreementVersion)})` : ''}.
              </span>
            </Alert>
          ) : (
            <form onSubmit={onSignAgreement} className="stack-form">
              <blockquote className="ph-ack">
                I confirm that I have received, read and understood the Barakah Suite Partner
                Handbook and the approved terms applicable to my assigned partner category. I agree
                to comply with its rules, responsibilities, confidentiality requirements, referral
                and commission policies, and code of conduct. I understand that I must not promise
                financing approval, guaranteed funding, income or results, or act beyond my assigned
                authority. By entering my full legal name and submitting this acknowledgement, I
                confirm my acceptance.
              </blockquote>
              <label className="check">
                <input
                  type="checkbox"
                  checked={readHandbook}
                  onChange={(e) => setReadHandbook(e.target.checked)}
                />
                <span>I have read the Partner Handbook and agree to the statement above.</span>
              </label>
              <TextField
                label="Type your full legal name"
                value={sigName}
                onChange={(e) => setSigName(e.target.value)}
                required
                autoComplete="name"
              />
              <div className="actions">
                <Button
                  type="submit"
                  loading={busy === 'agreement'}
                  disabled={!readHandbook || !sigName.trim()}
                >
                  Accept and continue
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}

      {activeStep === 'training' && (
        <Card id="panel-training" role="tabpanel" aria-labelledby="tab-training">
          <div className="card-head">
            <div>
              <h2>3. Short training</h2>
              <p className="small muted" style={{ margin: 0 }}>
                What Barakah Suite does, so you can explain it well.
              </p>
            </div>
            <Badge tone={trained ? 'success' : 'neutral'}>{trained ? 'Done' : 'To do'}</Badge>
          </div>
          {trained ? (
            <div className="stack-form">
              <Alert tone="success">
                <span>
                  Completed on <strong>{showDate(partner.trainingCompletedAt)}</strong>.
                </span>
              </Alert>
              {active && (
                <div className="actions">
                  <Link className="btn btn-primary" href="/referrals">
                    Open Referred Businesses
                  </Link>
                </div>
              )}
            </div>
          ) : (
            <div className="stack-form">
              <TrainingVideos partnerId={partner.id} onAllWatched={setWatchedAll} />
              <div className="actions">
                <Button
                  onClick={() => void onCompleteTraining()}
                  loading={busy === 'training'}
                  disabled={!watchedAll}
                >
                  I have completed the training
                </Button>
              </div>
              {watchedAll ? null : (
                <p className="small muted" style={{ margin: 0 }}>
                  Watch at least {TRAINING_WATCH_PCT}% of the main video for each of the five topics
                  to unlock completion.
                </p>
              )}
            </div>
          )}
        </Card>
      )}

      <div className="ph-wizard-footer">
        <div>
          {prevStep ? (
            <Button variant="secondary" onClick={() => goToStep(prevStep.key)}>
              <Icon name="arrow-left" size="sm" /> Back: {prevStep.title}
            </Button>
          ) : (
            <span />
          )}
        </div>
        <div>
          {nextStep ? (
            <Button variant="secondary" onClick={() => goToStep(nextStep.key)}>
              Next: {nextStep.title} <Icon name="arrow-right" size="sm" />
            </Button>
          ) : active ? (
            <Link className="btn btn-primary" href="/referrals">
              Go to Referred Businesses <Icon name="arrow-right" size="sm" />
            </Link>
          ) : null}
        </div>
      </div>
    </>
  );
}
