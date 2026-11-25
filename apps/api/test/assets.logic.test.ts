import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  disposalOutcome,
  isFutureMonth,
  monthlyDepreciation,
  residualFromBps,
} from '../src/assets/assets.logic.js';

describe('assets.logic (M4-S5)', () => {
  it('computes straight-line depreciation and stops cleanly at residual value', () => {
    const cost = 120_000_000n; // ₦1,200,000
    const residual = residualFromBps(cost, 1000); // 10% = ₦120,000
    expect(residual).toBe(12_000_000n);

    // Useful life 36 months -> (1,200,000 - 120,000) / 36 = ₦30,000/mo (3,000,000 kobo)
    let accum = 0n;
    for (let m = 0; m < 36; m++) {
      const charge = monthlyDepreciation({
        purchaseCost: cost,
        residualValue: residual,
        usefulLifeMonths: 36,
        method: 'straight_line',
        accumulatedDepreciation: accum,
      });
      expect(charge).toBe(3_000_000n);
      accum += charge;
    }
    expect(accum).toBe(cost - residual);
    // Month 37 -> 0
    expect(
      monthlyDepreciation({
        purchaseCost: cost,
        residualValue: residual,
        usefulLifeMonths: 36,
        method: 'straight_line',
        accumulatedDepreciation: accum,
      }),
    ).toBe(0n);
  });

  it('computes reducing-balance depreciation with decreasing charges and never breaches residual value', () => {
    const cost = 100_000_000n;
    const residual = 10_000_000n;
    const c1 = monthlyDepreciation({
      purchaseCost: cost,
      residualValue: residual,
      usefulLifeMonths: 40,
      method: 'reducing_balance',
      accumulatedDepreciation: 0n,
    });
    // 2/40 = 5% of 100,000,000 = 5,000,000
    expect(c1).toBe(5_000_000n);

    const c2 = monthlyDepreciation({
      purchaseCost: cost,
      residualValue: residual,
      usefulLifeMonths: 40,
      method: 'reducing_balance',
      accumulatedDepreciation: c1,
    });
    // 5% of 95,000,000 = 4,750,000
    expect(c2).toBe(4_750_000n);
    expect(c2 < c1).toBe(true);
  });

  it('maintains NBV >= residualValue invariant across arbitrary costs, residuals, and methods', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 10_000n, max: 500_000_000n }),
        fc.integer({ min: 0, max: 5000 }),
        fc.integer({ min: 1, max: 240 }),
        fc.constantFrom<'straight_line' | 'reducing_balance'>('straight_line', 'reducing_balance'),
        (cost, residualBps, life, method) => {
          const residual = residualFromBps(cost, residualBps);
          const charge = monthlyDepreciation({
            purchaseCost: cost,
            residualValue: residual,
            usefulLifeMonths: life,
            method,
            accumulatedDepreciation: 0n,
          });
          expect(charge >= 0n).toBe(true);
          expect(cost - charge >= residual).toBe(true);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('calculates disposal gain and loss accurately and detects future months', () => {
    expect(
      disposalOutcome({
        purchaseCost: 100_000_000n,
        accumulatedDepreciation: 40_000_000n,
        proceeds: 75_000_000n,
      }),
    ).toEqual({ netBookValue: 60_000_000n, gainLoss: 15_000_000n });

    expect(
      disposalOutcome({
        purchaseCost: 100_000_000n,
        accumulatedDepreciation: 40_000_000n,
        proceeds: 0n,
      }),
    ).toEqual({ netBookValue: 60_000_000n, gainLoss: -60_000_000n });

    expect(isFutureMonth(2026, 12, '2026-11-24')).toBe(true);
    expect(isFutureMonth(2026, 11, '2026-11-24')).toBe(false);
  });
});
