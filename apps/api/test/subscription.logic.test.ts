import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  effectiveState,
  type Period,
  periodEnd,
  planChange,
  reminderKind,
  type Status,
  type SubState,
} from '../src/billing/subscription.logic.js';

const d = (s: string) => new Date(s);
const DAY = 86_400_000;

describe('calendar months', () => {
  it.each([
    ['2026-01-31T10:00:00Z', 1, '2026-02-28T10:00:00Z'],
    ['2028-01-31T10:00:00Z', 1, '2028-02-29T10:00:00Z'], // leap year
    ['2026-11-07T10:00:00Z', 1, '2026-12-07T10:00:00Z'],
    ['2026-12-15T10:00:00Z', 1, '2027-01-15T10:00:00Z'],
    ['2026-03-31T10:00:00Z', 1, '2026-04-30T10:00:00Z'],
    ['2028-02-29T10:00:00Z', 12, '2029-02-28T10:00:00Z'],
    ['2026-11-07T10:00:00Z', 12, '2027-11-07T10:00:00Z'],
  ])('%s + %i months = %s', (from, n, to) => {
    expect(addMonths(d(from), n).toISOString()).toBe(new Date(to).toISOString());
  });
  it('a period always ends after it starts, and a year is longer than a month', () => {
    fc.assert(
      fc.property(
        fc.date({ min: new Date('2020-01-01'), max: new Date('2040-01-01'), noInvalidDate: true }),
        (start) => {
          expect(periodEnd(start, 'monthly').getTime()).toBeGreaterThan(start.getTime());
          expect(periodEnd(start, 'yearly').getTime()).toBeGreaterThan(
            periodEnd(start, 'monthly').getTime(),
          );
        },
      ),
    );
  });
});

const trial = (end: string): SubState => ({
  status: 'trialing',
  trialEndsAt: d(end),
  currentPeriodEnd: null,
  graceDays: 7,
  cancelAtPeriodEnd: false,
});
const paid = (end: string, over: Partial<SubState> = {}): SubState => ({
  status: 'active',
  trialEndsAt: null,
  currentPeriodEnd: d(end),
  graceDays: 7,
  cancelAtPeriodEnd: false,
  ...over,
});

describe('what a subscription is right now (worked out from dates, never from a job)', () => {
  it('a trial is active until its end, then expired and read-only', () => {
    expect(effectiveState(trial('2026-11-21T10:00:00Z'), d('2026-11-07T10:00:00Z'))).toMatchObject({
      status: 'trialing',
      readOnly: false,
      daysLeft: 14,
    });
    expect(effectiveState(trial('2026-11-21T10:00:00Z'), d('2026-11-21T10:00:00Z'))).toMatchObject({
      status: 'trialing',
      daysLeft: 0,
    });
    expect(effectiveState(trial('2026-11-21T10:00:00Z'), d('2026-11-21T10:00:01Z'))).toMatchObject({
      status: 'expired',
      readOnly: true,
    });
  });
  it('a paid period runs to its end, then a grace period of read-only, then expired', () => {
    const s = paid('2026-12-07T10:00:00Z');
    expect(effectiveState(s, d('2026-12-07T10:00:00Z'))).toMatchObject({
      status: 'active',
      readOnly: false,
    });
    const late = effectiveState(s, d('2026-12-08T10:00:00Z'));
    expect(late).toMatchObject({ status: 'past_due', readOnly: true });
    expect(late.graceEndsAt?.toISOString()).toBe('2026-12-14T10:00:00.000Z');
    expect(effectiveState(s, d('2026-12-14T10:00:00Z')).status).toBe('past_due');
    expect(effectiveState(s, d('2026-12-14T10:00:01Z'))).toMatchObject({
      status: 'expired',
      readOnly: true,
    });
  });
  it('the grace period is configurable, including none', () => {
    expect(
      effectiveState(paid('2026-12-07T10:00:00Z', { graceDays: 0 }), d('2026-12-07T10:00:01Z'))
        .status,
    ).toBe('expired');
    expect(
      effectiveState(paid('2026-12-07T10:00:00Z', { graceDays: 30 }), d('2027-01-05T10:00:00Z'))
        .status,
    ).toBe('past_due');
  });
  it('a cancellation takes effect at the end of the paid period, not before', () => {
    const s = paid('2026-12-07T10:00:00Z', { cancelAtPeriodEnd: true });
    expect(effectiveState(s, d('2026-12-01T10:00:00Z'))).toMatchObject({
      status: 'active',
      readOnly: false,
    });
    expect(effectiveState(s, d('2026-12-07T10:00:01Z'))).toMatchObject({
      status: 'cancelled',
      readOnly: true,
    });
  });
  it('a stored cancelled or expired state stays read-only', () => {
    for (const status of ['cancelled', 'expired'] as Status[])
      expect(
        effectiveState({ ...paid('2030-01-01T00:00:00Z'), status }, d('2026-11-07T10:00:00Z')),
      ).toMatchObject({ status, readOnly: true });
  });
  it('missing dates fail safe to expired (read-only), never to free access', () => {
    expect(
      effectiveState(
        { ...trial('2026-11-21T10:00:00Z'), trialEndsAt: null },
        d('2026-11-07T10:00:00Z'),
      ).status,
    ).toBe('expired');
    expect(
      effectiveState(
        { ...paid('2026-11-21T10:00:00Z'), currentPeriodEnd: null },
        d('2026-11-07T10:00:00Z'),
      ).status,
    ).toBe('expired');
  });

  it('property: as time passes without payment, a subscription only ever gets worse, never better', () => {
    const order: Record<Status, number> = {
      trialing: 0,
      active: 0,
      past_due: 1,
      expired: 2,
      cancelled: 2,
    };
    fc.assert(
      fc.property(
        fc.constantFrom<'trial' | 'paid'>('trial', 'paid'),
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 0, max: 30 }),
        fc.boolean(),
        fc.array(fc.integer({ min: 0, max: 120 * 24 }), { minLength: 2, maxLength: 12 }),
        (kind, endDay, grace, cancel, hours) => {
          const end = new Date(Date.UTC(2026, 0, 1) + endDay * DAY).toISOString();
          const s =
            kind === 'trial'
              ? trial(end)
              : paid(end, { graceDays: grace, cancelAtPeriodEnd: cancel });
          let last = -1;
          let wasReadOnly = false;
          for (const h of [...hours].sort((a, b) => a - b)) {
            const e = effectiveState(s, new Date(Date.UTC(2026, 0, 1) + h * 3_600_000));
            expect(order[e.status]).toBeGreaterThanOrEqual(last);
            if (wasReadOnly) expect(e.readOnly).toBe(true); // once read-only, stays read-only until someone pays
            last = order[e.status];
            wasReadOnly = e.readOnly;
          }
        },
      ),
      { numRuns: 400 },
    );
  });
});

