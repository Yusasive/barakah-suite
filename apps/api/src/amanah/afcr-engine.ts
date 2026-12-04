import type { FacilityStatus, RepaymentStatus } from '@barakah/contracts';
import { evaluateOverdueBand, type ComplianceInput } from './amanah-scoring.js';

export interface FacilityComplianceRow {
  id: string;
  status: FacilityStatus;
  completedOnTime: boolean;
  hadArrears: boolean;
}

export interface RepaymentComplianceRow {
  facilityId: string;
  dueDate: string; // YYYY-MM-DD
  amountDueKobo: bigint;
  amountPaidKobo: bigint;
  status: RepaymentStatus;
}

export interface AfcrStateRow {
  recoveryEndsAt: string | null;
  recoveryReason?: string | null;
  hasFraudOrComplianceFlag: boolean;
  complianceFlagReason?: string | null;
  manualDeductionOverride: number | null;
  manualOverrideExpiresAt: string | null;
  manualOverrideReason?: string | null;
}

export interface ScheduledInstalment {
  instalmentNo: number;
  dueDate: string;
  amountDueKobo: bigint;
}

const MS_PER_DAY = 86_400_000;

function parseIsoUtc(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
}

function formatUtcIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Calendar day difference (`laterIso - earlierIso`). Negative if `laterIso < earlierIso`. */
export function diffCalendarDays(laterIso: string, earlierIso: string): number {
  const a = parseIsoUtc(laterIso).getTime();
  const b = parseIsoUtc(earlierIso).getTime();
  return Math.round((a - b) / MS_PER_DAY);
}

/** Adds whole calendar days to a YYYY-MM-DD date in UTC. */
export function addCalendarDays(iso: string, days: number): string {
  const d = parseIsoUtc(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return formatUtcIso(d);
}

/** Adds calendar months while clamping day-of-month to the target month's last day (e.g. Jan 31 + 1m -> Feb 28/29). */
export function addMonthsClamped(iso: string, months: number): string {
  const [y, m, day] = iso.split('-').map(Number);
  const totalMonths = y! * 12 + (m! - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = totalMonths % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day!, lastDayOfTargetMonth);
  return formatUtcIso(new Date(Date.UTC(targetYear, targetMonth, clampedDay)));
}

/**
 * Splits `totalRepayableKobo` evenly across `tenureMonths` monthly instalments in integer kobo,
 * placing any remainder on the final instalment so the sum matches `totalRepayableKobo` exactly.
 */
export function generateRepaymentSchedule(params: {
  totalRepayableKobo: bigint;
  tenureMonths: number;
  firstDueDate: string;
}): ScheduledInstalment[] {
  const { totalRepayableKobo, tenureMonths, firstDueDate } = params;
  if (tenureMonths < 1) {
    throw new Error('Tenure months must be at least 1.');
  }
  const n = BigInt(tenureMonths);
  const base = totalRepayableKobo / n;
  const remainder = totalRepayableKobo - base * n;
  const schedule: ScheduledInstalment[] = [];
  for (let i = 0; i < tenureMonths; i++) {
    const isLast = i === tenureMonths - 1;
    schedule.push({
      instalmentNo: i + 1,
      dueDate: addMonthsClamped(firstDueDate, i),
      amountDueKobo: isLast ? base + remainder : base,
    });
  }
  return schedule;
}

/**
 * Derives `ComplianceInput` for the BAI/AFCR engine from live facility, repayment, and AFCR state records.
 * Enforces the multi-facility max-severity rule: `maxActiveOverdueDays` is the highest single active
 * overdue instalment across all open facilities (never summed across instalments or facilities).
 */
export function deriveComplianceInput(params: {
  asOfDate: string;
  facilities: FacilityComplianceRow[];
  repayments: RepaymentComplianceRow[];
  state: AfcrStateRow | null;
}): ComplianceInput {
  const { asOfDate, facilities, repayments, state } = params;

  const openFacilityIds = new Set(
    facilities
      .filter(
        (f) => f.status === 'active' || f.status === 'defaulted' || f.status === 'restructured',
      )
      .map((f) => f.id),
  );

  let maxActiveOverdueDays = 0;
  for (const r of repayments) {
    if (!openFacilityIds.has(r.facilityId)) continue;
    if (r.status === 'paid' || r.status === 'waived') continue;
    if (r.amountPaidKobo >= r.amountDueKobo) continue;
    if (r.dueDate < asOfDate) {
      const days = diffCalendarDays(asOfDate, r.dueDate);
      if (days > maxActiveOverdueDays) {
        maxActiveOverdueDays = days;
      }
    }
  }

  const confirmedDefault = facilities.some((f) => f.status === 'defaulted');
  const hasActiveFacility = openFacilityIds.size > 0;
  const completedOnTimeFacilities = facilities.filter(
    (f) => f.status === 'repaid' && f.completedOnTime && !f.hadArrears,
  ).length;

  const overrideActive =
    state?.manualDeductionOverride != null &&
    (!state.manualOverrideExpiresAt || state.manualOverrideExpiresAt >= asOfDate);

  return {
    maxActiveOverdueDays,
    confirmedDefault,
    hasActiveFraudOrComplianceFlag: Boolean(state?.hasFraudOrComplianceFlag),
    completedOnTimeFacilities,
    hasActiveFacility,
    recoveryEndsAt: state?.recoveryEndsAt ?? null,
    manualDeductionOverride: overrideActive ? state!.manualDeductionOverride : null,
  };
}

/**
 * Computes the post-resolution recovery end date using the AFCR overdue band rules,
 * preserving any existing later recovery end date.
 */
export function computeRecoveryEndDate(
  resolvedDate: string,
  maxDaysOverdue: number,
  wasDefaulted: boolean,
  existingRecoveryEndsAt?: string | null,
): string | null {
  const { recoveryDays } = evaluateOverdueBand(maxDaysOverdue, wasDefaulted);
  if (recoveryDays <= 0) {
    return existingRecoveryEndsAt ?? null;
  }
  const candidate = addCalendarDays(resolvedDate, recoveryDays);
  if (existingRecoveryEndsAt && existingRecoveryEndsAt > candidate) {
    return existingRecoveryEndsAt;
  }
  return candidate;
}
