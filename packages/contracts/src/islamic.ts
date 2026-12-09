import { z } from 'zod';

const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const NISAB_STANDARDS = ['gold', 'silver'] as const;
export type NisabStandard = (typeof NISAB_STANDARDS)[number];

export const ISLAMIC_FUND_TYPES = [
  'zakah',
  'sadaqah',
  'waqf',
  'qard_hasan',
  'general_donation',
  'grant',
] as const;
export type IslamicFundType = (typeof ISLAMIC_FUND_TYPES)[number];

export const ISLAMIC_PAYMENT_METHODS = [
  'cash',
  'bank_transfer',
  'card',
  'pos',
  'mobile_money',
  'in_kind',
] as const;

export const WAQF_ASSET_TYPES = ['land', 'building', 'equipment', 'cash_waqf', 'other'] as const;
export type WaqfAssetType = (typeof WAQF_ASSET_TYPES)[number];

/** The eight recipients of Zakah (asnaf, Qur'an 9:60). */
export const ZAKAH_ASNAF = [
  'faqir',
  'miskin',
  'amil',
  'muallaf',
  'riqab',
  'gharimin',
  'fisabilillah',
  'ibn_sabil',
] as const;
export type ZakahAsnaf = (typeof ZAKAH_ASNAF)[number];

/** Beneficiary categories: the asnaf, plus general welfare for those helped from Sadaqah, Waqf and other funds. */
export const BENEFICIARY_CATEGORIES = [...ZAKAH_ASNAF, 'general_welfare'] as const;
export type BeneficiaryCategory = (typeof BENEFICIARY_CATEGORIES)[number];

export const BENEFICIARY_CATEGORY_LABEL: Record<BeneficiaryCategory, string> = {
  faqir: 'Al-Fuqara (the poor)',
  miskin: 'Al-Masakin (the needy)',
  amil: 'Al-Amilin (Zakah administrators)',
  muallaf: "Al-Mu'allafah (new Muslims, hearts to be reconciled)",
  riqab: 'Ar-Riqab (freeing captives)',
  gharimin: 'Al-Gharimin (people in debt)',
  fisabilillah: 'Fi Sabilillah (in the cause of Allah)',
  ibn_sabil: 'Ibn as-Sabil (stranded travellers)',
  general_welfare: 'General welfare (not a Zakah category)',
};

export const FUND_TYPE_LABEL: Record<IslamicFundType, string> = {
  zakah: 'Zakah',
  sadaqah: 'Sadaqah',
  waqf: 'Waqf',
  qard_hasan: 'Qard Hasan',
  general_donation: 'General donation',
  grant: 'Grant',
};

