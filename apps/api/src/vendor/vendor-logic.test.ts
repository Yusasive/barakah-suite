import { describe, expect, it } from 'vitest';
import {
  calculateVendorSubscriptionPrice,
  computeEarnedBadges,
  computeReviewAverage,
  DEFAULT_VENDOR_RANKING_WEIGHTS,
  evaluateVendorSubscriptionStatus,
  scoreVendorForRanking,
} from './vendor-logic.js';

describe('vendor-logic (M5-S4 & M5-S5 pure business rules)', () => {
  it('applies configurable 20% ERP loyalty discount only for active ERP subscribers', () => {
    const withErp = calculateVendorSubscriptionPrice({
      basePriceKobo: 700_000n, // NGN 7,000 Standard tier
      hasActiveErpSubscription: true,
      erpDiscountBps: 2000,
    });
    expect(withErp.erpDiscountApplied).toBe(true);
    expect(withErp.discountBps).toBe(2000);
    expect(withErp.netPriceKobo).toBe(560_000n); // NGN 5,600

    const withoutErp = calculateVendorSubscriptionPrice({
      basePriceKobo: 700_000n,
      hasActiveErpSubscription: false,
      erpDiscountBps: 2000,
    });
    expect(withoutErp.erpDiscountApplied).toBe(false);
    expect(withoutErp.discountBps).toBe(0);
    expect(withoutErp.netPriceKobo).toBe(700_000n);
  });

  it('evaluates active, 7-day grace, expired, and suspended subscription windows', () => {
    const periodEndIso = '2026-12-15T00:00:00.000Z';
    const graceEndsAtIso = '2026-12-22T00:00:00.000Z';

    expect(
      evaluateVendorSubscriptionStatus({
        periodEndIso,
        graceEndsAtIso,
        asOfIso: '2026-12-10T00:00:00.000Z',
      }),
    ).toBe('active');

    expect(
      evaluateVendorSubscriptionStatus({
        periodEndIso,
        graceEndsAtIso,
        asOfIso: '2026-12-18T00:00:00.000Z',
      }),
    ).toBe('grace');

    expect(
      evaluateVendorSubscriptionStatus({
        periodEndIso,
        graceEndsAtIso,
        asOfIso: '2026-12-25T00:00:00.000Z',
      }),
    ).toBe('expired');

    expect(
      evaluateVendorSubscriptionStatus({
        periodEndIso,
        graceEndsAtIso,
        asOfIso: '2026-12-10T00:00:00.000Z',
        suspended: true,
      }),
    ).toBe('suspended');
  });

  it('computes exact 5-criterion review arithmetic averages', () => {
    const avg = computeReviewAverage({
      productQuality: 5,
      deliveryTimeliness: 4,
      pricingFairness: 5,
      communication: 4,
      orderAccuracy: 5,
    });
    expect(avg).toBe(4.6);
  });

  it('grants earned credibility badges independently from admin Featured Vendor flag', () => {
    expect(
      computeEarnedBadges({
        kycApproved: true,
        ratingAvg: 4.5,
        reviewCount: 4,
        responseRatePct: 90,
        verifiedStockCount: 3,
      }),
    ).toEqual(['verified_kyc', 'top_rated', 'fast_responder', 'verified_stock']);

    expect(
      computeEarnedBadges({
        kycApproved: false,
        ratingAvg: 4.5,
        reviewCount: 2,
        responseRatePct: 50,
        verifiedStockCount: 0,
      }),
    ).toEqual([]);
  });

  it('scores vendors deterministically using 40/25/15/10/10 default ranking weights', () => {
    expect(
      DEFAULT_VENDOR_RANKING_WEIGHTS.relevanceWeight +
        DEFAULT_VENDOR_RANKING_WEIGHTS.ratingWeight +
        DEFAULT_VENDOR_RANKING_WEIGHTS.responseWeight +
        DEFAULT_VENDOR_RANKING_WEIGHTS.reliabilityWeight +
        DEFAULT_VENDOR_RANKING_WEIGHTS.tierWeight,
    ).toBe(100);

    const premiumPerfect = scoreVendorForRanking({
      relevanceScore: 1,
      ratingAvg: 5,
      responseRatePct: 100,
      reliabilityScore: 1,
      tier: 'premium',
    });
    expect(premiumPerfect).toBe(100);

    const basicModerate = scoreVendorForRanking({
      relevanceScore: 0.5,
      ratingAvg: 4,
      responseRatePct: 80,
      reliabilityScore: 0.5,
      tier: 'basic',
    });
    // 20 + 20 + 12 + 5 + 2.5 = 59.5
    expect(basicModerate).toBe(59.5);
  });
});
