// Types, labels and helpers of the staff Funding page (ADM-05: moved out of the 2,400-line page).

export type InstitutionType =
  | 'non_interest_bank'
  | 'microfinance'
  | 'dfi'
  | 'cooperative'
  | 'fintech';
export type FacilityStructure =
  | 'murabahah'
  | 'micro_murabahah'
  | 'ijarah'
  | 'istisna'
  | 'qard_hasan'
  | 'salam'
  | 'musharakah'
  | 'mudarabah';
export type FundingNeed =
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
export type FundingApplicationStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'more_info_needed'
  | 'approved'
  | 'rejected'
  | 'withdrawn'
  | 'disbursed';
export type RejectionCategory =
  | 'partner_policy'
  | 'sector_exposure'
  | 'documentation_gap'
  | 'affordability'
  | 'collateral_or_guarantee'
  | 'other';
export type FacilityStatus = 'active' | 'repaid' | 'defaulted' | 'written_off' | 'restructured';
export type RepaymentStatus = 'scheduled' | 'partial' | 'paid' | 'overdue' | 'waived';
export type DisputeCategory =
  | 'payment_not_reflected'
  | 'incorrect_overdue_days'
  | 'wrong_amount'
  | 'default_dispute'
  | 'recovery_period'
  | 'other';
export type DisputeStatus = 'open' | 'under_review' | 'upheld' | 'rejected';
export type AfcrAdjustmentType =
  | 'waive_recovery'
  | 'set_compliance_flag'
  | 'clear_compliance_flag'
  | 'override_deduction'
  | 'clear_default';

export const INSTITUTION_TYPES: InstitutionType[] = [
  'non_interest_bank',
  'microfinance',
  'dfi',
  'cooperative',
  'fintech',
];
export const INSTITUTION_TYPE_LABELS: Record<InstitutionType, string> = {
  non_interest_bank: 'Non-Interest Bank',
  microfinance: 'Islamic Microfinance',
  dfi: 'Development Finance Institution',
  cooperative: 'Cooperative / Takaful',
  fintech: 'Ethical Fintech Partner',
};
export const FACILITY_STRUCTURES: FacilityStructure[] = [
  'murabahah',
  'micro_murabahah',
  'ijarah',
  'istisna',
  'qard_hasan',
  'salam',
  'musharakah',
  'mudarabah',
];
export const FACILITY_STRUCTURE_LABELS: Record<FacilityStructure, string> = {
  murabahah: 'Murabahah (Cost-Plus)',
  micro_murabahah: 'Micro-Murabahah',
  ijarah: 'Ijarah (Asset Lease)',
  istisna: 'Istisna (Manufacturing / Project)',
  qard_hasan: 'Qard Hasan (Benevolent Loan)',
  salam: 'Salam (Forward Supply)',
  musharakah: 'Musharakah (Joint Partnership)',
  mudarabah: 'Mudarabah (Profit-Sharing)',
};
export const FUNDING_NEED_LABELS: Record<FundingNeed, string> = {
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
export const REJECTION_CATEGORIES: RejectionCategory[] = [
  'partner_policy',
  'sector_exposure',
  'documentation_gap',
  'affordability',
  'collateral_or_guarantee',
  'other',
];
export const REJECTION_CATEGORY_LABELS: Record<RejectionCategory, string> = {
  partner_policy: 'Partner Institution Policy',
  sector_exposure: 'Sector Exposure Limit',
  documentation_gap: 'Documentation Gap',
  affordability: 'Cash-Flow / Affordability',
  collateral_or_guarantee: 'Collateral or Guarantee Requirement',
  other: 'Other Non-Punitive Commercial Reason',
};
export const DISPUTE_CATEGORY_LABELS: Record<DisputeCategory, string> = {
  payment_not_reflected: 'Verified Payment Not Reflected',
  incorrect_overdue_days: 'Incorrect Overdue Days Count',
  wrong_amount: 'Incorrect Instalment or Balance Amount',
  default_dispute: 'Contested Default Marker',
  recovery_period: 'Recovery Period Calculation Dispute',
  other: 'Other Compliance Record Dispute',
};
export const AFCR_ADJUSTMENT_TYPES: AfcrAdjustmentType[] = [
  'waive_recovery',
  'set_compliance_flag',
  'clear_compliance_flag',
  'override_deduction',
  'clear_default',
];
export const AFCR_ADJUSTMENT_TYPE_LABELS: Record<AfcrAdjustmentType, string> = {
  waive_recovery: 'Waive or Shorten Recovery Period',
  set_compliance_flag: 'Set Material Fraud / Compliance Flag',
  clear_compliance_flag: 'Clear Fraud / Compliance Flag',
  override_deduction: 'Override Compliance Deduction',
  clear_default: 'Clear Confirmed Default Marker',
};

export interface AdminPartner {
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

export interface AdminApplication {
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

export interface AdminRepayment {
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

export interface AdminFacility {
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

export interface AdminDispute {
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

export interface AdminAdjustment {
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

export interface CompanyOption {
  id: string;
  name: string;
}

export interface AdminInvestmentListing {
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

export interface AdminInvestmentApp {
  id: string;
  company_name: string;
  listing_title: string;
  amount_kobo: string;
  status: string;
  reviewer_note: string | null;
}

export type TabKey =
  | 'review_queue'
  | 'applications'
  | 'facilities'
  | 'disputes'
  | 'adjustments'
  | 'partners'
  | 'investments'
  | 'providers'
  | 'foundations'
  | 'takaful';

export interface ZakahFoundationRow {
  id: string;
  name: string;
  registration_no: string | null;
  email: string | null;
  bank_name: string;
  bank_account_no: string;
  bank_account_name: string;
  status: 'active' | 'inactive';
  phone?: string | null;
  focus?: 'zakah' | 'waqf' | 'zakah_waqf';
  description?: string | null;
  location?: string | null;
  website?: string | null;
  is_featured?: boolean;
  featured_at?: string | null;
  approved_at?: string | null;
  tenant_id?: string | null;
  organisation_name?: string | null;
}

/** An organisation's request to be accredited (listed) or featured. */
export interface FoundationRequestRow {
  id: string;
  tenant_id: string;
  organisation_name: string;
  kind: 'accreditation' | 'feature';
  status: 'pending' | 'approved' | 'declined' | 'withdrawn';
  details: {
    name?: string;
    registrationNo?: string;
    email?: string;
    phone?: string;
    focus?: 'zakah' | 'waqf' | 'zakah_waqf';
    description?: string;
    location?: string;
    website?: string;
    bankName?: string;
    bankAccountNo?: string;
    bankAccountName?: string;
  };
  note: string | null;
  decision_note: string | null;
  created_at: string;
  reviewed_at: string | null;
  foundation_id: string | null;
  foundation_status: string | null;
  is_featured: boolean | null;
}

export const FOUNDATION_FOCUS_LABEL: Record<string, string> = {
  zakah: 'Zakah',
  waqf: 'Waqf',
  zakah_waqf: 'Zakah & Waqf',
};

export interface TakafulProviderRow {
  id: string;
  name: string;
  license_no: string | null;
  contact_email: string | null;
  website: string | null;
  status: 'active' | 'inactive';
}

export interface TakafulPolicyAdminRow {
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

export const APP_TONE: Record<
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

export const today = () => new Date().toISOString().slice(0, 10);
