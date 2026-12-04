'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { act, ApiError, get } from '@/lib/api';
import { FundingApplicationsWorkbench } from '@/components/funding/applications-workbench';

type InstitutionType = 'non_interest_bank' | 'microfinance' | 'dfi' | 'cooperative' | 'fintech';
type FacilityStructure =
  | 'murabahah'
  | 'micro_murabahah'
  | 'ijarah'
  | 'istisna'
  | 'qard_hasan'
  | 'salam'
  | 'musharakah'
  | 'mudarabah';
type FundingNeed =
  | 'working_capital'
  | 'inventory_stock'
  | 'equipment_assets'
  | 'purchase_order'
  | 'contract_execution'
  | 'receivables'
  | 'local_trade'
  | 'import_export'
  | 'agriculture'
  | 'expansion'
  | 'projects'
  | 'growth_capital'
  | 'social_concessionary';
type FundingApplicationStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'more_info_needed'
  | 'approved'
  | 'rejected'
  | 'withdrawn'
  | 'disbursed';
type RejectionCategory =
  | 'partner_policy'
  | 'sector_exposure'
  | 'documentation_gap'
  | 'affordability'
  | 'collateral_or_guarantee'
  | 'other';
type FacilityStatus = 'active' | 'repaid' | 'defaulted' | 'written_off' | 'restructured';
type RepaymentStatus = 'scheduled' | 'partial' | 'paid' | 'overdue' | 'waived';
type DisputeCategory =
  | 'payment_not_reflected'
  | 'incorrect_overdue_days'
  | 'wrong_amount'
  | 'default_dispute'
  | 'recovery_period'
  | 'other';
type DisputeStatus = 'open' | 'under_review' | 'upheld' | 'rejected';
type AfcrAdjustmentType =
  | 'waive_recovery'
  | 'set_compliance_flag'
  | 'clear_compliance_flag'
  | 'override_deduction'
  | 'clear_default';

const INSTITUTION_TYPES: InstitutionType[] = [
  'non_interest_bank',
  'microfinance',
  'dfi',
  'cooperative',
  'fintech',
];
const INSTITUTION_TYPE_LABELS: Record<InstitutionType, string> = {
  non_interest_bank: 'Non-Interest Bank',
  microfinance: 'Islamic Microfinance',
  dfi: 'Development Finance Institution',
  cooperative: 'Cooperative / Takaful',
  fintech: 'Ethical Fintech Partner',
};
const FACILITY_STRUCTURES: FacilityStructure[] = [
  'murabahah',
  'micro_murabahah',
  'ijarah',
  'istisna',
  'qard_hasan',
  'salam',
  'musharakah',
  'mudarabah',
];
const FACILITY_STRUCTURE_LABELS: Record<FacilityStructure, string> = {
  murabahah: 'Murabahah (Cost-Plus)',
  micro_murabahah: 'Micro-Murabahah',
  ijarah: 'Ijarah (Asset Lease)',
  istisna: 'Istisna (Manufacturing / Project)',
  qard_hasan: 'Qard Hasan (Benevolent Loan)',
  salam: 'Salam (Forward Supply)',
  musharakah: 'Musharakah (Joint Partnership)',
  mudarabah: 'Mudarabah (Profit-Sharing)',
};
const FUNDING_NEED_LABELS: Record<FundingNeed, string> = {
  working_capital: 'Working Capital',
  inventory_stock: 'Inventory & Stock',
  equipment_assets: 'Equipment & Assets',
  purchase_order: 'Purchase Order Financing',
  contract_execution: 'Contract Execution',
  receivables: 'Invoices & Receivables',
  local_trade: 'Local Trade',
  import_export: 'Import & Export Trade',
  agriculture: 'Agriculture & Agribusiness',
  expansion: 'Business Expansion',
  projects: 'Projects & Infrastructure',
  growth_capital: 'Growth Capital',
  social_concessionary: 'Social & Concessionary Finance',
};
const REJECTION_CATEGORIES: RejectionCategory[] = [
  'partner_policy',
  'sector_exposure',
  'documentation_gap',
  'affordability',
  'collateral_or_guarantee',
  'other',
];
const REJECTION_CATEGORY_LABELS: Record<RejectionCategory, string> = {
  partner_policy: 'Partner Institution Policy',
  sector_exposure: 'Sector Exposure Limit',
  documentation_gap: 'Documentation Gap',
  affordability: 'Cash-Flow / Affordability',
  collateral_or_guarantee: 'Collateral or Guarantee Requirement',
  other: 'Other Non-Punitive Commercial Reason',
};
const DISPUTE_CATEGORY_LABELS: Record<DisputeCategory, string> = {
  payment_not_reflected: 'Verified Payment Not Reflected',
  incorrect_overdue_days: 'Incorrect Overdue Days Count',
  wrong_amount: 'Incorrect Instalment or Balance Amount',
  default_dispute: 'Contested Default Marker',
  recovery_period: 'Recovery Period Calculation Dispute',
  other: 'Other Compliance Record Dispute',
};
const AFCR_ADJUSTMENT_TYPES: AfcrAdjustmentType[] = [
  'waive_recovery',
  'set_compliance_flag',
  'clear_compliance_flag',
  'override_deduction',
  'clear_default',
];
const AFCR_ADJUSTMENT_TYPE_LABELS: Record<AfcrAdjustmentType, string> = {
  waive_recovery: 'Waive or Shorten Recovery Period',
  set_compliance_flag: 'Set Material Fraud / Compliance Flag',
  clear_compliance_flag: 'Clear Fraud / Compliance Flag',
  override_deduction: 'Override Compliance Deduction',
  clear_default: 'Clear Confirmed Default Marker',
};

interface AdminPartner {
  id: string;
  name: string;
  code: string;
  institutionType: InstitutionType;
  supportedStructures: FacilityStructure[];
  minAmountKobo: string;
  maxAmountKobo: string;
  contactEmail: string | null;
  status: string;
}

interface AdminApplication {
  id: string;
  tenantId: string;
  companyName: string;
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
  snapshotComplianceClassification: string | null;
  submittedAt: string | null;
}

