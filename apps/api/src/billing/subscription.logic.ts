/**
 * The rules of a subscription as pure functions: no database, no clock. The state is always worked out from dates, so a
 * background job that is late can never leave someone with write access they have not paid for (TRD 7.6, PRD BILL-007 to BILL-010).
 */
export type Period = 'monthly' | 'yearly';
export type Status = 'trialing' | 'active' | 'past_due' | 'expired' | 'cancelled';

const DAY = 86_400_000;

/** Adds calendar months in UTC, keeping the day when the target month has it and clamping to month end when not (31 Jan + 1 month = 28 or 29 Feb). */
export function addMonths(d: Date, n: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const target = new Date(
    Date.UTC(
      y,
      m,
      1,
      d.getUTCHours(),
      d.getUTCMinutes(),
      d.getUTCSeconds(),
      d.getUTCMilliseconds(),
    ),
  );
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target;
}

export const periodEnd = (start: Date, period: Period): Date =>
  addMonths(start, period === 'monthly' ? 1 : 12);

export interface SubState {
  status: Status;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  graceDays: number;
  cancelAtPeriodEnd: boolean;
}

export interface Effective {
  status: Status;
  /** Past due, expired and cancelled can view and export but not create (PRD BILL-009). */
  readOnly: boolean;
  /** When the grace period after a missed renewal ends. */
  graceEndsAt: Date | null;
  /** Whole days left in the trial or paid period, or null once it has ended. */
  daysLeft: number | null;
}

const ended = (status: Status, graceEndsAt: Date | null): Effective => ({
  status,
  readOnly: status !== 'active' && status !== 'trialing',
  graceEndsAt,
  daysLeft: null,
});

export function effectiveState(s: SubState, now: Date): Effective {
  const t = now.getTime();
  switch (s.status) {
    case 'trialing': {
      if (!s.trialEndsAt || t > s.trialEndsAt.getTime()) return ended('expired', null);
      return {
        status: 'trialing',
        readOnly: false,
        graceEndsAt: null,
        daysLeft: Math.ceil((s.trialEndsAt.getTime() - t) / DAY),
      };
    }
    case 'active':
    case 'past_due': {
      if (!s.currentPeriodEnd) return ended('expired', null);
      const end = s.currentPeriodEnd.getTime();
      if (t <= end)
        return {
          status: 'active',
          readOnly: false,
          graceEndsAt: null,
          daysLeft: Math.ceil((end - t) / DAY),
        };
      if (s.cancelAtPeriodEnd) return ended('cancelled', null);
      const graceEnds = new Date(end + s.graceDays * DAY);
      return t <= graceEnds.getTime() ? ended('past_due', graceEnds) : ended('expired', graceEnds);
    }
    case 'cancelled':
      return ended('cancelled', null);
    case 'expired':
      return ended('expired', null);
  }
}

// ----------------------------------------------------------------------------- plan changes

export interface Prices {
  monthly: bigint;
  yearly: bigint;
}
export const priceFor = (p: Prices, period: Period): bigint =>
  period === 'monthly' ? p.monthly : p.yearly;

export type ChangeKind = 'initial' | 'upgrade' | 'period_change' | 'downgrade' | 'same';
export interface Change {
  kind: ChangeKind;
  /** Kobo to charge now. */
  amount: bigint;
  /** True when it takes effect at the next renewal instead of now. */
  atRenewal: boolean;
}

/**
 * What it costs to move to another plan or billing period (PRD BILL-010, full-period rules; day-by-day proration is P1).
 * Higher price, same period: charge the difference for the current period, effective now.
 * Monthly to yearly: charge the full yearly price and start a new year now.
 * Anything cheaper, or yearly to monthly: no charge, and it applies at renewal.
 */
export function planChange(
  current: { prices: Prices; period: Period; sameVersion: boolean } | null,
  next: { prices: Prices; period: Period },
): Change {
  const price = priceFor(next.prices, next.period);
  if (!current) return { kind: 'initial', amount: price, atRenewal: false };
  if (current.sameVersion && current.period === next.period)
    return { kind: 'same', amount: 0n, atRenewal: false };
  if (current.period !== next.period) {
    return current.period === 'monthly'
      ? { kind: 'period_change', amount: price, atRenewal: false }
      : { kind: 'downgrade', amount: 0n, atRenewal: true };
  }
  const now = priceFor(current.prices, current.period);
  if (price >= now) return { kind: 'upgrade', amount: price - now, atRenewal: false };
  return { kind: 'downgrade', amount: 0n, atRenewal: true };
}

// ----------------------------------------------------------------------------- reminders

/**
 * The one reminder that applies right now (PRD BILL-008): 14, 7, 3 or 1 day before the end, and 1 or 7 days after.
 * Returns only the tightest threshold crossed, so a job that starts late sends one message, not a burst.
 * The caller records what was sent, so no reminder is ever sent twice.
 */
export function reminderKind(now: Date, anchor: Date): string | null {
  const diffDays = (anchor.getTime() - now.getTime()) / DAY;
  if (diffDays > 0) {
    const left = Math.ceil(diffDays);
    const t = [1, 3, 7, 14].find((x) => left <= x);
    return t ? `before_${t}` : null;
  }
  const after = Math.floor(-diffDays);
  if (after >= 7) return 'after_7';
  if (after >= 1) return 'after_1';
  return null;
}