describe('changing plan (PRD BILL-010, full-period rules)', () => {
  const low = { monthly: 1_500_000n, yearly: 15_000_000n };
  const high = { monthly: 2_500_000n, yearly: 25_000_000n };
  const cur = (prices = low, period: Period = 'monthly', sameVersion = false) => ({
    prices,
    period,
    sameVersion,
  });

  it('the first payment is the full price for the chosen period', () => {
    expect(planChange(null, { prices: high, period: 'yearly' })).toEqual({
      kind: 'initial',
      amount: 25_000_000n,
      atRenewal: false,
    });
    expect(planChange(null, { prices: high, period: 'monthly' }).amount).toBe(2_500_000n);
  });
  it('an upgrade charges the difference, immediately', () => {
    expect(planChange(cur(), { prices: high, period: 'monthly' })).toEqual({
      kind: 'upgrade',
      amount: 1_000_000n,
      atRenewal: false,
    });
    expect(planChange(cur(low, 'yearly'), { prices: high, period: 'yearly' }).amount).toBe(
      10_000_000n,
    );
  });
  it('a downgrade is free and waits for renewal', () => {
    expect(planChange(cur(high), { prices: low, period: 'monthly' })).toEqual({
      kind: 'downgrade',
      amount: 0n,
      atRenewal: true,
    });
  });
  it('monthly to yearly charges the full year now; yearly to monthly waits for renewal', () => {
    expect(planChange(cur(low, 'monthly'), { prices: low, period: 'yearly' })).toEqual({
      kind: 'period_change',
      amount: 15_000_000n,
      atRenewal: false,
    });
    expect(planChange(cur(low, 'yearly'), { prices: low, period: 'monthly' })).toEqual({
      kind: 'downgrade',
      amount: 0n,
      atRenewal: true,
    });
  });
  it('choosing what you already have changes nothing', () => {
    expect(planChange(cur(low, 'monthly', true), { prices: low, period: 'monthly' }).kind).toBe(
      'same',
    );
  });
  it('a price-equal switch to a different plan is an immediate, free upgrade', () => {
    expect(planChange(cur(low), { prices: low, period: 'monthly' })).toEqual({
      kind: 'upgrade',
      amount: 0n,
      atRenewal: false,
    });
  });
  it('property: you are never charged a negative amount, and an upgrade costs exactly the price gap', () => {
    const price = fc.bigInt({ min: 0n, max: 10n ** 12n });
    fc.assert(
      fc.property(
        price,
        price,
        price,
        price,
        fc.constantFrom<Period>('monthly', 'yearly'),
        (a, b, c, e, period) => {
          const r = planChange(cur({ monthly: a, yearly: b }, period), {
            prices: { monthly: c, yearly: e },
            period,
          });
          expect(r.amount).toBeGreaterThanOrEqual(0n);
          if (r.kind === 'upgrade')
            expect(r.amount).toBe((period === 'monthly' ? c : e) - (period === 'monthly' ? a : b));
          if (r.atRenewal) expect(r.amount).toBe(0n);
        },
      ),
    );
  });
});

describe('reminders (PRD BILL-008)', () => {
  const end = d('2026-11-21T10:00:00Z');
  const at = (days: number) => new Date(end.getTime() - days * DAY);
  it.each([
    [20, null],
    [14, 'before_14'],
    [10, 'before_14'],
    [7, 'before_7'],
    [5, 'before_7'],
    [3, 'before_3'],
    [2, 'before_3'],
    [1, 'before_1'],
    [0.5, 'before_1'],
    [-0.2, null],
    [-1, 'after_1'],
    [-3, 'after_1'],
    [-7, 'after_7'],
    [-30, 'after_7'],
  ])('%s days before the end -> %s', (days, expected) => {
    expect(reminderKind(at(days as number), end)).toBe(expected);
  });
  it('a late-starting job sends one message for where things stand, not a burst', () => {
    expect(reminderKind(at(2), end)).toBe('before_3'); // not 14, 7 and 3 together
  });
});
