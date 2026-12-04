import { describe, expect, it } from 'vitest';
import {
  addCalendarDays,
  addMonthsClamped,
  computeRecoveryEndDate,
  deriveComplianceInput,
  diffCalendarDays,
  generateRepaymentSchedule,
} from './afcr-engine.js';

describe('AFCR engine', () => {
  it('computes calendar day arithmetic and clamped monthly dates accurately', () => {
    expect(diffCalendarDays('2026-12-15', '2026-12-01')).toBe(14);
    expect(addCalendarDays('2026-12-01', 30)).toBe('2026-12-31');
    expect(addMonthsClamped('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsClamped('2024-01-31', 1)).toBe('2024-02-29');
  });

  it('splits repayment schedule in exact integer kobo with remainder on final instalment', () => {
    const schedule = generateRepaymentSchedule({
      totalRepayableKobo: 1_000_000n,
      tenureMonths: 3,
      firstDueDate: '2026-01-31',
    });
    expect(schedule).toEqual([
      { instalmentNo: 1, dueDate: '2026-01-31', amountDueKobo: 333_333n },
      { instalmentNo: 2, dueDate: '2026-02-28', amountDueKobo: 333_333n },
      { instalmentNo: 3, dueDate: '2026-03-31', amountDueKobo: 333_334n },
    ]);
    const total = schedule.reduce((sum, x) => sum + x.amountDueKobo, 0n);
    expect(total).toBe(1_000_000n);
  });

  it('enforces multi-facility max-severity rule without stacking across facilities or instalments', () => {
    const derived = deriveComplianceInput({
      asOfDate: '2026-12-25',
      facilities: [
        { id: 'f1', status: 'active', completedOnTime: false, hadArrears: false },
        { id: 'f2', status: 'active', completedOnTime: false, hadArrears: false },
      ],
      repayments: [
        // Facility 1: 5 days overdue
        {
          facilityId: 'f1',
          dueDate: '2026-12-20',
          amountDueKobo: 100_000n,
          amountPaidKobo: 0n,
          status: 'scheduled',
        },
        // Facility 2: 20 days overdue and 10 days overdue
        {
          facilityId: 'f2',
          dueDate: '2026-12-05',
          amountDueKobo: 100_000n,
          amountPaidKobo: 0n,
          status: 'partial',
        },
        {
          facilityId: 'f2',
          dueDate: '2026-12-15',
          amountDueKobo: 100_000n,
          amountPaidKobo: 0n,
          status: 'scheduled',
        },
      ],
      state: null,
    });
    expect(derived.maxActiveOverdueDays).toBe(20);
    expect(derived.hasActiveFacility).toBe(true);
    expect(derived.confirmedDefault).toBe(false);
  });

  it('ignores repaid/written_off facilities for active overdue and counts only on-time repaid facilities', () => {
    const derived = deriveComplianceInput({
      asOfDate: '2026-12-25',
      facilities: [
        { id: 'f1', status: 'repaid', completedOnTime: true, hadArrears: false },
        { id: 'f2', status: 'repaid', completedOnTime: false, hadArrears: true },
        { id: 'f3', status: 'repaid', completedOnTime: true, hadArrears: false },
      ],
      repayments: [
        {
          facilityId: 'f2',
          dueDate: '2026-10-01',
          amountDueKobo: 100_000n,
          amountPaidKobo: 100_000n,
          status: 'paid',
        },
      ],
      state: null,
    });
    expect(derived.maxActiveOverdueDays).toBe(0);
    expect(derived.completedOnTimeFacilities).toBe(2);
    expect(derived.hasActiveFacility).toBe(false);
  });

  it('applies recovery end dates using the later of existing or newly triggered recovery period', () => {
    expect(computeRecoveryEndDate('2026-12-01', 10, false, null)).toBe('2026-12-31'); // 30d
    expect(computeRecoveryEndDate('2026-12-01', 25, false, '2026-12-31')).toBe('2027-01-30'); // 60d > Dec 31
    expect(computeRecoveryEndDate('2026-12-01', 5, false, '2027-03-01')).toBe('2027-03-01'); // keeps later date
  });

  it('respects manual deduction override only while unexpired', () => {
    const active = deriveComplianceInput({
      asOfDate: '2026-12-10',
      facilities: [],
      repayments: [],
      state: {
        recoveryEndsAt: null,
        hasFraudOrComplianceFlag: false,
        manualDeductionOverride: 5,
        manualOverrideExpiresAt: '2026-12-15',
      },
    });
    expect(active.manualDeductionOverride).toBe(5);

    const expired = deriveComplianceInput({
      asOfDate: '2026-12-16',
      facilities: [],
      repayments: [],
      state: {
        recoveryEndsAt: null,
        hasFraudOrComplianceFlag: false,
        manualDeductionOverride: 5,
        manualOverrideExpiresAt: '2026-12-15',
      },
    });
    expect(expired.manualDeductionOverride).toBeNull();
  });
});
