import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildBankPaymentCsv,
  calculateMonthlyPaye,
  calculatePayslip,
  DEFAULT_NIGERIA_STATUTORY,
  evaluateFormula,
  isFuturePeriod,
  validateFormula,
} from '../src/payroll/payroll.logic.js';

describe('payroll.logic (M4-S3)', () => {
  it('evaluates safe arithmetic formulas and rejects unsafe or invalid expressions', () => {
    expect(evaluateFormula('basic * 0.10', { basic: 20_000_000n })).toBe(2_000_000n);
    expect(evaluateFormula('min(basic * 0.15, 5000000)', { basic: 50_000_000n })).toBe(5_000_000n);
    expect(evaluateFormula('max(100000, basic * 0.05) + 50000', { basic: 10_000_000n })).toBe(
      550_000n,
    );
    expect(
      evaluateFormula('round((basic + housing) / 3)', { basic: 3_000_000n, housing: 600_000n }),
    ).toBe(1_200_000n);

    expect(validateFormula('basic * 0.10')).toBeNull();
    expect(validateFormula('process.exit(1)')).toBeTruthy();
    expect(validateFormula('basic / 0')).toMatch(/Division by zero/);
    expect(validateFormula('unknown_var * 2')).toMatch(/Unknown variable/);
    expect(validateFormula('eval(1)')).toMatch(/Unknown function/);
  });

  it('matches reference Nigerian PAYE, CRA, Pension (8%/10%), and NHF (2.5%) to the exact kobo', () => {
    // Monthly basic = ₦200,000 (20,000,000 kobo)
    // Housing = 25% of basic = ₦50,000 (5,000,000)
    // Transport = 15% of basic = ₦30,000 (3,000,000)
    // Gross = Pensionable = ₦280,000 (28,000,000)
    // Employee pension = 8% of 280,000 = ₦22,400 (2,240,000)
    // Employer pension = 10% of 280,000 = ₦28,000 (2,800,000)
    // NHF = 2.5% of 200,000 = ₦5,000 (500,000)
    const slip = calculatePayslip({
      baseSalary: 20_000_000n,
      runType: 'regular',
      components: [
        {
          code: 'BASIC',
          name: 'Basic Salary',
          kind: 'earning',
          calcType: 'fixed',
          amount: 0n,
          percentBps: 0,
          percentBase: 'basic',
          formula: null,
          isTaxable: true,
          isPensionable: true,
        },
        {
          code: 'HOUSING',
          name: 'Housing Allowance',
          kind: 'earning',
          calcType: 'percent',
          amount: 0n,
          percentBps: 2500,
          percentBase: 'basic',
          formula: null,
          isTaxable: true,
          isPensionable: true,
        },
        {
          code: 'TRANSPORT',
          name: 'Transport Allowance',
          kind: 'earning',
          calcType: 'percent',
          amount: 0n,
          percentBps: 1500,
          percentBase: 'basic',
          formula: null,
          isTaxable: true,
          isPensionable: true,
        },
      ],
      adjustments: [],
      statutory: DEFAULT_NIGERIA_STATUTORY,
    });

    expect(slip.basicPay).toBe(20_000_000n);
    expect(slip.grossPay).toBe(28_000_000n);
    expect(slip.pensionablePay).toBe(28_000_000n);
    expect(slip.pensionEmployee).toBe(2_240_000n);
    expect(slip.pensionEmployer).toBe(2_800_000n);
    expect(slip.nhf).toBe(500_000n);

    // Annual gross = 3,360,000; reliefs = (22,400 + 5,000) * 12 = 328,800; grossAfter = 3,031,200
    // CRA = max(200,000, 30,312) + 20% * 3,031,200 = 200,000 + 606,240 = 806,240
    // Chargeable = 3,031,200 - 806,240 = 2,224,960
    // Bands: 300k*7%=21,000 + 300k*11%=33,000 + 500k*15%=75,000 + 500k*19%=95,000 + 624,960*21%=131,241.60
    // Annual PAYE = 355,241.60 NGN = 35,524,160 kobo -> / 12 = 2,960,346.66... -> 2,960,347 kobo
    expect(slip.paye).toBe(2_960_347n);
    expect(slip.totalDeductions).toBe(2_960_347n + 2_240_000n + 500_000n);
    expect(slip.netPay).toBe(slip.grossPay - slip.totalDeductions);
  });

  it('enforces the 1% minimum tax floor on very low taxable incomes', () => {
    // ₦20,000/mo -> annual ₦240,000; CRA = 200,000 + 48,000 = 248,000 wipes out chargeable income,
    // so 1% min tax applies = ₦2,400/yr = ₦200/mo (20,000 kobo)
    const paye = calculateMonthlyPaye(2_000_000n, 0n, DEFAULT_NIGERIA_STATUTORY);
    expect(paye).toBe(20_000n);
  });

  it('maintains payslip accounting invariants across arbitrary salaries and adjustments', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 100_000n, max: 500_000_000n }),
        fc.bigInt({ min: 0n, max: 50_000_000n }),
        (baseSalary, bonus) => {
          const slip = calculatePayslip({
            baseSalary,
            runType: 'regular',
            components: [],
            adjustments:
              bonus > 0n
                ? [{ kind: 'earning', label: 'Bonus', amount: bonus, isTaxable: true }]
                : [],
            statutory: DEFAULT_NIGERIA_STATUTORY,
          });
          expect(slip.grossPay).toBe(baseSalary + bonus);
          expect(slip.totalDeductions).toBe(
            slip.paye + slip.pensionEmployee + slip.nhf + slip.otherDeductions,
          );
          expect(slip.netPay).toBe(slip.grossPay - slip.totalDeductions);
          expect(slip.netPay >= 0n).toBe(true);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('detects future payroll periods and formats bank payment CSV safely', () => {
    expect(isFuturePeriod(2026, 12, '2026-11-23')).toBe(true);
    expect(isFuturePeriod(2027, 1, '2026-11-23')).toBe(true);
    expect(isFuturePeriod(2026, 11, '2026-11-23')).toBe(false);
    expect(isFuturePeriod(2026, 10, '2026-11-23')).toBe(false);

    const csv = buildBankPaymentCsv(
      [
        {
          staffNo: 'EMP-001',
          employeeName: 'Amina Yusuf',
          bankName: 'Jaiz Bank',
          accountName: '=FormulaName',
          accountNumber: '0012345678',
          netPayKobo: 22_299_653n,
          narration: 'Salary 2026-11',
        },
      ],
      'nibss',
    );
    expect(csv).toContain("'=FormulaName");
    expect(csv).toContain('0012345678');
    expect(csv).toContain('222996.53');
  });
});
