export interface ShiftRule {
  startTime: string; // "HH:MM"
  endTime: string; // "HH:MM"
  graceMinutes: number;
  workingDays: number[]; // ISO 1=Mon .. 7=Sun
}

export function parseHm(hm: string): number {
  const [h, m] = hm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function countWorkingDays(
  startDate: string,
  endDate: string,
  workingDays: number[] = [1, 2, 3, 4, 5],
): number {
  const allowed = new Set(workingDays);
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
  let count = 0;
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const isoDay = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
    if (allowed.has(isoDay)) count++;
  }
  return count;
}

export function evaluateAttendance(
  shift: ShiftRule,
  clockIn: Date | null,
  clockOut: Date | null,
): {
  status: 'present' | 'late' | 'absent' | 'half_day';
  lateMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
} {
  if (!clockIn) {
    return { status: 'absent', lateMinutes: 0, workedMinutes: 0, overtimeMinutes: 0 };
  }
  // Convert UTC instant to West Africa Time (UTC+1, Nigeria has no DST).
  const toLagosMinutes = (dt: Date) => {
    const wat = new Date(dt.getTime() + 60 * 60 * 1000);
    return wat.getUTCHours() * 60 + wat.getUTCMinutes();
  };

  const shiftStart = parseHm(shift.startTime);
  const shiftEnd = parseHm(shift.endTime);
  const shiftDuration = Math.max(0, shiftEnd - shiftStart);

  const inMin = toLagosMinutes(clockIn);
  const lateThreshold = shiftStart + shift.graceMinutes;
  const lateMinutes = inMin > lateThreshold ? inMin - shiftStart : 0;

  let workedMinutes = 0;
  let overtimeMinutes = 0;
  if (clockOut && clockOut.getTime() > clockIn.getTime()) {
    workedMinutes = Math.round((clockOut.getTime() - clockIn.getTime()) / 60_000);
    if (shiftDuration > 0 && workedMinutes > shiftDuration) {
      overtimeMinutes = workedMinutes - shiftDuration;
    }
  }

  let status: 'present' | 'late' | 'half_day' = lateMinutes > 0 ? 'late' : 'present';
  if (clockOut && shiftDuration > 0 && workedMinutes > 0 && workedMinutes < shiftDuration / 2) {
    status = 'half_day';
  }

  return { status, lateMinutes, workedMinutes, overtimeMinutes };
}

export function maskBankAccount(no: string | null | undefined): string | null {
  if (!no) return null;
  const digits = no.replace(/\s+/g, '');
  if (digits.length <= 4) return digits;
  return `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
}
