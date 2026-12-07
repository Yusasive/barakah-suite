import { describe, expect, it } from 'vitest';
import { renewalReminder, type ReminderFacts } from '../src/platform/admin/renewal-reminder.js';

const now = new Date('2026-12-07T09:00:00Z');
const inDays = (n: number) => new Date(now.getTime() + n * 86_400_000);
const base: ReminderFacts = {
  company: 'Muq Food',
  owner: 'Abdulkadir',
  lifecycle: 'active',
  plan: 'Growth Standard',
  endsAt: inDays(3),
  graceDays: 7,
  billingUrl: 'https://app.example.com/billing',
};

describe('renewal reminder written by staff', () => {
  it('tells an owner whose paid plan ends in a few days when it ends, with the renewal link', () => {
    const m = renewalReminder(base, now);
    expect(m).toMatchObject({ subject: 'Your Barakah Suite plan ends in 3 days' });
    if ('skip' in m) throw new Error('should send');
    expect(m.text).toContain('Hello Abdulkadir');
    expect(m.text).toContain('The Growth Standard plan for Muq Food is paid until');
    expect(m.text).toContain('https://app.example.com/billing');
  });

  it('words a trial, an overdue plan and an expired plan for where each stands', () => {
    expect(
      renewalReminder({ ...base, lifecycle: 'trialing', endsAt: inDays(1) }, now),
    ).toMatchObject({
      subject: 'Your Barakah Suite free trial ends in 1 day',
    });
    const overdue = renewalReminder({ ...base, lifecycle: 'past_due', endsAt: inDays(-2) }, now);
    expect(overdue).toMatchObject({ subject: expect.stringContaining('has ended') });
    if ('skip' in overdue) throw new Error('should send');
    expect(overdue.text).toContain('Renew by 12 December 2026'); // ended 5 Dec, 7 days of grace
    expect(
      renewalReminder({ ...base, lifecycle: 'expired', endsAt: inDays(-20) }, now),
    ).toMatchObject({
      subject: 'Your Barakah Suite plan has expired',
    });
  });

  it('adds the staff member’s own note', () => {
    const m = renewalReminder({ ...base, note: '  Call us on 0800 000 0000.  ' }, now);
    if ('skip' in m) throw new Error('should send');
    expect(m.text).toContain('\n\nCall us on 0800 000 0000.\n\nThe Barakah Suite team');
  });

  it('skips a business with nothing to renew yet, or one that cannot renew', () => {
    expect(renewalReminder({ ...base, endsAt: inDays(60) }, now)).toHaveProperty('skip');
    expect(renewalReminder({ ...base, endsAt: null }, now)).toHaveProperty('skip');
    for (const lifecycle of ['cancelled', 'suspended', 'closed', 'none'] as const)
      expect(renewalReminder({ ...base, lifecycle }, now)).toHaveProperty('skip');
  });
});
