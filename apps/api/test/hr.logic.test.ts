import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { countWorkingDays, evaluateAttendance, maskBankAccount } from '../src/hr/hr.logic.js';

const STD_SHIFT = {
  startTime: '09:00',
  endTime: '17:00',
  graceMinutes: 15,
  workingDays: [1, 2, 3, 4, 5],
};

describe('HR domain logic', () => {
  it('counts working days excluding weekends', () => {
    // 2026-11-23 is Monday, 2026-11-29 is Sunday => 5 working days
    expect(countWorkingDays('2026-11-23', '2026-11-29')).toBe(5);
    // Single Saturday => 0 working days
    expect(countWorkingDays('2026-11-28', '2026-11-28')).toBe(0);
    // Mon-Wed => 3 working days
    expect(countWorkingDays('2026-11-23', '2026-11-25')).toBe(3);
  });

  it('evaluates attendance status, late minutes, and overtime in WAT (UTC+1)', () => {
    // 09:10 WAT = 08:10 UTC (within 15m grace), out 17:30 WAT = 16:30 UTC => present, 20m overtime
    const onTime = evaluateAttendance(
      STD_SHIFT,
      new Date('2026-11-23T08:10:00Z'),
      new Date('2026-11-23T16:30:00Z'),
    );
    expect(onTime).toEqual({
      status: 'present',
      lateMinutes: 0,
      workedMinutes: 500,
      overtimeMinutes: 20,
    });

    // 09:30 WAT = 08:30 UTC (past 15m grace) => late by 30m
    const late = evaluateAttendance(
      STD_SHIFT,
      new Date('2026-11-23T08:30:00Z'),
      new Date('2026-11-23T16:00:00Z'),
    );
    expect(late.status).toBe('late');
    expect(late.lateMinutes).toBe(30);

    // Worked only 2 hours (< half of 8h) => half_day
    const half = evaluateAttendance(
      STD_SHIFT,
      new Date('2026-11-23T08:00:00Z'),
      new Date('2026-11-23T10:00:00Z'),
    );
    expect(half.status).toBe('half_day');

    // No clock-in => absent
    expect(evaluateAttendance(STD_SHIFT, null, null).status).toBe('absent');
  });

  it('masks bank account numbers to last 4 digits', () => {
    expect(maskBankAccount('0123456789')).toBe('******6789');
    expect(maskBankAccount(null)).toBeNull();
  });

  it('property: attendance metrics are always non-negative and working days never exceed calendar span', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 14 * 60 }),
        fc.integer({ min: 0, max: 14 * 60 }),
        (inOffsetMin, durationMin) => {
          const clockIn = new Date(Date.UTC(2026, 10, 23, 6, 0) + inOffsetMin * 60_000);
          const clockOut = new Date(clockIn.getTime() + durationMin * 60_000);
          const res = evaluateAttendance(STD_SHIFT, clockIn, clockOut);
          expect(res.lateMinutes).toBeGreaterThanOrEqual(0);
          expect(res.workedMinutes).toBeGreaterThanOrEqual(0);
          expect(res.overtimeMinutes).toBeGreaterThanOrEqual(0);
          expect(['present', 'late', 'half_day', 'absent']).toContain(res.status);
        },
      ),
      { numRuns: 100 },
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 45 }),
        (startDay, span) => {
          const s = new Date(Date.UTC(2026, 0, 1 + startDay));
          const e = new Date(Date.UTC(2026, 0, 1 + startDay + span));
          const days = countWorkingDays(s.toISOString().slice(0, 10), e.toISOString().slice(0, 10));
          expect(days).toBeGreaterThanOrEqual(0);
          expect(days).toBeLessThanOrEqual(span + 1);
        },
      ),
      { numRuns: 100 },
    );
  });
});
