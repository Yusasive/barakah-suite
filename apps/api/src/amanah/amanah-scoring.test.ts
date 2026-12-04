import { describe, expect, it } from 'vitest';
import { KYC_CRITERIA } from '@barakah/contracts';
import {
  calculateAmanahIndex,
  classifyCompliance,
  classifyReadinessBand,
  evaluateOverdueBand,
  type AmanahScoreInput,
} from './amanah-scoring.js';

const ALL_APPROVED_KYC = KYC_CRITERIA.map((c) => ({
  criterion: c.key,
  status: 'approved' as const,
}));

const baseHealthyInput = (overrides: Partial<AmanahScoreInput> = {}): AmanahScoreInput => ({
  asOfDate: '2026-12-01',
  activeHistoryDays: 120,
  previousQualifyingStreakDays: 29,
  incomeQualifyingWeeks: 12,
  expenditureQualifyingWeeks: 12,
  documentedInactiveWeeks: 0,
  recordQualityRatio: 1,
  vaInflowKobo: 1_000_000n,
  totalInflowKobo: 1_000_000n,
  vaOutflowKobo: 800_000n,
  totalOutflowKobo: 800_000n,
  reconciledCount: 20,
  eligibleTransactionCount: 20,
  kyc: ALL_APPROVED_KYC,
  ...overrides,
});

