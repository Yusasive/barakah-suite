import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  budgetComparison,
  marginBps,
  progressPercent,
  timesheetCost,
} from '../src/projects/projects.logic.js';

describe('projects.logic (M4-S6)', () => {
  it('computes timesheet cost, task progress, profit margin, and budget variance', () => {
    // 7.50 hours @ ₦5,000/hr (500,000 kobo) = ₦37,500 (3,750,000 kobo)
    expect(timesheetCost(750, 500_000n)).toBe(3_750_000n);
    expect(timesheetCost(0, 500_000n)).toBe(0n);

    expect(progressPercent(0, 0)).toBe(0);
    expect(progressPercent(2, 4)).toBe(50);
    expect(progressPercent(3, 3)).toBe(100);

    expect(marginBps(0n, 100n)).toBeNull();
    expect(marginBps(100_000n, 75_000n)).toBe(2500);
    expect(marginBps(100_000n, 120_000n)).toBe(-2000);

    expect(budgetComparison(100_000n, 80_000n)).toEqual({
      variance: 20_000n,
      overBudget: false,
      utilisationBps: 8000,
    });
    expect(budgetComparison(100_000n, 125_000n)).toEqual({
      variance: -25_000n,
      overBudget: true,
      utilisationBps: 12500,
    });
  });

  it('property: timesheet cost, progress %, and budget variance preserve accounting invariants', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2400 }),
        fc.bigInt({ min: 0n, max: 10_000_000_00n }),
        (hoursHundredths, rate) => {
          const cost = timesheetCost(hoursHundredths, rate);
          expect(cost).toBeGreaterThanOrEqual(0n);
          if (hoursHundredths === 0 || rate === 0n) expect(cost).toBe(0n);
        },
      ),
      { numRuns: 100 },
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 500 }),
        (done, total) => {
          const pct = progressPercent(done, total);
          expect(pct).toBeGreaterThanOrEqual(0);
          expect(pct).toBeLessThanOrEqual(100);
          if (total === 0) expect(pct).toBe(0);
        },
      ),
      { numRuns: 100 },
    );

    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 100_000_000_000n }),
        fc.bigInt({ min: 0n, max: 200_000_000_000n }),
        (budget, actual) => {
          const cmp = budgetComparison(budget, actual);
          expect(cmp.variance).toBe(budget - actual);
          expect(cmp.overBudget).toBe(actual > budget);
          expect(cmp.utilisationBps).toBeGreaterThanOrEqual(0);
        },
      ),
      { numRuns: 100 },
    );
  });
});
