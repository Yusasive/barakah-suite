import type { VendorSubscriptionStatus, VendorTier } from '@barakah/contracts';

export interface VendorRankingWeights {
  relevanceWeight: number;
  ratingWeight: number;
  responseWeight: number;
  reliabilityWeight: number;
  tierWeight: number;
}

export const DEFAULT_VENDOR_RANKING_WEIGHTS: VendorRankingWeights = {
  relevanceWeight: 40,
  ratingWeight: 25,
  responseWeight: 15,
  reliabilityWeight: 10,
  tierWeight: 10,
};

export interface VendorSubscriptionPricing {
  basePriceKobo: bigint;
  discountBps: number;
  netPriceKobo: bigint;
  erpDiscountApplied: boolean;
}

/**
 * Calculates independent Vendor Network subscription pricing in integer kobo,
 * applying the configurable ERP loyalty discount (default 20% = 2000 bps) when the
 * organisation holds an active or trialing ERP subscription.
 */
export function calculateVendorSubscriptionPrice(params: {
  basePriceKobo: bigint;
  hasActiveErpSubscription: boolean;
  erpDiscountBps?: number;
}): VendorSubscriptionPricing {
  const { basePriceKobo, hasActiveErpSubscription, erpDiscountBps = 2000 } = params;
  const effectiveBps = hasActiveErpSubscription ? Math.min(5000, Math.max(0, erpDiscountBps)) : 0;
  const discountKobo = (basePriceKobo * BigInt(effectiveBps) + 5000n) / 10_000n;
  const netPriceKobo = basePriceKobo > discountKobo ? basePriceKobo - discountKobo : 0n;
  return {
    basePriceKobo,
    discountBps: effectiveBps,
    netPriceKobo,
    erpDiscountApplied: effectiveBps > 0,
  };
}

/**
 * Evaluates subscription lifecycle across active period and 7-day grace window.
 */
export function evaluateVendorSubscriptionStatus(params: {
  periodEndIso: string;
  graceEndsAtIso: string | null;
  asOfIso: string;
  suspended?: boolean;
}): VendorSubscriptionStatus {
  if (params.suspended) return 'suspended';
  if (params.asOfIso <= params.periodEndIso) return 'active';
  if (params.graceEndsAtIso && params.asOfIso <= params.graceEndsAtIso) return 'grace';
  return 'expired';
}

/** Computes exact 2-decimal arithmetic average across the 5 mandatory review criteria. */
export function computeReviewAverage(scores: {
  productQuality: number;
  deliveryTimeliness: number;
  pricingFairness: number;
  communication: number;
  orderAccuracy: number;
}): number {
  const total =
    scores.productQuality +
    scores.deliveryTimeliness +
    scores.pricingFairness +
    scores.communication +
    scores.orderAccuracy;
  return Math.round((total / 5) * 100) / 100;
}

/**
 * Computes earned credibility badges (distinct from paid/labelled Featured Vendor status).
 */
export function computeEarnedBadges(metrics: {
  kycApproved: boolean;
  ratingAvg: number;
  reviewCount: number;
  responseRatePct: number;
  verifiedStockCount: number;
}): string[] {
  const badges: string[] = [];
  if (metrics.kycApproved) badges.push('verified_kyc');
  if (metrics.reviewCount >= 3 && metrics.ratingAvg >= 4.2) badges.push('top_rated');
  if (metrics.responseRatePct >= 80) badges.push('fast_responder');
  if (metrics.verifiedStockCount >= 1) badges.push('verified_stock');
  return badges;
}

/**
 * Scores a vendor using the configurable 40/25/15/10/10 weighting model.
 */
export function scoreVendorForRanking(
  metrics: {
    relevanceScore: number; // 0..1
    ratingAvg: number; // 0..5
    responseRatePct: number; // 0..100
    reliabilityScore: number; // 0..1 (review volume + zero complaints)
    tier: VendorTier;
  },
  weights: VendorRankingWeights = DEFAULT_VENDOR_RANKING_WEIGHTS,
): number {
  const tierFactor = metrics.tier === 'premium' ? 1 : metrics.tier === 'standard' ? 0.6 : 0.25;
  const ratingNorm = Math.min(1, Math.max(0, metrics.ratingAvg / 5));
  const responseNorm = Math.min(1, Math.max(0, metrics.responseRatePct / 100));
  const relevanceNorm = Math.min(1, Math.max(0, metrics.relevanceScore));
  const reliabilityNorm = Math.min(1, Math.max(0, metrics.reliabilityScore));

  const score =
    relevanceNorm * weights.relevanceWeight +
    ratingNorm * weights.ratingWeight +
    responseNorm * weights.responseWeight +
    reliabilityNorm * weights.reliabilityWeight +
    tierFactor * weights.tierWeight;

  return Math.round(score * 100) / 100;
}