export const updateZakahSettingsSchema = z
  .object({
    nisabStandard: z.enum(NISAB_STANDARDS).optional(),
    calculationMethod: z.enum(['net_zakatable_assets', 'working_capital', 'manual']).optional(),
    hawlDayHijri: z.coerce.number().int().min(1).max(30).optional(),
    hawlMonthHijri: z.coerce.number().int().min(1).max(12).optional(),
    rateBps: z.coerce.number().int().min(1).max(1000).optional(),
    accrualEnabled: z.boolean().optional(),
    defaultBeneficiaryId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const createZakahAssessmentSchema = z
  .object({
    mode: z.enum(['ledger', 'manual']),
    assessmentDate: isoDate,
    nisabStandard: z.enum(NISAB_STANDARDS).default('gold'),
    cashAndBankKobo: kobo.optional(),
    receivablesKobo: kobo.optional(),
    inventoryKobo: kobo.optional(),
    shortTermInvestmentsKobo: kobo.optional(),
    deductibleLiabilitiesKobo: kobo.optional(),
    overrideReason: z.string().trim().max(300).optional(),
  })
  .strict();

export const recordZakahPaymentSchema = z
  .object({
    amountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Payment amount must be positive'),
    paidDate: isoDate,
    method: z.enum(ISLAMIC_PAYMENT_METHODS),
    recipientName: z.string().trim().min(2).max(200),
    beneficiaryId: z.string().uuid().optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const createIslamicFundSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(24)
      .regex(/^[A-Z0-9_-]+$/),
    name: z.string().trim().min(2).max(150),
    fundType: z.enum(ISLAMIC_FUND_TYPES),
    purpose: z.string().trim().min(3).max(500),
    restricted: z.boolean().default(true),
    openingBalanceKobo: kobo.default('0'),
    accountId: z.string().uuid().optional(),
  })
  .strict();

export const createIslamicDonorSchema = z
  .object({
    donorType: z.enum(['individual', 'organisation']),
    name: z.string().trim().min(2).max(180),
    email: z.string().trim().email().max(200).optional(),
    phone: z.string().trim().max(40).optional(),
    anonymous: z.boolean().default(false),
  })
  .strict();

export const createIslamicCampaignSchema = z
  .object({
    fundId: z.string().uuid(),
    name: z.string().trim().min(2).max(180),
    description: z.string().trim().max(1000).optional(),
    targetAmountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Target must be positive'),
    startDate: isoDate,
    endDate: isoDate.optional(),
    paymentUrl: z
      .string()
      .trim()
      .url('Enter a valid payment link URL')
      .max(500)
      .refine((v) => /^https?:\/\//i.test(v), 'Payment link must start with http:// or https://')
      .optional(),
  })
  .strict();

export const recordDonationSchema = z
  .object({
    donorId: z.string().uuid().optional(),
    fundId: z.string().uuid(),
    campaignId: z.string().uuid().optional(),
    amountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Donation amount must be positive'),
    donationDate: isoDate,
    method: z.enum(ISLAMIC_PAYMENT_METHODS),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const createBeneficiarySchema = z
  .object({
    name: z.string().trim().min(2).max(180),
    category: z.enum(BENEFICIARY_CATEGORIES),
    phone: z.string().trim().max(40).optional(),
    householdSize: z.coerce.number().int().min(1).max(50).optional(),
    address: z.string().trim().max(300).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const createDisbursementSchema = z
  .object({
    fundId: z.string().uuid(),
    beneficiaryId: z.string().uuid(),
    amountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Disbursement amount must be positive'),
    purpose: z.string().trim().min(3).max(500),
    disbursementDate: isoDate,
    method: z.enum(ISLAMIC_PAYMENT_METHODS),
    /** the programme (project) this disbursement serves */
    projectId: z.string().uuid().optional(),
  })
  .strict();

export const decideDisbursementSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const createWaqfAssetSchema = z
  .object({
    assetCode: z.string().trim().min(2).max(40),
    name: z.string().trim().min(2).max(180),
    assetType: z.enum(WAQF_ASSET_TYPES),
    capitalValueKobo: kobo.refine((v) => BigInt(v) > 0n, 'Capital value must be positive'),
    purpose: z.string().trim().min(3).max(500),
    acquiredDate: isoDate,
  })
  .strict();

export const recordWaqfTransactionSchema = z
  .object({
    txnType: z.enum(['income', 'expense', 'distribution']),
    amountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Amount must be positive'),
    txnDate: isoDate,
    description: z.string().trim().min(3).max(500),
    beneficiaryId: z.string().uuid().optional(),
  })
  .strict();

export const createQardHasanLoanSchema = z
  .object({
    employeeId: z.string().uuid().optional(),
    beneficiaryId: z.string().uuid().optional(),
    fundId: z.string().uuid().optional(),
    principalKobo: kobo.refine((v) => BigInt(v) > 0n, 'Principal must be positive'),
    /** Months to repay over. Optional when a monthly repayment is given: the tenure then follows from it. */
    tenureMonths: z.coerce.number().int().min(1).max(120).optional(),
    /** The repayment rate: what is repaid each month (for staff, deducted from each regular payroll run). */
    monthlyRepaymentKobo: kobo
      .refine((v) => BigInt(v) > 0n, 'Monthly repayment must be positive')
      .optional(),
    disbursedDate: isoDate,
    /** When repayment starts: the first instalment's due date, and for staff the first payroll month deducted. */
    firstDueDate: isoDate,
    purpose: z.string().trim().min(3).max(500),
    /** For a staff loan: deduct repayments from payroll automatically. Defaults to true. */
    deductViaPayroll: z.boolean().optional(),
    /** How a staff loan was paid out, for the ledger: cash, or the default bank account. Defaults to bank transfer. */
    disbursementMethod: z.enum(['cash', 'bank_transfer']).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.employeeId || v.beneficiaryId), {
    message: 'Select a staff member or beneficiary',
    path: ['employeeId'],
  })
  .refine((v) => v.tenureMonths !== undefined || v.monthlyRepaymentKobo !== undefined, {
    message: 'Give a monthly repayment or a tenure',
    path: ['monthlyRepaymentKobo'],
  })
  .refine(
    (v) =>
      v.monthlyRepaymentKobo === undefined ||
      BigInt(v.monthlyRepaymentKobo) <= BigInt(v.principalKobo),
    {
      message: 'Monthly repayment cannot be more than the amount lent',
      path: ['monthlyRepaymentKobo'],
    },
  )
  .refine(
    (v) =>
      v.monthlyRepaymentKobo === undefined ||
      (BigInt(v.principalKobo) + BigInt(v.monthlyRepaymentKobo) - 1n) /
        BigInt(v.monthlyRepaymentKobo) <=
        120n,
    {
      message: 'At this monthly repayment the loan would take more than 120 months',
      path: ['monthlyRepaymentKobo'],
    },
  )
  .refine((v) => v.firstDueDate >= v.disbursedDate, {
    message: 'Repayment cannot start before the loan is given',
    path: ['firstDueDate'],
  });

export const recordQardHasanRepaymentSchema = z
  .object({
    amountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Repayment amount must be positive'),
    paidDate: isoDate,
    method: z.enum(ISLAMIC_PAYMENT_METHODS),
    reference: z.string().trim().max(120).optional(),
  })
  .strict();

export const recordPurificationEntrySchema = z
  .object({
    direction: z.enum(['inflow', 'disbursement']),
    amountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Amount must be positive'),
    entryDate: isoDate,
    sourceOrRecipient: z.string().trim().min(2).max(200),
    notes: z.string().trim().min(3).max(500),
    method: z.enum(ISLAMIC_PAYMENT_METHODS).default('bank_transfer'),
  })
  .strict();

// ---------------------------------------------------------------- Zakah & Waqf workspace (foundation plan)

export const updateIslamicDonorSchema = z
  .object({
    donorType: z.enum(['individual', 'organisation']).optional(),
    name: z.string().trim().min(2).max(180).optional(),
    email: z.string().trim().email().max(200).nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    anonymous: z.boolean().optional(),
  })
  .strict();

export const updateBeneficiarySchema = z
  .object({
    name: z.string().trim().min(2).max(180).optional(),
    category: z.enum(BENEFICIARY_CATEGORIES).optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    householdSize: z.coerce.number().int().min(1).max(50).nullable().optional(),
    address: z.string().trim().max(300).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    status: z.enum(['active', 'inactive']).optional(),
  })
  .strict();

export const createFundAllocationSchema = z
  .object({
    fundId: z.string().uuid(),
    projectId: z.string().uuid(),
    amountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Allocation amount must be positive'),
    allocationDate: isoDate,
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const foundationPeriodSchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .strict();

// ---------------------------------------------------------------- Foundation accreditation & featuring

export const FOUNDATION_FOCUS = ['zakah', 'waqf', 'zakah_waqf'] as const;

/** A Zakah & Waqf organisation asking to be listed among the accredited foundations businesses remit to. */
export const foundationAccreditationSchema = z
  .object({
    name: z.string().trim().min(3).max(180),
    registrationNo: z.string().trim().min(3).max(60),
    email: z.string().trim().email().max(180),
    phone: z.string().trim().max(40).optional(),
    focus: z.enum(FOUNDATION_FOCUS),
    description: z.string().trim().min(20).max(1000),
    location: z.string().trim().max(160).optional(),
    website: z.string().trim().url().max(200).optional(),
    bankName: z.string().trim().min(2).max(120),
    bankAccountNo: z
      .string()
      .trim()
      .regex(/^\d{10}$/, 'Account number is 10 digits'),
    bankAccountName: z.string().trim().min(2).max(180),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const foundationFeatureRequestSchema = z
  .object({ note: z.string().trim().max(500).optional() })
  .strict();

export const foundationRequestDecisionSchema = z
  .object({
    decision: z.enum(['approved', 'declined']),
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((v) => v.decision === 'approved' || Boolean(v.note), {
    message: 'Say why the request is declined',
    path: ['note'],
  });
