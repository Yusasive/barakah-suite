import type { Lifecycle } from './company-filters.js';

const DAY = 86_400_000;
/** A plan or trial further off than this has nothing to remind about yet. */
export const REMIND_WITHIN_DAYS = 30;

export interface ReminderFacts {
  company: string;
  owner: string;
  lifecycle: Lifecycle;
  plan: string | null;
  /** The trial's end on a trial, otherwise the end of the paid period. */
  endsAt: Date | null;
  graceDays: number;
  billingUrl: string;
  /** An optional line from the staff member, added before the sign-off. */
  note?: string;
}

export type Reminder = { subject: string; text: string } | { skip: string };

const dayOf = (d: Date) =>
  d.toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  });
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** The renewal reminder a staff member sends by hand: worded for where the business stands, or why it is skipped. */
export function renewalReminder(f: ReminderFacts, now: Date): Reminder {
  if (!f.endsAt) return { skip: 'has no plan or trial' };
  const left = Math.ceil((f.endsAt.getTime() - now.getTime()) / DAY);
  const plan = f.plan ? `the ${f.plan} plan` : 'your plan';
  let subject: string;
  let body: string;

  switch (f.lifecycle) {
    case 'trialing':
      if (left > REMIND_WITHIN_DAYS)
        return { skip: `trial ends in more than ${days(REMIND_WITHIN_DAYS)}` };
      subject = `Your Barakah Suite free trial ends in ${days(Math.max(left, 1))}`;
      body = `The free trial for ${f.company} ends on ${dayOf(f.endsAt)}. Choose a plan before then to keep working without interruption. Everything you have set up stays as it is.`;
      break;
    case 'active':
      if (left > REMIND_WITHIN_DAYS)
        return { skip: `plan runs for more than ${days(REMIND_WITHIN_DAYS)}` };
      subject = `Your Barakah Suite plan ends in ${days(Math.max(left, 1))}`;
      body = `${cap(plan)} for ${f.company} is paid until ${dayOf(f.endsAt)}. Renew before then so your team can keep working without interruption.`;
      break;
    case 'past_due': {
      const grace = new Date(f.endsAt.getTime() + f.graceDays * DAY);
      subject = 'Your Barakah Suite plan has ended: renew to avoid losing access';
      body = `${cap(plan)} for ${f.company} ended on ${dayOf(f.endsAt)}, and the business is view-only until it is renewed. Renew by ${dayOf(grace)} to keep your account from expiring.`;
      break;
    }
    case 'expired':
      subject = 'Your Barakah Suite plan has expired';
      body = `${cap(plan)} for ${f.company} expired on ${dayOf(f.endsAt)}, so the business is view-only. Choose a plan to pick up where you left off: nothing has been deleted.`;
      break;
    case 'cancelled':
      return { skip: 'the owner cancelled the plan' };
    case 'suspended':
      return { skip: 'the business is suspended' };
    case 'closed':
      return { skip: 'the business is closed' };
    default:
      return { skip: 'has no plan or trial' };
  }

  const note = f.note?.trim() ? `\n\n${f.note.trim()}` : '';
  return {
    subject,
    text: `Hello ${f.owner},\n\n${body}\n\nRenew here: ${f.billingUrl}${note}\n\nThe Barakah Suite team`,
  };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
