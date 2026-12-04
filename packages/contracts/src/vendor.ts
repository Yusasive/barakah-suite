import { z } from 'zod';

/**
 * M5-S4 & M5-S5: Barakah Vendor Network subscriptions, ERP inventory sync,
 * formal quotation workflows, transaction-verified reviews, complaints & ranking config.
 */

export const VENDOR_TIERS = ['basic', 'standard', 'premium'] as const;
export type VendorTier = (typeof VENDOR_TIERS)[number];

export const VENDOR_SUBSCRIPTION_STATUSES = [
  'inactive',
  'active',
  'grace',
  'expired',
  'suspended',
] as const;
export type VendorSubscriptionStatus = (typeof VENDOR_SUBSCRIPTION_STATUSES)[number];

export const VENDOR_ENQUIRY_STATUSES = [
  'new',
  'viewed',
  'responded',
  'accepted',
  'declined',
  'closed',
] as const;
export type VendorEnquiryStatus = (typeof VENDOR_ENQUIRY_STATUSES)[number];

export const VENDOR_SORT_OPTIONS = [
  'recommended',
  'rating_desc',
  'newest',
  'name_asc',
  'price_asc',
  'price_desc',
] as const;
export type VendorSortOption = (typeof VENDOR_SORT_OPTIONS)[number];

export const VENDOR_BADGE_LABELS: Record<string, string> = {
  verified_kyc: 'Verified KYC',
  top_rated: 'Top Rated',
  fast_responder: 'Fast Responder',
  verified_stock: 'ERP Verified Stock',
};

export const VENDOR_REVIEW_SOURCES = ['bill', 'receipt', 'quotation'] as const;
export type VendorReviewSource = (typeof VENDOR_REVIEW_SOURCES)[number];

export const VENDOR_COMPLAINT_CATEGORIES = [
  'non_delivery',
  'quality_mismatch',
  'pricing_dispute',
  'unresponsive',
  'misrepresentation',
  'other',
] as const;
export type VendorComplaintCategory = (typeof VENDOR_COMPLAINT_CATEGORIES)[number];

export const VENDOR_COMPLAINT_STATUSES = [
  'open',
  'investigating',
  'resolved',
  'dismissed',
] as const;
export type VendorComplaintStatus = (typeof VENDOR_COMPLAINT_STATUSES)[number];

export const activateVendorSubscriptionSchema = z
  .object({
    tier: z.enum(VENDOR_TIERS),
    autoRenew: z.boolean().default(true),
    paymentRef: z.string().trim().min(2).max(120).optional(),
  })
  .strict();

export const toggleVendorInventorySyncSchema = z
  .object({
    itemId: z.string().uuid(),
    publishToVendorNetwork: z.boolean(),
  })
  .strict();

export const updateVendorEnquirySchema = z
  .object({
    status: z.enum(['viewed', 'responded', 'accepted', 'declined', 'closed']),
    quotedAmountKobo: z
      .string()
      .regex(/^\d{1,15}$/, 'Amount in kobo, digits only')
      .optional(),
    reply: z.string().trim().max(1500).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.status === 'responded' && !v.reply && !v.quotedAmountKobo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide a quotation amount or vendor response.',
        path: ['reply'],
      });
    }
  });

const star = z.coerce.number().int().min(1).max(5);

export const createVendorReviewSchema = z
  .object({
    sourceType: z.enum(VENDOR_REVIEW_SOURCES),
    sourceId: z.string().uuid(),
    productQuality: star,
    deliveryTimeliness: star,
    pricingFairness: star,
    communication: star,
    orderAccuracy: star,
    comment: z.string().trim().min(5).max(1500),
  })
  .strict();

export const createVendorComplaintSchema = z
  .object({
    category: z.enum(VENDOR_COMPLAINT_CATEGORIES),
    description: z.string().trim().min(10).max(2000),
    evidenceReference: z.string().trim().max(200).optional(),
  })
  .strict();

export const moderateVendorReviewSchema = z
  .object({
    status: z.enum(['published', 'hidden']),
    reason: z.string().trim().min(5).max(500),
  })
  .strict();

export const resolveVendorComplaintSchema = z
  .object({
    status: z.enum(['investigating', 'resolved', 'dismissed']),
    resolutionNote: z.string().trim().min(5).max(1500),
    actionTaken: z.enum(['none', 'warning', 'suspend_vendor', 'unpublish_product']).default('none'),
  })
  .strict();

export const updateVendorRankingConfigSchema = z
  .object({
    relevanceWeight: z.coerce.number().int().min(0).max(100),
    ratingWeight: z.coerce.number().int().min(0).max(100),
    responseWeight: z.coerce.number().int().min(0).max(100),
    reliabilityWeight: z.coerce.number().int().min(0).max(100),
    tierWeight: z.coerce.number().int().min(0).max(100),
    erpLoyaltyDiscountBps: z.coerce.number().int().min(0).max(5000).optional(),
    gracePeriodDays: z.coerce.number().int().min(0).max(30).optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.relevanceWeight + v.ratingWeight + v.responseWeight + v.reliabilityWeight + v.tierWeight ===
      100,
    {
      message: 'Ranking weights must sum to exactly 100.',
      path: ['relevanceWeight'],
    },
  );

export type ActivateVendorSubscriptionInput = z.infer<typeof activateVendorSubscriptionSchema>;
export type ToggleVendorInventorySyncInput = z.infer<typeof toggleVendorInventorySyncSchema>;
export type UpdateVendorEnquiryInput = z.infer<typeof updateVendorEnquirySchema>;
export type CreateVendorReviewInput = z.infer<typeof createVendorReviewSchema>;
export type CreateVendorComplaintInput = z.infer<typeof createVendorComplaintSchema>;
export type ModerateVendorReviewInput = z.infer<typeof moderateVendorReviewSchema>;
export type ResolveVendorComplaintInput = z.infer<typeof resolveVendorComplaintSchema>;
export type UpdateVendorRankingConfigInput = z.infer<typeof updateVendorRankingConfigSchema>;
