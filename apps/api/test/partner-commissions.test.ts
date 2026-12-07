import { describe, expect, it } from 'vitest';
import {
  calculatePartnerCommissions,
  computePartnerTier,
} from '../src/partners/partner-commission.service.js';

const DEFAULT_RATE = {
  l1Year1Bps: 1000,
  l1LaterBps: 500,
  l2Year1Bps: 300,
  l2LaterBps: 150,
  l2Base: 'l1_commission' as const,
};

describe('Partner commission calculations (Revamped Programme v1)', () => {
  it('computes Year 1 L1 (10%) and L2 (3% of L1) on NGN 100,000 payment', () => {
    const res = calculatePartnerCommissions({
      grossAmountKobo: 10_000_000n,
      isFirstYear: true,
      rate: DEFAULT_RATE,
      hasRecruiter: true,
    });
    expect(res.l1Bps).toBe(1000);
    expect(res.l1AmountKobo).toBe(1_000_000n); // NGN 10,000
    expect(res.l2Bps).toBe(300);
    expect(res.l2AmountKobo).toBe(30_000n); // NGN 300
    expect(res.l1AmountKobo + res.l2AmountKobo).toBe(1_030_000n); // NGN 10,300
  });

  it('computes Later-year L1 (5%) and L2 (1.5% of L1) on NGN 100,000 payment', () => {
    const res = calculatePartnerCommissions({
      grossAmountKobo: 10_000_000n,
      isFirstYear: false,
      rate: DEFAULT_RATE,
      hasRecruiter: true,
    });
    expect(res.l1Bps).toBe(500);
    expect(res.l1AmountKobo).toBe(500_000n); // NGN 5,000
    expect(res.l2Bps).toBe(150);
    expect(res.l2AmountKobo).toBe(7_500n); // NGN 75
    expect(res.l1AmountKobo + res.l2AmountKobo).toBe(507_500n); // NGN 5,075
  });

  it('supports subscription_revenue L2 base when approved in rate schedule', () => {
    const res = calculatePartnerCommissions({
      grossAmountKobo: 10_000_000n,
      isFirstYear: true,
      rate: { ...DEFAULT_RATE, l2Base: 'subscription_revenue' },
      hasRecruiter: true,
    });
    expect(res.l2AmountKobo).toBe(300_000n); // NGN 3,000
  });

  it('produces zero L2 when partner has no recruiter', () => {
    const res = calculatePartnerCommissions({
      grossAmountKobo: 10_000_000n,
      isFirstYear: true,
      rate: DEFAULT_RATE,
      hasRecruiter: false,
    });
    expect(res.l1AmountKobo).toBe(1_000_000n);
    expect(res.l2AmountKobo).toBe(0n);
  });

  it('maps active paying customer counts to exact tier boundaries', () => {
    expect(computePartnerTier(0)).toBe('registered');
    expect(computePartnerTier(1)).toBe('bronze');
    expect(computePartnerTier(10)).toBe('bronze');
    expect(computePartnerTier(11)).toBe('silver');
    expect(computePartnerTier(25)).toBe('silver');
    expect(computePartnerTier(26)).toBe('gold');
    expect(computePartnerTier(50)).toBe('gold');
    expect(computePartnerTier(51)).toBe('platinum');
    expect(computePartnerTier(100)).toBe('platinum');
    expect(computePartnerTier(101)).toBe('elite');
  });
});
