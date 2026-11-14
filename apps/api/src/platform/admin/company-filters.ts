import { z } from 'zod';
import { likePattern } from '../../accounting/shared.js';

export const SORTS = ['newest', 'oldest', 'name', 'trial_ending', 'people', 'last_active'] as const;
/** What a business is, in one word: suspended or closed if staff did that, otherwise where its subscription stands today. */
export const LIFECYCLES = [
  'trialing',
  'active',
  'past_due',
  'expired',
  'cancelled',
  'none',
  'suspended',
  'closed',
] as const;
/** Things worth a look, each a plain yes or no about one business. */
export const ATTENTION = ['trial_ending', 'stalled', 'unverified', 'inactive'] as const;
export type Lifecycle = (typeof LIFECYCLES)[number];

export const companyFilters = z
  .object({
    search: z.string().trim().max(100).optional(),
    status: z.enum(LIFECYCLES).optional(),
    plan: z.string().trim().max(60).optional(),
    state: z.string().trim().max(60).optional(),
    attention: z.enum(ATTENTION).optional(),
    tag: z.string().trim().max(30).optional(),
    /** A staff member's id, or "none" for businesses nobody looks after. ("me" is turned into the caller's id before it gets here.) */
    assignee: z
      .string()
      .trim()
      .regex(/^(me|none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)
      .optional(),
    referral: z.string().trim().max(60).optional(),
    sort: z.enum(SORTS).default('newest'),
  })
  .strict();
export type CompanyFilters = z.infer<typeof companyFilters>;

/**
 * The subscription's state TODAY, worked out from its dates in the database. This is the same rule as effectiveState() in
 * billing/subscription.logic.ts (a test holds the two together), so a business that the app shows as "past due" is "past due" here.
 */
export const EFFECTIVE_SQL = `CASE
    WHEN s.id IS NULL THEN 'none'
    WHEN s.status = 'trialing' THEN CASE WHEN s.trial_ends_at IS NULL OR now() > s.trial_ends_at THEN 'expired' ELSE 'trialing' END
    WHEN s.status IN ('active', 'past_due') THEN
      CASE WHEN s.current_period_end IS NULL THEN 'expired'
           WHEN now() <= s.current_period_end THEN 'active'
           WHEN s.cancel_at_period_end THEN 'cancelled'
           WHEN now() <= s.current_period_end + make_interval(days => s.grace_days) THEN 'past_due'
           ELSE 'expired' END
    WHEN s.status = 'cancelled' THEN 'cancelled'
    ELSE 'expired'
  END`;

/** One row per business with everything the list filters, sorts and shows. Read-only. */
export const BASE_CTE = `WITH base AS (
  SELECT t.id, t.name, t.status AS tenant_status, t.status_reason, t.state, t.created_at, t.referral_code,
         p.key AS plan_key, p.name AS plan_name, s.status AS sub_status, s.trial_ends_at, s.current_period_end,
         ${EFFECTIVE_SQL} AS effective,
         CASE WHEN t.status <> 'active' THEN t.status ELSE ${EFFECTIVE_SQL} END AS lifecycle,
         (SELECT count(*)::int FROM tenant_users tu WHERE tu.tenant_id = t.id AND tu.status = 'active') AS people,
         (SELECT max(tu.last_used_at) FROM tenant_users tu WHERE tu.tenant_id = t.id) AS last_active,
         (SELECT count(*)::int FROM sales_invoices si WHERE si.tenant_id = t.id AND si.status = 'issued') AS invoices,
         o.email AS owner_email, o.phone AS owner_phone, o.verified AS owner_verified,
         COALESCE((SELECT array_agg(ct.tag ORDER BY ct.tag) FROM company_tags ct WHERE ct.company_id = t.id), '{}') AS tags,
         ca.staff_id AS assignee_id, pu.name AS assignee_name
    FROM tenants t
    LEFT JOIN subscriptions s ON s.tenant_id = t.id
    LEFT JOIN plan_versions pv ON pv.id = s.plan_version_id
    LEFT JOIN plans p ON p.id = pv.plan_id
    LEFT JOIN LATERAL (
      SELECT u.email, u.phone, (u.email_verified_at IS NOT NULL) AS verified
        FROM tenant_users tu JOIN users u ON u.id = tu.user_id JOIN roles ro ON ro.id = tu.role_id
       WHERE tu.tenant_id = t.id AND ro.key = 'owner' ORDER BY tu.created_at LIMIT 1
    ) o ON true
    LEFT JOIN company_assignments ca ON ca.company_id = t.id
    LEFT JOIN platform_users pu ON pu.id = ca.staff_id
)`;

const ATTENTION_SQL: Record<(typeof ATTENTION)[number], string> = {
  trial_ending: `lifecycle = 'trialing' AND trial_ends_at <= now() + interval '7 days'`,
  // signed up a few days ago and has not issued a single invoice: stuck in onboarding
  stalled: `invoices = 0 AND created_at < now() - interval '3 days' AND lifecycle IN ('trialing', 'active')`,
  unverified: `COALESCE(owner_verified, false) = false`,
  // nobody has signed in for a month (or never, a week after sign-up)
  inactive: `lifecycle IN ('trialing', 'active', 'past_due') AND ((last_active IS NULL AND created_at < now() - interval '7 days') OR last_active < now() - interval '30 days')`,
};
const ORDER_SQL: Record<(typeof SORTS)[number], string> = {
  newest: 'created_at DESC, id',
  oldest: 'created_at ASC, id',
  name: 'lower(name) ASC, id',
  trial_ending: `(lifecycle = 'trialing') DESC, trial_ends_at ASC NULLS LAST, created_at DESC, id`,
  people: 'people DESC, created_at DESC, id',
  last_active: 'last_active DESC NULLS LAST, created_at DESC, id',
};

/** The WHERE and ORDER BY for a set of filters, with every value passed as a parameter (nothing typed by a person goes into the SQL text). */
export function filterSql(
  f: CompanyFilters,
  firstParam = 1,
): { where: string; order: string; params: unknown[] } {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${firstParam + params.length - 1}`;
  };
  const w: string[] = [];
  const like = likePattern(f.search);
  if (like) {
    const x = p(like);
    w.push(
      `(name ILIKE ${x} OR owner_email ILIKE ${x} OR EXISTS (SELECT 1 FROM tenant_users tu JOIN users u ON u.id = tu.user_id WHERE tu.tenant_id = base.id AND u.email ILIKE ${x}))`,
    );
  }
  if (f.status) w.push(`lifecycle = ${p(f.status)}`);
  if (f.plan) w.push(`plan_key = ${p(f.plan)}`);
  if (f.state) w.push(`lower(state) = lower(${p(f.state)})`);
  if (f.tag) w.push(`${p(f.tag)} = ANY(tags)`);
  if (f.referral) w.push(`referral_code = ${p(f.referral)}`);
  if (f.assignee === 'none') w.push('assignee_id IS NULL');
  else if (f.assignee) w.push(`assignee_id = ${p(f.assignee)}::uuid`);
  if (f.attention) w.push(`(${ATTENTION_SQL[f.attention]})`);
  return {
    where: w.length ? `WHERE ${w.join(' AND ')}` : '',
    order: ORDER_SQL[f.sort],
    params,
  };
}
