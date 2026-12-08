import { z } from 'zod';

const kobo = z.string().regex(/^\d{1,15}$/, 'Amount in kobo, digits only');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const INVESTMENT_TYPES = [
  'equity',
  'sukuk',
  'fund',
  'partnership',
  'murabahah_pool',
] as const;
export type InvestmentType = (typeof INVESTMENT_TYPES)[number];

export const INVESTMENT_RISK_LEVELS = ['low', 'moderate', 'high'] as const;
export type InvestmentRiskLevel = (typeof INVESTMENT_RISK_LEVELS)[number];

export const INVESTMENT_LISTING_STATUSES = [
  'draft',
  'open',
  'closed',
  'fully_subscribed',
  'cancelled',
] as const;

export const createInvestmentListingSchema = z
  .object({
    title: z.string().trim().min(3).max(180),
    description: z.string().trim().min(10).max(3000),
    listingType: z.enum(INVESTMENT_TYPES),
    issuer: z.string().trim().min(2).max(180),
    sector: z.string().trim().min(2).max(120),
    geography: z.string().trim().min(2).max(120).default('Nigeria'),
    minimumAmountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Minimum amount must be positive'),
    targetAmountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Target amount must be positive'),
    allowOversubscription: z.boolean().default(false),
    expectedReturnBps: z.coerce.number().int().min(0).max(10000),
    riskLevel: z.enum(INVESTMENT_RISK_LEVELS),
    riskDisclosure: z.string().trim().min(10).max(3000),
    startDate: isoDate,
    endDate: isoDate,
    minAmanahScore: z.coerce.number().int().min(0).max(100).default(0),
    requireKyc: z.boolean().default(true),
    prospectusUrl: z.string().trim().max(500).optional(),
    termSheetUrl: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((v) => BigInt(v.targetAmountKobo) >= BigInt(v.minimumAmountKobo), {
    message: 'Target amount must be at least minimum subscription amount',
    path: ['targetAmountKobo'],
  });

export const signOffInvestmentListingSchema = z
  .object({
    regulatorySignoffRef: z.string().trim().min(3).max(150),
  })
  .strict();

export const createInvestmentApplicationSchema = z
  .object({
    listingId: z.string().uuid(),
    amountKobo: kobo.refine((v) => BigInt(v) > 0n, 'Investment amount must be positive'),
    riskDisclosureAcknowledged: z.literal(true, {
      error: 'You must acknowledge the risk disclosure before investing.',
    }),
  })
  .strict();

export const reviewInvestmentApplicationSchema = z
  .object({
    status: z.enum(['under_review', 'more_info_needed', 'approved', 'rejected']),
    reviewerNote: z.string().trim().max(1000).optional(),
  })
  .strict();

// ------------------------------------------------------------------------ ethical investment providers

export const INVESTMENT_PROVIDER_KINDS = [
  'fund_manager',
  'bank',
  'sukuk_issuer',
  'takaful',
  'other',
] as const;
export const PROVIDER_INTEGRATION = ['directory', 'referral', 'connected'] as const;
export const REFERRAL_STATUSES = ['sent', 'passed_on', 'in_touch', 'invested', 'closed'] as const;

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const investmentProviderSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    kind: z.enum(INVESTMENT_PROVIDER_KINDS),
    regulator: optText(120),
    licenceNo: optText(80),
    shariahBoard: optText(300),
    description: optText(2000),
    website: z.string().trim().url().max(300).optional().nullable(),
    contactEmail: z.string().trim().email().max(200).optional().nullable(),
    products: z
      .array(
        z
          .object({
            name: z.string().trim().min(2).max(160),
            type: z.string().trim().max(60).optional(),
            minimumKobo: kobo.optional().nullable(),
            note: z.string().trim().max(500).optional().nullable(),
          })
          .strict(),
      )
      .max(30)
      .optional(),
    integrationStatus: z.enum(PROVIDER_INTEGRATION).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
  })
  .strict();

export const updateInvestmentProviderSchema = investmentProviderSchema.partial();

export const createInvestmentReferralSchema = z
  .object({
    providerId: z.string().uuid(),
    product: optText(160),
    amountKobo: kobo.optional().nullable(),
    contactName: z.string().trim().min(2).max(120),
    contactPhone: optText(40),
    contactEmail: z.string().trim().email().max(200).optional().nullable(),
    message: optText(1000),
  })
  .strict();

export const updateInvestmentReferralSchema = z
  .object({ status: z.enum(REFERRAL_STATUSES), staffNote: optText(1000) })
  .strict();