interface AdminRepayment {
  id: string;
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

interface AdminFacility {
  id: string;
  tenantId: string;
  companyName: string;
  partnerId: string;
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
  repayments: AdminRepayment[];
}

interface AdminDispute {
  id: string;
  tenantId: string;
  companyName: string;
  facilityId: string | null;
  facilityRef: string | null;
  category: DisputeCategory;
  description: string;
  evidenceReference: string | null;
  status: DisputeStatus;
  resolutionNote: string | null;
  createdAt: string;
}

interface AdminAdjustment {
  id: string;
  tenantId: string;
  companyName: string;
  adjustmentType: AfcrAdjustmentType;
  payload: Record<string, unknown>;
  reason: string;
  evidenceReference: string;
  requestedBy: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  decidedBy: string | null;
  decisionNote: string | null;
  mine: boolean;
  canDecide: boolean;
}

interface CompanyOption {
  id: string;
  name: string;
}

interface AdminInvestmentListing {
  id: string;
  title: string;
  listing_type: string;
  issuer: string;
  sector: string;
  minimum_amount_kobo: string;
  target_amount_kobo: string;
  subscribed_amount_kobo: string;
  expected_return_bps: number;
  risk_level: string;
  regulatory_signed_off: boolean;
  regulatory_signoff_ref: string | null;
  status: string;
}

interface AdminInvestmentApp {
  id: string;
  company_name: string;
  listing_title: string;
  amount_kobo: string;
  status: string;
  reviewer_note: string | null;
}

type TabKey =
  | 'review_queue'
  | 'applications'
  | 'facilities'
  | 'disputes'
  | 'adjustments'
  | 'partners'
  | 'investments'
  | 'foundations';

interface ZakahFoundationRow {
  id: string;
  name: string;
  registration_no: string | null;
  email: string | null;
  bank_name: string;
  bank_account_no: string;
  bank_account_name: string;
  status: 'active' | 'inactive';
}

interface TakafulProviderRow {
  id: string;
  name: string;
  license_no: string | null;
  contact_email: string | null;
  website: string | null;
  status: 'active' | 'inactive';
}

interface TakafulPolicyAdminRow {
  id: string;
  company_name: string;
  provider_name: string;
  policy_no: string;
  programme_name: string;
  coverage_type: string;
  contribution_kobo: string;
  coverage_amount_kobo: string;
  end_date: string;
  status: string;
}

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

const today = () => new Date().toISOString().slice(0, 10);

export default function AdminFundingPage() {
  const toast = useToast();
  const [tab, setTab] = useState<TabKey>('review_queue');
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [applications, setApplications] = useState<AdminApplication[] | null>(null);
  const [appFilter, setAppFilter] = useState('all');
  const [facilities, setFacilities] = useState<AdminFacility[] | null>(null);
  const [facFilter, setFacFilter] = useState('all');
  const [expandedFacilityId, setExpandedFacilityId] = useState<string | null>(null);
  const [disputes, setDisputes] = useState<AdminDispute[] | null>(null);
  const [disputeFilter, setDisputeFilter] = useState('all');
  const [adjustments, setAdjustments] = useState<AdminAdjustment[] | null>(null);
  const [partners, setPartners] = useState<AdminPartner[] | null>(null);
  const [invListings, setInvListings] = useState<AdminInvestmentListing[] | null>(null);
  const [invApps, setInvApps] = useState<AdminInvestmentApp[] | null>(null);
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [foundations, setFoundations] = useState<ZakahFoundationRow[] | null>(null);
  const [takafulProviders, setTakafulProviders] = useState<TakafulProviderRow[] | null>(null);
  const [takafulPolicies, setTakafulPolicies] = useState<TakafulPolicyAdminRow[] | null>(null);
  const [fName, setFName] = useState('');
  const [fReg, setFReg] = useState('');
  const [fBank, setFBank] = useState('');
  const [fAccNo, setFAccNo] = useState('');
  const [fAccName, setFAccName] = useState('');
  const [tpName, setTpName] = useState('');
  const [tpLicense, setTpLicense] = useState('');
  const [tpEmail, setTpEmail] = useState('');

  // Investments modals
  const [invModalOpen, setInvModalOpen] = useState(false);
  const [invTitle, setInvTitle] = useState('');
  const [invDesc, setInvDesc] = useState('');
  const [invType, setInvType] = useState<
    'equity' | 'sukuk' | 'fund' | 'partnership' | 'murabahah_pool'
  >('sukuk');
  const [invIssuer, setInvIssuer] = useState('');
  const [invSector, setInvSector] = useState('Agribusiness');
  const [invMin, setInvMin] = useState('500,000');
  const [invTarget, setInvTarget] = useState('50,000,000');
  const [invReturn, setInvReturn] = useState('1400');
  const [invDisclosure, setInvDisclosure] = useState(
    'Capital is at risk; returns are indicative and non-guaranteed.',
  );
  const [signOffTarget, setSignOffTarget] = useState<AdminInvestmentListing | null>(null);
  const [signOffRef, setSignOffRef] = useState('');

  // Application modals
  const [rejectTarget, setRejectTarget] = useState<AdminApplication | null>(null);
  const [rejectCategory, setRejectCategory] = useState<RejectionCategory>('partner_policy');
  const [decisionNote, setDecisionNote] = useState('');
  const [infoTarget, setInfoTarget] = useState<AdminApplication | null>(null);
  const [disburseTarget, setDisburseTarget] = useState<AdminApplication | null>(null);
  const [directFacilityOpen, setDirectFacilityOpen] = useState(false);

  // Facility / Disbursement form state
  const [facTenantId, setFacTenantId] = useState('');
  const [facRef, setFacRef] = useState('');
  const [facPartnerId, setFacPartnerId] = useState('');
  const [facStructure, setFacStructure] = useState<FacilityStructure>('murabahah');
  const [facPrincipal, setFacPrincipal] = useState('');
  const [facMarkup, setFacMarkup] = useState('0');
  const [facTenure, setFacTenure] = useState('6');
  const [facDisbursedAt, setFacDisbursedAt] = useState(today());
  const [facFirstDueDate, setFacFirstDueDate] = useState(today());

  // Repayment verify modal
  const [verifyTarget, setVerifyTarget] = useState<{
    facility: AdminFacility;
    repayment: AdminRepayment;
  } | null>(null);
  const [paidAmount, setPaidAmount] = useState('');
  const [paidDate, setPaidDate] = useState(today());
  const [paidRef, setPaidRef] = useState('');

  // Confirm default modal
  const [defaultTarget, setDefaultTarget] = useState<AdminFacility | null>(null);
  const [defaultReason, setDefaultReason] = useState('');

  // Resolve dispute modal
  const [resolveTarget, setResolveTarget] = useState<AdminDispute | null>(null);
  const [resolveStatus, setResolveStatus] = useState<'under_review' | 'upheld' | 'rejected'>(
    'upheld',
  );
  const [resolveNote, setResolveNote] = useState('');

  // AFCR manual adjustment modals
  const [adjOpen, setAdjOpen] = useState(false);
  const [adjTenantId, setAdjTenantId] = useState('');
  const [adjType, setAdjType] = useState<AfcrAdjustmentType>('waive_recovery');
  const [adjDeduction, setAdjDeduction] = useState('0');
  const [adjExpiresAt, setAdjExpiresAt] = useState('');
  const [adjFacilityId, setAdjFacilityId] = useState('');
  const [adjEvidence, setAdjEvidence] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [decideAdjTarget, setDecideAdjTarget] = useState<{
    adj: AdminAdjustment;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [decideNote, setDecideNote] = useState('');

  // Add partner modal
  const [partnerOpen, setPartnerOpen] = useState(false);
  const [pName, setPName] = useState('');
  const [pCode, setPCode] = useState('');
  const [pType, setPType] = useState<InstitutionType>('non_interest_bank');
  const [pMin, setPMin] = useState('100,000');
  const [pMax, setPMax] = useState('50,000,000');
  const [pEmail, setPEmail] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [appsR, facsR, dispR, adjR, partR, compR, invLR, invAR, fndR, takR] = await Promise.all(
        [
          get<{ applications: AdminApplication[] }>(
            `/admin/funding/afcr-applications?status=${appFilter}`,
          ),
          get<{ facilities: AdminFacility[] }>(`/admin/funding/facilities?status=${facFilter}`),
          get<{ disputes: AdminDispute[] }>(`/admin/funding/disputes?status=${disputeFilter}`),
          get<{ adjustments: AdminAdjustment[] }>(`/admin/funding/adjustments?status=all`),
          get<{ partners: AdminPartner[] }>(`/admin/funding/partners`),
          get<{ companies: CompanyOption[] }>(`/admin/companies?limit=100`).catch(() => ({
            companies: [],
          })),
          get<{ listings: AdminInvestmentListing[] }>(`/admin/investments/listings`),
          get<{ applications: AdminInvestmentApp[] }>(`/admin/investments/applications`),
          get<{ foundations: ZakahFoundationRow[] }>(`/admin/zakah-foundations`),
          get<{ providers: TakafulProviderRow[]; policies: TakafulPolicyAdminRow[] }>(
            `/admin/takaful-providers`,
          ),
        ],
      );
      setApplications(appsR.applications);
      setFacilities(facsR.facilities);
      setDisputes(dispR.disputes);
      setAdjustments(adjR.adjustments);
      setPartners(partR.partners);
      setCompanies(compR.companies);
      setInvListings(invLR.listings);
      setInvApps(invAR.applications);
      setFoundations(fndR.foundations);
      setTakafulProviders(takR.providers);
      setTakafulPolicies(takR.policies);
      setError(null);
    } catch (e) {
      const err = e as ApiError;
      setError(err.status === 403 ? 'Your role cannot access the Funding console.' : err.message);
    }
  }, [appFilter, facFilter, disputeFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const reviewApp = async (app: AdminApplication, action: 'start_review' | 'approve') => {
    setBusyId(app.id);
    try {
      await act('POST', `/admin/funding/applications/${app.id}/review`, { action });
      toast(`Application ${app.applicationNo} updated`, 'success');
      await loadAll();
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitReject = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setBusyId(rejectTarget.id);
    try {
      await act('POST', `/admin/funding/applications/${rejectTarget.id}/review`, {
        action: 'reject',
        rejectionCategory: rejectCategory,
        decisionNote,
      });
      toast(`Recorded non-punitive rejection for ${rejectTarget.applicationNo}`, 'info');
      setRejectTarget(null);
      setDecisionNote('');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitInfoRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!infoTarget) return;
    setBusyId(infoTarget.id);
    try {
      await act('POST', `/admin/funding/applications/${infoTarget.id}/review`, {
        action: 'request_info',
        decisionNote,
      });
      toast(`Requested information on ${infoTarget.applicationNo}`, 'info');
      setInfoTarget(null);
      setDecisionNote('');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const openDisburseModal = (app: AdminApplication) => {
    setDisburseTarget(app);
    setFacRef(`FAC-${app.applicationNo.replace(/^FIN-/, '')}`);
    setFacPartnerId(app.partnerId || partners?.[0]?.id || '');
    setFacStructure(app.facilityStructure);
    const naira = (BigInt(app.requestedAmountKobo) / 100n).toString();
    setFacPrincipal(naira);
    setFacMarkup('0');
    setFacTenure(String(app.preferredTenureMonths));
    setFacDisbursedAt(today());
    setFacFirstDueDate(today());
  };

  const openDirectFacilityModal = () => {
    setDirectFacilityOpen(true);
    setFacTenantId(companies[0]?.id ?? '');
    setFacRef(`FAC-${Date.now().toString().slice(-6)}`);
    setFacPartnerId(partners?.[0]?.id ?? '');
    setFacStructure('murabahah');
    setFacPrincipal('');
    setFacMarkup('0');
    setFacTenure('6');
    setFacDisbursedAt(today());
    setFacFirstDueDate(today());
  };

  const submitDisburseOrDirect = async (e: FormEvent) => {
    e.preventDefault();
    const principalKobo = parseNairaToKobo(facPrincipal);
    const markupKobo = parseNairaToKobo(facMarkup || '0');
    if (!principalKobo || principalKobo <= 0n || markupKobo === null || markupKobo < 0n) {
      toast('Enter valid principal and markup amounts.', 'danger');
      return;
    }
    const tenure = Number.parseInt(facTenure, 10);
    setBusyId('disburse');
    try {
      if (disburseTarget) {
        await act('POST', `/admin/funding/applications/${disburseTarget.id}/disburse`, {
          facilityRef: facRef,
          partnerId: facPartnerId,
          facilityStructure: facStructure,
          principalAmountKobo: principalKobo.toString(),
          markupAmountKobo: markupKobo.toString(),
          tenureMonths: tenure,
          disbursedAt: facDisbursedAt,
          firstDueDate: facFirstDueDate,
        });
        toast(`Disbursed facility ${facRef}`, 'success');
        setDisburseTarget(null);
      } else {
        await act('POST', `/admin/funding/facilities`, {
          tenantId: facTenantId,
          facilityRef: facRef,
          partnerId: facPartnerId,
          facilityStructure: facStructure,
          principalAmountKobo: principalKobo.toString(),
          markupAmountKobo: markupKobo.toString(),
          tenureMonths: tenure,
          disbursedAt: facDisbursedAt,
          firstDueDate: facFirstDueDate,
        });
        toast(`Recorded partner facility ${facRef}`, 'success');
        setDirectFacilityOpen(false);
      }
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitVerifyRepayment = async (e: FormEvent) => {
    e.preventDefault();
    if (!verifyTarget) return;
    const kobo = parseNairaToKobo(paidAmount);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid positive payment amount.', 'danger');
      return;
    }
    setBusyId(verifyTarget.repayment.id);
    try {
      await act('POST', `/admin/funding/repayments/${verifyTarget.repayment.id}/verify`, {
        amountPaidKobo: kobo.toString(),
        paidDate,
        paymentReference: paidRef,
      });
      toast(`Verified instalment #${verifyTarget.repayment.instalmentNo}`, 'success');
      setVerifyTarget(null);
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitDefault = async (e: FormEvent) => {
    e.preventDefault();
    if (!defaultTarget) return;
    setBusyId(defaultTarget.id);
    try {
      await act('POST', `/admin/funding/facilities/${defaultTarget.id}/default`, {
        reason: defaultReason,
      });
      toast(`Confirmed default on ${defaultTarget.facilityRef}`, 'danger');
      setDefaultTarget(null);
      setDefaultReason('');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitResolveDispute = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolveTarget) return;
    setBusyId(resolveTarget.id);
    try {
      await act('POST', `/admin/funding/disputes/${resolveTarget.id}/resolve`, {
        status: resolveStatus,
        resolutionNote: resolveNote,
      });
      toast(`Dispute marked ${resolveStatus.replace(/_/g, ' ')}`, 'success');
      setResolveTarget(null);
      setResolveNote('');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitRequestAdjustment = async (e: FormEvent) => {
    e.preventDefault();
    setBusyId('adj');
    try {
      const payload: Record<string, unknown> = {};
      if (adjType === 'override_deduction') {
        payload.deduction = Number.parseFloat(adjDeduction);
        if (adjExpiresAt) payload.expiresAt = adjExpiresAt;
      }
      if (adjType === 'clear_default') {
        payload.facilityId = adjFacilityId;
      }
      await act('POST', `/admin/funding/adjustments`, {
        tenantId: adjTenantId,
        adjustmentType: adjType,
        reason: adjReason,
        evidenceReference: adjEvidence,
        payload,
      });
      toast('Adjustment requested — awaiting secondary super-admin approval', 'success');
      setAdjOpen(false);
      setAdjReason('');
      setAdjEvidence('');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitDecideAdjustment = async (e: FormEvent) => {
    e.preventDefault();
    if (!decideAdjTarget) return;
    setBusyId(decideAdjTarget.adj.id);
    try {
      await act('POST', `/admin/funding/adjustments/${decideAdjTarget.adj.id}/decide`, {
        decision: decideAdjTarget.decision,
        decisionNote: decideNote.trim() || undefined,
      });
      toast(
        decideAdjTarget.decision === 'approved'
          ? 'Manual adjustment approved and BAI recalculated'
          : 'Manual adjustment rejected',
        'success',
      );
      setDecideAdjTarget(null);
      setDecideNote('');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitPartner = async (e: FormEvent) => {
    e.preventDefault();
    const minKobo = parseNairaToKobo(pMin);
    const maxKobo = parseNairaToKobo(pMax);
    if (minKobo === null || maxKobo === null) {
      toast('Enter valid min/max amounts.', 'danger');
      return;
    }
    setBusyId('partner');
    try {
      await act('POST', `/admin/funding/partners`, {
        name: pName,
        code: pCode.toUpperCase(),
        institutionType: pType,
        supportedStructures: ['murabahah', 'ijarah', 'qard_hasan'],
        minAmountKobo: minKobo.toString(),
        maxAmountKobo: maxKobo.toString(),
        contactEmail: pEmail.trim() || undefined,
      });
      toast(`Added partner ${pName}`, 'success');
      setPartnerOpen(false);
      setPName('');
      setPCode('');
      setPEmail('');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const togglePartner = async (p: AdminPartner) => {
    setBusyId(p.id);
    try {
      await act('PATCH', `/admin/funding/partners/${p.id}`, {
        status: p.status === 'active' ? 'inactive' : 'active',
      });
      toast(`${p.name} updated`, 'success');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const createInvestmentListing = async (e: FormEvent) => {
    e.preventDefault();
    const minKobo = parseNairaToKobo(invMin);
    const targetKobo = parseNairaToKobo(invTarget);
    if (!minKobo || !targetKobo) {
      toast('Enter valid minimum and target amounts.', 'danger');
      return;
    }
    setBusyId('inv');
    try {
      await act('POST', '/admin/investments/listings', {
        title: invTitle,
        description: invDesc,
        listingType: invType,
        issuer: invIssuer,
        sector: invSector,
        minimumAmountKobo: minKobo.toString(),
        targetAmountKobo: targetKobo.toString(),
        expectedReturnBps: Number(invReturn) || 0,
        riskLevel: 'moderate',
        riskDisclosure: invDisclosure,
        startDate: today(),
        endDate: '2027-12-31',
      });
      toast('Investment listing created as draft', 'success');
      setInvModalOpen(false);
      setInvTitle('');
      setInvDesc('');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const submitSignOff = async (e: FormEvent) => {
    e.preventDefault();
    if (!signOffTarget) return;
    setBusyId(signOffTarget.id);
    try {
      await act('POST', `/admin/investments/listings/${signOffTarget.id}/sign-off`, {
        regulatorySignoffRef: signOffRef,
      });
      toast('Regulatory compliance sign-off recorded', 'success');
      setSignOffTarget(null);
      setSignOffRef('');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const listingAction = async (id: string, action: 'publish' | 'close') => {
    setBusyId(id);
    try {
      await act('POST', `/admin/investments/listings/${id}/${action}`);
      toast(`Listing ${action}ed`, 'success');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const reviewInvApp = async (id: string, status: 'approved' | 'rejected') => {
    setBusyId(id);
    try {
      await act('POST', `/admin/investments/applications/${id}/review`, { status });
      toast(`Investment application ${status}`, 'success');
      await loadAll();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHead
        title="Funding & AFCR Compliance"
        sub="Review financing applications, verify partner repayments, resolve compliance disputes, and govern four-eyes AFCR overrides."
        actions={
          <div className="segmented" role="tablist" aria-label="Funding sections">
            {(
              [
                ['review_queue', 'Application Queue'],
                ['applications', 'AFCR Disbursements'],
                ['facilities', 'Facilities & Repayments'],
                ['disputes', 'Disputes'],
                ['adjustments', 'AFCR Overrides'],
                ['partners', 'Partners'],
                ['investments', 'Investments'],
                ['foundations', 'Foundations & Takaful'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
                {label}
              </button>
            ))}
          </div>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}

      {tab === 'review_queue' && <FundingApplicationsWorkbench />}

      {/* 1. APPLICATIONS */}
      {tab === 'applications' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Financing Applications</h2>
              <p className="small muted">
                Rejections are strictly non-punitive and never alter the tenant&rsquo;s AFCR or BAI.
              </p>
            </div>
            <div className="segmented">
              {(
                ['all', 'submitted', 'under_review', 'approved', 'disbursed', 'rejected'] as const
              ).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={appFilter === s}
                  onClick={() => setAppFilter(s)}
                >
                  {s.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </div>

          {!applications ? (
            <Skeleton />
          ) : applications.length === 0 ? (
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
                  {applications.map((a) => (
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
                              onClick={() => reviewApp(a, 'start_review')}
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
                                onClick={() => reviewApp(a, 'approve')}
                              >
                                Approve
                              </Button>
                              <Button
                                small
                                variant="secondary"
                                onClick={() => {
                                  setInfoTarget(a);
                                  setDecisionNote('');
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
                                  setDecisionNote('');
                                }}
                              >
                                Reject
                              </Button>
                            </>
                          )}
                          {a.status === 'approved' && (
                            <Button small onClick={() => openDisburseModal(a)}>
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
        </Card>
      )}

      {/* 2. FACILITIES & REPAYMENTS */}
      {tab === 'facilities' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Disbursed Facilities &amp; Repayment Schedules</h2>
              <p className="small muted">
                Verify partner repayments or confirm defaults. Changes recalculate AFCR and BAI
                immediately.
              </p>
            </div>
            <div className="actions">
              <div className="segmented">
                {(['all', 'active', 'defaulted', 'repaid'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={facFilter === s}
                    onClick={() => setFacFilter(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <Button onClick={openDirectFacilityModal}>Record partner facility</Button>
            </div>
          </div>

          {!facilities ? (
            <Skeleton />
          ) : facilities.length === 0 ? (
            <EmptyState icon="landmark" title="No financing facilities">
              Disburse an approved application or record a partner-verified facility.
            </EmptyState>
          ) : (
            <div style={{ display: 'grid', gap: 14 }}>
              {facilities.map((f) => {
                const open = expandedFacilityId === f.id;
                const overdueMax = Math.max(0, ...f.repayments.map((r) => r.daysOverdue));
                return (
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
                          {f.facilityRef} · {f.companyName}
                        </strong>
                        <div className="small muted">
                          {f.partnerName} · {FACILITY_STRUCTURE_LABELS[f.facilityStructure]} · Total{' '}
                          {formatNaira(f.totalRepayableKobo)} · Maturity {f.maturityDate}
                        </div>
                      </div>
                      <div className="actions">
                        {overdueMax > 0 && <Badge tone="danger">{overdueMax}d overdue</Badge>}
                        <StatusBadge status={f.status} />
                        <Button
                          small
                          variant="secondary"
                          onClick={() => setExpandedFacilityId(open ? null : f.id)}
                        >
                          {open ? 'Hide schedule' : `Schedule (${f.repayments.length})`}
                        </Button>
                        {f.status !== 'repaid' && f.status !== 'defaulted' && (
                          <Button
                            small
                            variant="danger"
                            onClick={() => {
                              setDefaultTarget(f);
                              setDefaultReason('');
                            }}
                          >
                            Confirm default
                          </Button>
                        )}
                      </div>
                    </div>

                    {open && (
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
                              <th className="num-col">Actions</th>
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
                                      ? `${r.maxDaysOverdue}d resolved`
                                      : '—'}
                                </td>
                                <td className="small">{r.paymentReference ?? '—'}</td>
                                <td className="num-col">
                                  {r.status !== 'paid' && r.status !== 'waived' && (
                                    <Button
                                      small
                                      onClick={() => {
                                        const rem =
                                          BigInt(r.amountDueKobo) - BigInt(r.amountPaidKobo);
                                        setVerifyTarget({ facility: f, repayment: r });
                                        setPaidAmount((rem / 100n).toString());
                                        setPaidDate(today());
                                        setPaidRef('');
                                      }}
                                    >
                                      Verify payment
                                    </Button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {/* 3. DISPUTES */}
      {tab === 'disputes' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Compliance &amp; Repayment Disputes</h2>
              <p className="small muted">Investigate customer-submitted AFCR record disputes.</p>
            </div>
            <div className="segmented">
              {(['all', 'open', 'under_review', 'upheld', 'rejected'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={disputeFilter === s}
                  onClick={() => setDisputeFilter(s)}
                >
                  {s.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </div>

          {!disputes ? (
            <Skeleton />
          ) : disputes.length === 0 ? (
            <EmptyState icon="shield-check" title="No financing disputes">
              Disputes raised by businesses on repayments or compliance flags appear here.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Category &amp; Facility</th>
                    <th>Description</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {disputes.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <strong>{d.companyName}</strong>
                      </td>
                      <td>
                        <div>{DISPUTE_CATEGORY_LABELS[d.category]}</div>
                        <div className="small muted">{d.facilityRef ?? 'General'}</div>
                      </td>
                      <td>
                        <div>{d.description}</div>
                        {d.evidenceReference && (
                          <div className="small muted">Evidence: {d.evidenceReference}</div>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={d.status} />
                      </td>
                      <td className="num-col">
                        <Button
                          small
                          variant="secondary"
                          onClick={() => {
                            setResolveTarget(d);
                            setResolveStatus('upheld');
                            setResolveNote(d.resolutionNote ?? '');
                          }}
                        >
                          Resolve
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* 4. AFCR OVERRIDES (FOUR-EYES) */}
      {tab === 'adjustments' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Manual AFCR Overrides (Four-Eyes Control)</h2>
              <p className="small muted">
                Every manual override requires documented evidence and approval by a second Super
                Admin.
              </p>
            </div>
            <Button
              onClick={() => {
                setAdjTenantId(companies[0]?.id ?? '');
                setAdjOpen(true);
              }}
            >
              Request manual adjustment
            </Button>
          </div>

          {!adjustments ? (
            <Skeleton />
          ) : adjustments.length === 0 ? (
            <EmptyState icon="check-check" title="No manual AFCR overrides">
              Any manual compliance flag, recovery waiver, or deduction override will appear here
              with its full approval trail.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Adjustment</th>
                    <th>Evidence &amp; Reason</th>
                    <th>Requested by</th>
                    <th>Status</th>
                    <th className="num-col">Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {adjustments.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <strong>{a.companyName}</strong>
                      </td>
                      <td>{AFCR_ADJUSTMENT_TYPE_LABELS[a.adjustmentType]}</td>
                      <td>
                        <div className="small muted">Evidence: {a.evidenceReference}</div>
                        <div className="small">{a.reason}</div>
                      </td>
                      <td>{a.requestedBy}</td>
                      <td>
                        <StatusBadge status={a.status} />
                      </td>
                      <td className="num-col">
                        <div className="actions" style={{ justifyContent: 'flex-end' }}>
                          {a.canDecide ? (
                            <>
                              <Button
                                small
                                onClick={() => {
                                  setDecideAdjTarget({ adj: a, decision: 'approved' });
                                  setDecideNote('');
                                }}
                              >
                                Approve
                              </Button>
                              <Button
                                small
                                variant="danger"
                                onClick={() => {
                                  setDecideAdjTarget({ adj: a, decision: 'rejected' });
                                  setDecideNote('');
                                }}
                              >
                                Reject
                              </Button>
                            </>
                          ) : a.status === 'pending' && a.mine ? (
                            <span className="small muted">Needs a second super admin</span>
                          ) : (
                            <span className="small muted">{a.decidedBy ?? '—'}</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* 5. PARTNERS */}
      {tab === 'partners' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Partner Financial Institutions</h2>
              <p className="small muted">
                Participating non-interest banks, DFIs, and ethical finance partners.
              </p>
            </div>
            <Button onClick={() => setPartnerOpen(true)}>Add partner institution</Button>
          </div>

          {!partners ? (
            <Skeleton />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Institution</th>
                    <th>Code</th>
                    <th>Type</th>
                    <th>Ticket range</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {partners.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.name}</strong>
                        {p.contactEmail && <div className="small muted">{p.contactEmail}</div>}
                      </td>
                      <td className="num">{p.code}</td>
                      <td>{INSTITUTION_TYPE_LABELS[p.institutionType]}</td>
                      <td className="num">
                        {formatNaira(p.minAmountKobo)} – {formatNaira(p.maxAmountKobo)}
                      </td>
                      <td>
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="num-col">
                        <Button
                          small
                          variant="secondary"
                          loading={busyId === p.id}
                          onClick={() => togglePartner(p)}
                        >
                          {p.status === 'active' ? 'Deactivate' : 'Activate'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* 6. INVESTMENTS */}
      {tab === 'investments' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Card>
            <div className="card-head">
              <div>
                <h2>Shari’ah Investment Listings (INVST-001..007)</h2>
                <p className="small muted">
                  Regulatory compliance sign-off is required before any listing can be published.
                </p>
              </div>
              <Button onClick={() => setInvModalOpen(true)}>Create listing</Button>
            </div>
            {!invListings ? (
              <Skeleton />
            ) : invListings.length === 0 ? (
              <EmptyState icon="trending-up" title="No investment listings yet" />
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Listing</th>
                      <th>Issuer</th>
                      <th className="num-col">Subscribed / Target</th>
                      <th>Compliance</th>
                      <th>Status</th>
                      <th className="num-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invListings.map((l) => (
                      <tr key={l.id}>
                        <td>
                          <strong>{l.title}</strong>
                          <div className="small muted">
                            {l.listing_type} · {l.sector} ·{' '}
                            {(l.expected_return_bps / 100).toFixed(1)}%
                          </div>
                        </td>
                        <td>{l.issuer}</td>
                        <td className="num num-col">
                          {formatNaira(l.subscribed_amount_kobo)} /{' '}
                          {formatNaira(l.target_amount_kobo)}
                        </td>
                        <td>
                          {l.regulatory_signed_off ? (
                            <Badge tone="success">Signed off ({l.regulatory_signoff_ref})</Badge>
                          ) : (
                            <Badge tone="warning">Needs sign-off</Badge>
                          )}
                        </td>
                        <td>
                          <StatusBadge status={l.status} />
                        </td>
                        <td className="num-col">
                          <div className="actions" style={{ justifyContent: 'flex-end' }}>
                            {!l.regulatory_signed_off && (
                              <Button
                                small
                                variant="secondary"
                                onClick={() => {
                                  setSignOffTarget(l);
                                  setSignOffRef('');
                                }}
                              >
                                Sign off
                              </Button>
                            )}
                            {l.status === 'draft' && l.regulatory_signed_off && (
                              <Button
                                small
                                loading={busyId === l.id}
                                onClick={() => listingAction(l.id, 'publish')}
                              >
                                Publish
                              </Button>
                            )}
                            {l.status === 'open' && (
                              <Button
                                small
                                variant="secondary"
                                loading={busyId === l.id}
                                onClick={() => listingAction(l.id, 'close')}
                              >
                                Close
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
          </Card>

          <Card title="Investor Applications Queue">
            {!invApps ? (
              <Skeleton />
            ) : invApps.length === 0 ? (
              <p className="small muted">No investor applications yet.</p>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>Listing</th>
                      <th className="num-col">Amount</th>
                      <th>Status</th>
                      <th className="num-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invApps.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <strong>{a.company_name}</strong>
                        </td>
                        <td>{a.listing_title}</td>
                        <td className="num num-col">{formatNaira(a.amount_kobo)}</td>
                        <td>
                          <StatusBadge status={a.status} />
                        </td>
                        <td className="num-col">
                          {(a.status === 'submitted' || a.status === 'under_review') && (
                            <div className="actions" style={{ justifyContent: 'flex-end' }}>
                              <Button
                                small
                                loading={busyId === a.id}
                                onClick={() => reviewInvApp(a.id, 'approved')}
                              >
                                Approve
                              </Button>
                              <Button
                                small
                                variant="danger"
                                loading={busyId === a.id}
                                onClick={() => reviewInvApp(a.id, 'rejected')}
                              >
                                Reject
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 7. FOUNDATIONS & TAKAFUL */}
      {tab === 'foundations' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title="Accredited Zakah Foundations">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusyId('foundation');
                try {
                  await act('POST', '/admin/zakah-foundations', {
                    name: fName,
                    registrationNo: fReg || undefined,
                    bankName: fBank,
                    bankAccountNo: fAccNo,
                    bankAccountName: fAccName,
                  });
                  toast('Zakah foundation added', 'success');
                  setFName('');
                  setFReg('');
                  setFBank('');
                  setFAccNo('');
                  setFAccName('');
                  await loadAll();
                } catch (err) {
                  toast((err as Error).message, 'danger');
                } finally {
                  setBusyId(null);
                }
              }}
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: 10,
                alignItems: 'end',
                marginBottom: 14,
              }}
            >
              <TextField
                label="Foundation name"
                required
                value={fName}
                onChange={(e) => setFName(e.target.value)}
              />
              <TextField
                label="CAC Reg No"
                value={fReg}
                onChange={(e) => setFReg(e.target.value)}
              />
              <TextField
                label="Bank name"
                required
                value={fBank}
                onChange={(e) => setFBank(e.target.value)}
              />
              <TextField
                label="Account number"
                required
                value={fAccNo}
                onChange={(e) => setFAccNo(e.target.value)}
              />
              <TextField
                label="Account name"
                required
                value={fAccName}
                onChange={(e) => setFAccName(e.target.value)}
              />
              <Button type="submit" loading={busyId === 'foundation'}>
                Add foundation
              </Button>
            </form>
            {!foundations ? (
              <Skeleton />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Foundation</th>
                      <th>Reg No</th>
                      <th>Settlement Account</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {foundations.map((f) => (
                      <tr key={f.id}>
                        <td>
                          <strong>{f.name}</strong>
                          {f.email && <div className="small muted">{f.email}</div>}
                        </td>
                        <td>{f.registration_no ?? '—'}</td>
                        <td>
                          {f.bank_name} · <code>{f.bank_account_no}</code> ({f.bank_account_name})
                        </td>
                        <td>
                          <StatusBadge status={f.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Takaful Providers">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusyId('takaful-provider');
                try {
                  await act('POST', '/admin/takaful-providers', {
                    name: tpName,
                    licenseNo: tpLicense || undefined,
                    contactEmail: tpEmail || undefined,
                  });
                  toast('Takaful provider added', 'success');
                  setTpName('');
                  setTpLicense('');
                  setTpEmail('');
                  await loadAll();
                } catch (err) {
                  toast((err as Error).message, 'danger');
                } finally {
                  setBusyId(null);
                }
              }}
              style={{
                display: 'flex',
                gap: 10,
                alignItems: 'flex-end',
                flexWrap: 'wrap',
                marginBottom: 14,
              }}
            >
              <TextField
                label="Provider name"
                required
                value={tpName}
                onChange={(e) => setTpName(e.target.value)}
              />
              <TextField
                label="NAICOM License"
                value={tpLicense}
                onChange={(e) => setTpLicense(e.target.value)}
              />
              <TextField
                label="Contact e-mail"
                type="email"
                value={tpEmail}
                onChange={(e) => setTpEmail(e.target.value)}
              />
              <Button type="submit" loading={busyId === 'takaful-provider'}>
                Add Takaful provider
              </Button>
            </form>
            {!takafulProviders ? (
              <Skeleton />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>NAICOM License</th>
                      <th>Email</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {takafulProviders.map((tp) => (
                      <tr key={tp.id}>
                        <td>
                          <strong>{tp.name}</strong>
                        </td>
                        <td>{tp.license_no ?? '—'}</td>
                        <td>{tp.contact_email ?? '—'}</td>
                        <td>
                          <StatusBadge status={tp.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Tenant Takaful Policies">
            {!takafulPolicies ? (
              <Skeleton />
            ) : takafulPolicies.length === 0 ? (
              <p className="small muted">No tenant Takaful policies enrolled yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Business</th>
                      <th>Policy</th>
                      <th>Provider</th>
                      <th>Type</th>
                      <th className="num-col">Contribution</th>
                      <th className="num-col">Coverage</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {takafulPolicies.map((p) => (
                      <tr key={p.id}>
                        <td>{p.company_name}</td>
                        <td>
                          <strong>{p.programme_name}</strong>
                          <div className="small muted">{p.policy_no}</div>
                        </td>
                        <td>{p.provider_name}</td>
                        <td>{p.coverage_type}</td>
                        <td className="num num-col">{formatNaira(p.contribution_kobo)}</td>
                        <td className="num num-col">{formatNaira(p.coverage_amount_kobo)}</td>
                        <td>
                          <StatusBadge status={p.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Non-punitive Rejection Modal */}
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
            value={decisionNote}
            onChange={(e) => setDecisionNote(e.target.value)}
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

      {/* Request Info Modal */}
      <Modal
        open={Boolean(infoTarget)}
        onClose={() => setInfoTarget(null)}
        title={`Request More Info · ${infoTarget?.applicationNo ?? ''}`}
      >
        <form onSubmit={submitInfoRequest} style={{ display: 'grid', gap: 14 }}>
          <TextAreaField
            label="What additional documentation or clarification is needed?"
            required
            rows={3}
            value={decisionNote}
            onChange={(e) => setDecisionNote(e.target.value)}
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

      {/* Disburse or Direct Facility Modal */}
      <Modal
        open={Boolean(disburseTarget) || directFacilityOpen}
        onClose={() => {
          setDisburseTarget(null);
          setDirectFacilityOpen(false);
        }}
        title={
          disburseTarget
            ? `Disburse Facility · ${disburseTarget.applicationNo}`
            : 'Record Partner-Verified Facility'
        }
      >
        <form onSubmit={submitDisburseOrDirect} style={{ display: 'grid', gap: 14 }}>
          {!disburseTarget && (
            <SelectField
              label="Company"
              value={facTenantId}
              onChange={(e) => setFacTenantId(e.target.value)}
              required
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
          )}
          <div className="form-row">
            <TextField
              label="Facility reference"
              required
              value={facRef}
              onChange={(e) => setFacRef(e.target.value)}
            />
            <SelectField
              label="Partner institution"
              required
              value={facPartnerId}
              onChange={(e) => setFacPartnerId(e.target.value)}
            >
              {(partners ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="form-row">
            <SelectField
              label="Shari’ah structure"
              value={facStructure}
              onChange={(e) => setFacStructure(e.target.value as FacilityStructure)}
            >
              {FACILITY_STRUCTURES.map((s) => (
                <option key={s} value={s}>
                  {FACILITY_STRUCTURE_LABELS[s]}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Tenure (months)"
              type="number"
              min={1}
              max={120}
              required
              value={facTenure}
              onChange={(e) => setFacTenure(e.target.value)}
            />
          </div>
          <div className="form-row">
            <MoneyField
              label="Principal amount"
              required
              value={facPrincipal}
              onChange={(e) => setFacPrincipal(e.target.value)}
            />
            <MoneyField
              label="Markup / return (0 for Qard Hasan)"
              value={facMarkup}
              onChange={(e) => setFacMarkup(e.target.value)}
            />
          </div>
          <div className="form-row">
            <TextField
              label="Disbursement date"
              type="date"
              required
              value={facDisbursedAt}
              onChange={(e) => setFacDisbursedAt(e.target.value)}
            />
            <TextField
              label="First instalment due date"
              type="date"
              required
              value={facFirstDueDate}
              onChange={(e) => setFacFirstDueDate(e.target.value)}
            />
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setDisburseTarget(null);
                setDirectFacilityOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" loading={busyId === 'disburse'}>
              Save facility &amp; schedule
            </Button>
          </div>
        </form>
      </Modal>

      {/* Verify Repayment Modal */}
      <Modal
        open={Boolean(verifyTarget)}
        onClose={() => setVerifyTarget(null)}
        title={`Verify Payment · ${verifyTarget?.facility.facilityRef ?? ''} #${verifyTarget?.repayment.instalmentNo ?? ''}`}
      >
        <form onSubmit={submitVerifyRepayment} style={{ display: 'grid', gap: 14 }}>
          <MoneyField
            label="Verified amount paid"
            required
            value={paidAmount}
            onChange={(e) => setPaidAmount(e.target.value)}
          />
          <TextField
            label="Partner settlement date"
            type="date"
            required
            value={paidDate}
            onChange={(e) => setPaidDate(e.target.value)}
          />
          <TextField
            label="Partner payment reference"
            required
            value={paidRef}
            onChange={(e) => setPaidRef(e.target.value)}
            placeholder="e.g. JAIZ-STL-90211"
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setVerifyTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === verifyTarget?.repayment.id}>
              Verify payment
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirm Default Modal */}
      <Modal
        open={Boolean(defaultTarget)}
        onClose={() => setDefaultTarget(null)}
        title={`Confirm Default · ${defaultTarget?.facilityRef ?? ''}`}
      >
        <form onSubmit={submitDefault} style={{ display: 'grid', gap: 14 }}>
          <Alert tone="danger">
            Confirming default applies a 50-point AFCR deduction and classifies the business as
            Restricted until formally cleared via secondary approval.
          </Alert>
          <TextAreaField
            label="Partner default confirmation & reference"
            required
            rows={3}
            value={defaultReason}
            onChange={(e) => setDefaultReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDefaultTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busyId === defaultTarget?.id}>
              Confirm default
            </Button>
          </div>
        </form>
      </Modal>

      {/* Resolve Dispute Modal */}
      <Modal
        open={Boolean(resolveTarget)}
        onClose={() => setResolveTarget(null)}
        title="Resolve Financing Dispute"
      >
        <form onSubmit={submitResolveDispute} style={{ display: 'grid', gap: 14 }}>
          <SelectField
            label="Outcome"
            value={resolveStatus}
            onChange={(e) =>
              setResolveStatus(e.target.value as 'under_review' | 'upheld' | 'rejected')
            }
          >
            <option value="under_review">Under review</option>
            <option value="upheld">Upheld (correction needed)</option>
            <option value="rejected">Rejected (record confirmed accurate)</option>
          </SelectField>
          <TextAreaField
            label="Resolution note"
            required
            rows={3}
            value={resolveNote}
            onChange={(e) => setResolveNote(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setResolveTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === resolveTarget?.id}>
              Save resolution
            </Button>
          </div>
        </form>
      </Modal>

      {/* Request AFCR Manual Adjustment Modal */}
      <Modal
        open={adjOpen}
        onClose={() => setAdjOpen(false)}
        title="Request Manual AFCR Adjustment"
      >
        <form onSubmit={submitRequestAdjustment} style={{ display: 'grid', gap: 14 }}>
          <SelectField
            label="Company"
            required
            value={adjTenantId}
            onChange={(e) => setAdjTenantId(e.target.value)}
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Adjustment type"
            value={adjType}
            onChange={(e) => setAdjType(e.target.value as AfcrAdjustmentType)}
          >
            {AFCR_ADJUSTMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {AFCR_ADJUSTMENT_TYPE_LABELS[t]}
              </option>
            ))}
          </SelectField>
          {adjType === 'override_deduction' && (
            <div className="form-row">
              <TextField
                label="Override deduction (0-100)"
                type="number"
                min={0}
                max={100}
                required
                value={adjDeduction}
                onChange={(e) => setAdjDeduction(e.target.value)}
              />
              <TextField
                label="Expiry date (optional)"
                type="date"
                value={adjExpiresAt}
                onChange={(e) => setAdjExpiresAt(e.target.value)}
              />
            </div>
          )}
          {adjType === 'clear_default' && (
            <TextField
              label="Defaulted facility ID"
              required
              value={adjFacilityId}
              onChange={(e) => setAdjFacilityId(e.target.value)}
              placeholder="UUID of defaulted facility"
            />
          )}
          <TextField
            label="Documented evidence reference"
            required
            value={adjEvidence}
            onChange={(e) => setAdjEvidence(e.target.value)}
            placeholder="e.g. PARTNER-CLEARANCE-2026-14"
          />
          <TextAreaField
            label="Justification"
            required
            rows={3}
            value={adjReason}
            onChange={(e) => setAdjReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setAdjOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === 'adj'}>
              Submit for secondary approval
            </Button>
          </div>
        </form>
      </Modal>

      {/* Decide AFCR Adjustment Modal */}
      <Modal
        open={Boolean(decideAdjTarget)}
        onClose={() => setDecideAdjTarget(null)}
        title={
          decideAdjTarget?.decision === 'approved'
            ? 'Approve Manual AFCR Adjustment'
            : 'Reject Manual AFCR Adjustment'
        }
      >
        <form onSubmit={submitDecideAdjustment} style={{ display: 'grid', gap: 14 }}>
          <p className="small">
            {decideAdjTarget
              ? `${AFCR_ADJUSTMENT_TYPE_LABELS[decideAdjTarget.adj.adjustmentType]} for ${decideAdjTarget.adj.companyName}`
              : ''}
          </p>
          <TextAreaField
            label="Decision note (optional)"
            rows={3}
            value={decideNote}
            onChange={(e) => setDecideNote(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDecideAdjTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={decideAdjTarget?.decision === 'rejected' ? 'danger' : 'primary'}
              loading={busyId === decideAdjTarget?.adj.id}
            >
              Confirm {decideAdjTarget?.decision}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add Partner Modal */}
      <Modal
        open={partnerOpen}
        onClose={() => setPartnerOpen(false)}
        title="Add Partner Institution"
      >
        <form onSubmit={submitPartner} style={{ display: 'grid', gap: 14 }}>
          <div className="form-row">
            <TextField
              label="Institution name"
              required
              value={pName}
              onChange={(e) => setPName(e.target.value)}
            />
            <TextField
              label="Short code"
              required
              value={pCode}
              onChange={(e) => setPCode(e.target.value)}
              placeholder="e.g. ALTBank"
            />
          </div>
          <SelectField
            label="Institution type"
            value={pType}
            onChange={(e) => setPType(e.target.value as InstitutionType)}
          >
            {INSTITUTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {INSTITUTION_TYPE_LABELS[t]}
              </option>
            ))}
          </SelectField>
          <div className="form-row">
            <MoneyField
              label="Minimum ticket"
              value={pMin}
              onChange={(e) => setPMin(e.target.value)}
            />
            <MoneyField
              label="Maximum ticket"
              value={pMax}
              onChange={(e) => setPMax(e.target.value)}
            />
          </div>
          <TextField
            label="Partner desk e-mail (optional)"
            type="email"
            value={pEmail}
            onChange={(e) => setPEmail(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setPartnerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === 'partner'}>
              Add partner
            </Button>
          </div>
        </form>
      </Modal>

      {/* Create Investment Listing Modal */}
      <Modal
        open={invModalOpen}
        onClose={() => setInvModalOpen(false)}
        title="Create Shari’ah Investment Listing"
      >
        <form onSubmit={createInvestmentListing} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Title"
            required
            value={invTitle}
            onChange={(e) => setInvTitle(e.target.value)}
          />
          <div className="form-row">
            <SelectField
              label="Type"
              value={invType}
              onChange={(e) =>
                setInvType(
                  e.target.value as 'equity' | 'sukuk' | 'fund' | 'partnership' | 'murabahah_pool',
                )
              }
            >
              <option value="sukuk">Sukuk</option>
              <option value="equity">Equity</option>
              <option value="fund">Ethical Fund</option>
              <option value="partnership">Partnership</option>
              <option value="murabahah_pool">Murabahah Pool</option>
            </SelectField>
            <TextField
              label="Issuer"
              required
              value={invIssuer}
              onChange={(e) => setInvIssuer(e.target.value)}
            />
          </div>
          <div className="form-row">
            <TextField
              label="Sector"
              required
              value={invSector}
              onChange={(e) => setInvSector(e.target.value)}
            />
            <TextField
              label="Expected return (bps, e.g. 1400 = 14%)"
              type="number"
              required
              value={invReturn}
              onChange={(e) => setInvReturn(e.target.value)}
            />
          </div>
          <div className="form-row">
            <MoneyField
              label="Minimum"
              required
              value={invMin}
              onChange={(e) => setInvMin(e.target.value)}
            />
            <MoneyField
              label="Target"
              required
              value={invTarget}
              onChange={(e) => setInvTarget(e.target.value)}
            />
          </div>
          <TextAreaField
            label="Description"
            required
            rows={2}
            value={invDesc}
            onChange={(e) => setInvDesc(e.target.value)}
          />
          <TextAreaField
            label="Mandatory risk disclosure"
            required
            rows={2}
            value={invDisclosure}
            onChange={(e) => setInvDisclosure(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setInvModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === 'inv'}>
              Create draft listing
            </Button>
          </div>
        </form>
      </Modal>

      {/* Regulatory Sign-Off Modal */}
      <Modal
        open={Boolean(signOffTarget)}
        onClose={() => setSignOffTarget(null)}
        title={`Regulatory Sign-Off · ${signOffTarget?.title ?? ''}`}
      >
        <form onSubmit={submitSignOff} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Securities / Shariah compliance sign-off reference"
            required
            value={signOffRef}
            onChange={(e) => setSignOffRef(e.target.value)}
            placeholder="e.g. SEC-NG-SUKUK-2026-09"
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setSignOffTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === signOffTarget?.id}>
              Confirm compliance sign-off
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
