'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  PageHead,
  SelectField,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useState } from 'react';
import { act } from '@/lib/api';
import { usePartnerSession } from '@/lib/session';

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
  const [busy, setBusy] = useState(false);

  if (!partner) return null;

  async function onSubmitKyc(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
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
      toast('KYC & payout bank details submitted for Admin review', 'success');
      await refreshProfile();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onSignAgreement(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/partner/onboarding/agreement', { signatureName: sigName.trim() });
      toast('Partner Agreement signed', 'success');
      await refreshProfile();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onCompleteTraining() {
    setBusy(true);
    try {
      await act('POST', '/partner/onboarding/training', {});
      toast('Onboarding training marked complete', 'success');
      await refreshProfile();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Partner Onboarding & KYC"
        sub="Complete verification, sign the Partner Agreement, and finish introductory training. Your referral codes activate once all steps are approved."
      />

      {partner.kycNotes && partner.kycStatus === 'correction_requested' && (
        <Alert tone="warning">
          <strong>Admin Compliance Note:</strong> {partner.kycNotes}
        </Alert>
      )}

      {partner.onboardingStage === 'active' && (
        <Alert tone="success">
          Your Partner account is <strong>Active</strong>! Your customer referral code (
          <code>{partner.referralCode}</code>) and partner recruitment code (
          <code>{partner.partnerReferralCode}</code>) are live.
        </Alert>
      )}

      <div style={{ display: 'grid', gap: 16 }}>
        {/* Step 1: KYC & Bank */}
        <Card title="1. Identity, Organisation & Payout Bank Verification">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14 }}>
            <span className="small muted">KYC status:</span>
            <StatusBadge status={partner.kycStatus} />
            {partner.bankVerified && <Badge tone="success">Bank Verified</Badge>}
          </div>
          <form onSubmit={onSubmitKyc} className="stack-form">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 12,
              }}
            >
              <TextField
                label="Organisation / Practice name"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
              />
              <TextField
                label="Phone number"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
              <TextField
                label="State"
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
              />
              <TextField label="City" value={city} onChange={(e) => setCity(e.target.value)} />
              <SelectField
                label="ID Document Type"
                value={idType}
                onChange={(e) => setIdType(e.target.value)}
              >
                <option value="NIN">National Identity Number (NIN)</option>
                <option value="Passport">International Passport</option>
                <option value="DriversLicense">Driver&apos;s Licence</option>
                <option value="BVN">Bank Verification Number (BVN)</option>
              </SelectField>
              <TextField
                label="ID Number"
                value={idNumber}
                onChange={(e) => setIdNumber(e.target.value)}
                required
              />
              <TextField
                label="CAC Registration No. (for organisations)"
                value={cacNumber}
                onChange={(e) => setCacNumber(e.target.value)}
              />
              <TextField
                label="Payout Bank Name"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                required
              />
              <TextField
                label="Bank Account Number"
                value={bankAccountNo}
                onChange={(e) => setBankAccountNo(e.target.value)}
                required
              />
              <TextField
                label="Account Holder Name (must match KYC)"
                value={bankAccountName}
                onChange={(e) => setBankAccountName(e.target.value)}
                required
              />
            </div>
            <div className="actions">
              <Button type="submit" loading={busy}>
                {partner.kycStatus === 'approved'
                  ? 'Update KYC details'
                  : 'Submit KYC for Admin review'}
              </Button>
            </div>
          </form>
        </Card>

        {/* Step 2: Agreement */}
        <Card title="2. Barakah Suite Partner Agreement (v2026.11-revamped)">
          {partner.agreementSignedAt ? (
            <Alert tone="success">
              Signed version <strong>{partner.agreementVersion}</strong> on{' '}
              {new Date(partner.agreementSignedAt).toLocaleDateString()}.
            </Alert>
          ) : (
            <form onSubmit={onSignAgreement} className="stack-form">
              <p className="small muted">
                As an independent collaborator under the Barakah Suite Partner Programme, you agree
                to ethical sales representation, customer-authorised onboarding (never sharing
                customer passwords or banking credentials), and commission accrual strictly on
                verified collected eligible subscription payments.
              </p>
              <TextField
                label="Type your full legal name as electronic signature"
                value={sigName}
                onChange={(e) => setSigName(e.target.value)}
                required
              />
              <div className="actions">
                <Button type="submit" loading={busy}>
                  Sign Partner Agreement
                </Button>
              </div>
            </form>
          )}
        </Card>

        {/* Step 3: Training */}
        <Card title="3. Introductory Partner Training & Ethical Sales Guidance">
          {partner.trainingCompletedAt ? (
            <Alert tone="success">
              Completed on {new Date(partner.trainingCompletedAt).toLocaleDateString()}.
            </Alert>
          ) : (
            <div className="stack-form">
              <p className="small muted">
                Review the core Barakah Suite modules (Accounting, Sales, Inventory, HR/Payroll,
                Zakah/Waqf, and Ethical Sales Guidelines) before activating your referral links.
              </p>
              <div className="actions">
                <Button onClick={onCompleteTraining} loading={busy}>
                  Mark Introductory Training Complete
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