describe('Barakah Amanah Index (BAI) scoring engine', () => {
  it('awards 100 / 100 Advanced and unlocks eligibility after 30 consecutive qualifying days + 90d history', () => {
    const res = calculateAmanahIndex(baseHealthyInput());
    expect(res.recordsScore).toBe(40);
    expect(res.vaScore).toBe(30);
    expect(res.kycScore).toBe(30);
    expect(res.baseScore).toBe(100);
    expect(res.effectiveScore).toBe(100);
    expect(res.readinessBand).toBe('advanced');
    expect(res.qualifyingStreakDays).toBe(30);
    expect(res.eligibleToApply).toBe(true);
    expect(res.applicationLocked).toBe(false);
  });

  it('matches Section 5 example: 8 of 12 qualifying weeks earns exactly 10 points', () => {
    const res = calculateAmanahIndex(
      baseHealthyInput({ incomeQualifyingWeeks: 8, expenditureQualifyingWeeks: 8 }),
    );
    expect(res.incomeScore).toBe(10);
    expect(res.expenditureScore).toBe(10);
  });

  it('handles zero-denominator safely when all 12 weeks are inactive or zero payments exist', () => {
    const res = calculateAmanahIndex(
      baseHealthyInput({
        documentedInactiveWeeks: 12,
        totalInflowKobo: 0n,
        vaInflowKobo: 0n,
        totalOutflowKobo: 0n,
        vaOutflowKobo: 0n,
        eligibleTransactionCount: 0,
        reconciledCount: 0,
      }),
    );
    expect(res.incomeScore).toBe(0);
    expect(res.expenditureScore).toBe(0);
    expect(res.vaScore).toBe(0);
    expect(Number.isNaN(res.effectiveScore)).toBe(false);
  });

  it('caps effective score at 74 and locks applications when mandatory KYC is incomplete (Section 7 & 12)', () => {
    const partialKyc = ALL_APPROVED_KYC.filter((k) => k.criterion !== 'bank_bvn'); // 25 / 30
    const res = calculateAmanahIndex(baseHealthyInput({ kyc: partialKyc }));
    expect(res.kycScore).toBe(25);
    expect(res.baseScore).toBe(95);
    expect(res.effectiveScore).toBe(74);
    expect(res.readinessBand).toBe('progressing');
    expect(res.mandatoryKycComplete).toBe(false);
    expect(res.applicationLocked).toBe(true);
    expect(res.qualifyingStreakDays).toBe(0);
  });

  it('produces maximum base score of 70 with no KYC (Section 7)', () => {
    const res = calculateAmanahIndex(baseHealthyInput({ kyc: [] }));
    expect(res.kycScore).toBe(0);
    expect(res.baseScore).toBe(70);
    expect(res.effectiveScore).toBe(70);
  });

  it('treats expired KYC as incomplete and caps effective score at 74', () => {
    const expiredKyc = ALL_APPROVED_KYC.map((k) =>
      k.criterion === 'tax_id' ? { ...k, expiresAt: '2026-11-30' } : k,
    );
    const res = calculateAmanahIndex(baseHealthyInput({ kyc: expiredKyc }));
    expect(res.kycScore).toBe(25);
    expect(res.effectiveScore).toBe(74);
    expect(res.mandatoryKycComplete).toBe(false);
  });

  it('applies AFCR overdue deduction bands without stacking and locks applications even if effective >= 75 (Section 11 & 12)', () => {
    expect(evaluateOverdueBand(0, false)).toEqual({ deduction: 0, recoveryDays: 0 });
    expect(evaluateOverdueBand(5, false)).toEqual({ deduction: 5, recoveryDays: 30 });
    expect(evaluateOverdueBand(10, false)).toEqual({ deduction: 10, recoveryDays: 30 });
    expect(evaluateOverdueBand(20, false)).toEqual({ deduction: 20, recoveryDays: 60 });
    expect(evaluateOverdueBand(45, false)).toEqual({ deduction: 30, recoveryDays: 90 });
    expect(evaluateOverdueBand(75, false)).toEqual({ deduction: 40, recoveryDays: 180 });
    expect(evaluateOverdueBand(10, true)).toEqual({ deduction: 50, recoveryDays: 180 });

    // 10 days overdue: base 100 -> effective 90, but still LOCKED & Non-Compliant
    const res = calculateAmanahIndex(
      baseHealthyInput({
        compliance: {
          maxActiveOverdueDays: 10,
          confirmedDefault: false,
          hasActiveFraudOrComplianceFlag: false,
          completedOnTimeFacilities: 2,
          hasActiveFacility: true,
        },
      }),
    );
    expect(res.effectiveScore).toBe(90);
    expect(res.complianceDeduction).toBe(10);
    expect(res.complianceClassification).toBe('non_compliant');
    expect(res.applicationLocked).toBe(true);
    expect(res.qualifyingStreakDays).toBe(0);
  });

  it('lifts deduction after resolution while preserving application lock during recovery period (Section 11 & 12)', () => {
    const res = calculateAmanahIndex(
      baseHealthyInput({
        compliance: {
          maxActiveOverdueDays: 0,
          confirmedDefault: false,
          hasActiveFraudOrComplianceFlag: false,
          completedOnTimeFacilities: 2,
          hasActiveFacility: false,
          recoveryEndsAt: '2026-12-20',
        },
      }),
    );
    expect(res.complianceDeduction).toBe(0);
    expect(res.effectiveScore).toBe(100);
    expect(res.complianceClassification).toBe('under_recovery');
    expect(res.applicationLocked).toBe(true);
    // Recovery & 30-day qualification streak run concurrently (Section 11)
    expect(res.qualifyingStreakDays).toBe(30);
  });

  it('evaluates readiness bands and compliance classifications accurately', () => {
    expect(classifyReadinessBand(39.9)).toBe('foundation');
    expect(classifyReadinessBand(40)).toBe('developing');
    expect(classifyReadinessBand(60)).toBe('progressing');
    expect(classifyReadinessBand(74.9999)).toBe('progressing');
    expect(classifyReadinessBand(75)).toBe('finance_ready');
    expect(classifyReadinessBand(90)).toBe('advanced');

    expect(
      classifyCompliance(
        {
          maxActiveOverdueDays: 0,
          confirmedDefault: false,
          hasActiveFraudOrComplianceFlag: false,
          completedOnTimeFacilities: 2,
          hasActiveFacility: false,
        },
        '2026-12-01',
      ),
    ).toBe('distinguished');
  });

  it('applies approved manualDeductionOverride while preserving independent overdue/default locks', () => {
    const res = calculateAmanahIndex(
      baseHealthyInput({
        compliance: {
          maxActiveOverdueDays: 10,
          confirmedDefault: false,
          hasActiveFraudOrComplianceFlag: false,
          completedOnTimeFacilities: 1,
          hasActiveFacility: true,
          manualDeductionOverride: 2,
        },
      }),
    );
    expect(res.complianceDeduction).toBe(2);
    expect(res.effectiveScore).toBe(98);
    expect(res.applicationLocked).toBe(true);
    expect(res.complianceClassification).toBe('non_compliant');
  });
});
