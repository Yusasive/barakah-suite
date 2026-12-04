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
      errorMap: () => ({
        message: 'You must acknowledge the risk disclosure before investing.',
      }),
    }),
  })
  .strict();

export const reviewInvestmentApplicationSchema = z
  .object({
    status: z.enum(['under_review', 'more_info_needed', 'approved', 'rejected']),
    reviewerNote: z.string().trim().max(1000).optional(),
  })
  .strict();
