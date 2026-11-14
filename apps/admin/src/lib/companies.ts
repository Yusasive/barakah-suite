import { formatNaira } from '@barakah/ui';

/** What a business is, in one word. Suspended and closed come from staff; the rest from where its subscription stands today. */
export type Lifecycle =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'expired'
  | 'cancelled'
  | 'none'
  | 'suspended'
  | 'closed';

export interface CompanyRow {
  id: string;
  name: string;
  status: string;
  subscription: string;
  lifecycle: Lifecycle;
  statusReason: string | null;
  state: string | null;
  createdAt: string;
  plan: string | null;
  planKey: string | null;
  trialEndsAt: string | null;
  people: number;
  ownerEmail: string | null;
  ownerPhone: string | null;
  lastActiveAt: string | null;
  invoices: number;
  referralCode: string | null;
  tags: string[];
  assignee: { id: string; name: string } | null;
  signals: { trialEnding: boolean; stalled: boolean; unverified: boolean; inactive: boolean };
}

export interface Counts {
  all: number;
  trialEnding: number;
  overdue: number;
  expired: number;
  suspended: number;
}

export interface Facets {
  plans: Array<{ key: string; name: string }>;
  states: string[];
  tags: Array<{ tag: string; count: number }>;
  staff: Array<{ id: string; name: string; role: string }>;
}

export interface Alerts {
  trialEnding: Array<{
    id: string;
    name: string;
    ownerEmail: string | null;
    endsAt: string | null;
  }>;
  overdue: Array<{ id: string; name: string; ownerEmail: string | null; endsAt: string | null }>;
  payments: Array<{ type: string; status: string; note: string | null; at: string }>;
  mismatches: Array<{ id: string; name: string; summary: string | null; at: string }>;
  emails: Array<{ id: string; name: string; count: number }>;
}

/** The filters on the list. They live in the address, so a link shows a colleague the same view. */
export const FILTER_KEYS = [
  'search',
  'status',
  'plan',
  'state',
  'attention',
  'tag',
  'assignee',
  'referral',
  'sort',
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type Filters = Partial<Record<FilterKey, string>>;

export const LIFECYCLE: Record<
  Lifecycle,
  { label: string; tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral' }
> = {
  active: { label: 'Paying', tone: 'success' },
  trialing: { label: 'On a trial', tone: 'info' },
  past_due: { label: 'Payment overdue', tone: 'warning' },
  expired: { label: 'Expired', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  none: { label: 'No plan', tone: 'neutral' },
  suspended: { label: 'Suspended', tone: 'danger' },
  closed: { label: 'Closed', tone: 'danger' },
};

export const ATTENTION_LABEL: Record<string, string> = {
  trial_ending: 'Trial ending within 7 days',
  stalled: 'No invoice issued yet',
  unverified: 'Owner has not confirmed their e-mail',
  inactive: 'Nobody has signed in for 30 days',
};

export const day = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('en-NG', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Africa/Lagos',
      })
    : '—';

export const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('en-NG', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Africa/Lagos',
      })
    : '—';

/** "3 days ago", "today", "in 5 days". Rounded to whole days: the exact hour is on hover where it matters. */
export function relative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const d = Math.round((new Date(iso).getTime() - now) / 86_400_000);
  if (d === 0) return 'today';
  const n = Math.abs(d);
  const unit = n === 1 ? 'day' : 'days';
  return d < 0 ? `${n} ${unit} ago` : `in ${n} ${unit}`;
}

export const naira = (kobo: string | null | undefined) => (kobo ? formatNaira(kobo) : '—');
