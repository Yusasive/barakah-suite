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
  NIGERIA_NTA_2025,
  NO_STATUTORY,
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

    expect(slip.paye).toBe(2_960_347n);
    expect(slip.totalDeductions).toBe(2_960_347n + 2_240_000n + 500_000n);
    expect(slip.netPay).toBe(slip.grossPay - slip.totalDeductions);
  });

  it('enforces the 1% minimum tax floor on very low taxable incomes', () => {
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

describe('PAYE under the Nigeria Tax Act 2025 (from 1 January 2026)', () => {
  const N = (naira: number) => BigInt(naira) * 100n;

  it('applies the 0% band, then 15% and 18%, with no CRA and no minimum tax', () => {
    // ₦500,000 a month = ₦6m a year: 0% on ₦800k, 15% on ₦2.2m (₦330k), 18% on ₦3m (₦540k) = ₦870k a year
    expect(calculateMonthlyPaye(N(500_000), 0n, NIGERIA_NTA_2025)).toBe(N(72_500));
    // ₦100,000 a month = ₦1.2m: only ₦400k above the zero band, at 15% = ₦60k a year
    expect(calculateMonthlyPaye(N(100_000), 0n, NIGERIA_NTA_2025)).toBe(N(5_000));
  });

  it('takes 20% of declared rent off taxable income, capped at ₦500,000', () => {
    // ₦1m rent: relief ₦200k, so ₦5.8m chargeable: ₦330k + 18% of ₦2.8m (₦504k) = ₦834k a year
    expect(calculateMonthlyPaye(N(500_000), 0n, NIGERIA_NTA_2025, N(1_000_000))).toBe(N(69_500));
    // ₦5m rent would be ₦1m relief, but the cap is ₦500k: ₦5.5m chargeable = ₦330k + ₦450k = ₦780k
    expect(calculateMonthlyPaye(N(500_000), 0n, NIGERIA_NTA_2025, N(5_000_000))).toBe(N(65_000));
  });

  it('charges nothing to anyone on the national minimum wage or less', () => {
    expect(calculateMonthlyPaye(N(70_000), 0n, NIGERIA_NTA_2025)).toBe(0n);
  });

  it('with every statutory table switched off, nothing is deducted', () => {
    expect(calculateMonthlyPaye(N(500_000), 0n, NO_STATUTORY)).toBe(0n);
  });
});
