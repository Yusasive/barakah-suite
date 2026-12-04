import { z } from 'zod';

/**
 * PRD Module 13: Islamic / Halal Finance (Zakah, Funds, Donors, Campaigns, Donations,
 * Beneficiaries, Disbursements, Waqf, Qard Hasan, and Purification).
 */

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
    category: z.enum([
      'faqir',
      'miskin',
      'amil',
      'muallaf',
      'riqab',
      'gharimin',
      'fisabilillah',
      'ibn_sabil',
      'general_welfare',
    ]),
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

/** Qard Hasan: strict schema explicitly disallowing interest, profit, or fee fields. */
export const createQardHasanLoanSchema = z
  .object({
    beneficiaryId: z.string().uuid(),
    fundId: z.string().uuid().optional(),
    principalKobo: kobo.refine((v) => BigInt(v) > 0n, 'Principal must be positive'),
    tenureMonths: z.coerce.number().int().min(1).max(120),
    disbursedDate: isoDate,
    firstDueDate: isoDate,
    purpose: z.string().trim().min(3).max(500),
  })
  .strict();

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
