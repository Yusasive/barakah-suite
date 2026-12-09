import { describe, expect, it } from 'vitest';
import {
  calculateZakah,
  computeFundMovement,
  computeWaqfDistributableIncome,
  generateQardHasanSchedule,
  generateQardHasanScheduleByRate,
  gregorianToHijri,
  hijriToGregorian,
} from './islamic-logic.js';

describe('islamic-logic (PRD Module 13 pure calculations)', () => {
  it('converts Gregorian dates to Hijri and back cleanly', () => {
    const h = gregorianToHijri('2026-12-01');
    expect(h.year).toBeGreaterThanOrEqual(1448);
    expect(h.formatted).toContain('AH');
    const back = hijriToGregorian(h.year, h.month, h.day);
    expect(back).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('returns 0 Zakah below Nisab and exact integer-kobo Zakah at/above Nisab', () => {
    const below = calculateZakah({
      zakatableAssetsKobo: 500_000_000n,
      deductibleLiabilitiesKobo: 50_000_000n,
      nisabKobo: 892_500_000n,
    });
    expect(below.zakatableBaseKobo).toBe(450_000_000n);
    expect(below.meetsNisab).toBe(false);
    expect(below.zakahDueKobo).toBe(0n);

    const above = calculateZakah({
      zakatableAssetsKobo: 1_200_000_000n,
      deductibleLiabilitiesKobo: 200_000_000n,
      nisabKobo: 892_500_000n,
      rateBps: 250,
    });
    expect(above.zakatableBaseKobo).toBe(1_000_000_000n);
    expect(above.meetsNisab).toBe(true);
    expect(above.zakahDueKobo).toBe(25_000_000n);
  });

  it('maintains fund movement and Waqf capital-preservation invariants', () => {
    const mv = computeFundMovement({
      openingBalanceKobo: 100_000n,
      totalInKobo: 500_000n,
      totalOutKobo: 150_000n,
    });
    expect(mv.closingBalanceKobo).toBe(450_000n);

    expect(
      computeWaqfDistributableIncome({
        totalIncomeKobo: 2_000_000n,
        totalExpenseKobo: 500_000n,
        totalDistributedKobo: 1_000_000n,
      }),
    ).toBe(500_000n);

    expect(
      computeWaqfDistributableIncome({
        totalIncomeKobo: 400_000n,
        totalExpenseKobo: 500_000n,
        totalDistributedKobo: 0n,
      }),
    ).toBe(0n);
  });

  it('generates exact zero-profit Qard Hasan instalment schedules matching principal', () => {
    const schedule = generateQardHasanSchedule({
      principalKobo: 1_000_000n, // 10,000 NGN over 3 months -> remainder goes on final instalment
      tenureMonths: 3,
      firstDueDate: '2026-12-31',
    });
    expect(schedule).toHaveLength(3);
    const total = schedule.reduce((sum, s) => sum + BigInt(s.amountDueKobo), 0n);
    expect(total).toBe(1_000_000n);
    expect(schedule[1]!.dueDate).toBe('2027-01-31');
    expect(schedule[2]!.dueDate).toBe('2027-02-28');
  });
});

describe('generateQardHasanScheduleByRate', () => {
  it('repays the monthly amount until the principal is covered, the last instalment taking the rest', () => {
    const s = generateQardHasanScheduleByRate({
      principalKobo: 25_000_000n,
      monthlyKobo: 10_000_000n,
      firstDueDate: '2027-01-31',
    });
    expect(s.map((x) => x.amountDueKobo)).toEqual(['10000000', '10000000', '5000000']);
    expect(s.map((x) => x.dueDate)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    expect(s.reduce((t, x) => t + BigInt(x.amountDueKobo), 0n)).toBe(25_000_000n);
  });

  it('is one instalment when the rate covers the whole loan', () => {
    const s = generateQardHasanScheduleByRate({
      principalKobo: 500_000n,
      monthlyKobo: 500_000n,
      firstDueDate: '2027-01-15',
    });
    expect(s).toEqual([{ instalmentNo: 1, dueDate: '2027-01-15', amountDueKobo: '500000' }]);
  });
});
