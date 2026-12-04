import { Inject, Injectable } from '@nestjs/common';
import { PlatformDbService } from './platform-db.service.js';

export interface Overview {
  tenants: number;
  users: number;

  newThisWeek: number;

  signupsByMonth: Array<{ month: string; count: number }>;

  subscriptions: Record<string, number>;

  trialsEndingSoon: number;

  revenue: { thisMonth: string; lastMonth: string };

  plans: Array<{ name: string; count: number }>;
  recentTenants: Array<{
    id: string;
    name: string;
    createdAt: string;
    status: string;
    plan: string | null;
    subscription: string | null;
  }>;

  enquiriesWaiting: number;
  totals: {
    employees: number;
    inventoryItems: number;
    documents: number;
    assets: number;
  };
  recentEnquiries: Array<{
    id: string;
    kind: string;
    name: string;
    business: string | null;
    createdAt: string;
    handled: boolean;
  }>;
}

const TZ = `'Africa/Lagos'`;

@Injectable()
export class PlatformOverviewService {
  constructor(@Inject(PlatformDbService) private readonly db: PlatformDbService) {}

  get(): Promise<Overview> {
    return this.db.tx(async (tx) => {
      const n = async (sql: string) => Number((await tx.query(sql)).rows[0].n);
      const bySub = (
        await tx.query(`SELECT status, count(*)::int AS n FROM subscriptions GROUP BY status`)
      ).rows as Array<{ status: string; n: number }>;
      const months = (
        await tx.query(
          `SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(c.n, 0)::int AS n
             FROM generate_series(
                    date_trunc('month', now() AT TIME ZONE ${TZ}) - interval '5 months',
                    date_trunc('month', now() AT TIME ZONE ${TZ}),
                    interval '1 month') AS m
             LEFT JOIN (SELECT date_trunc('month', created_at AT TIME ZONE ${TZ}) AS mo, count(*) AS n FROM tenants GROUP BY 1) c ON c.mo = m
            ORDER BY m`,
        )
      ).rows as Array<{ month: string; n: number }>;
      const rev = (
        await tx.query(
          `SELECT
             COALESCE(SUM(amount) FILTER (WHERE date_trunc('month', paid_at AT TIME ZONE ${TZ}) = date_trunc('month', now() AT TIME ZONE ${TZ})), 0)::text AS this_month,
             COALESCE(SUM(amount) FILTER (WHERE date_trunc('month', paid_at AT TIME ZONE ${TZ}) = date_trunc('month', now() AT TIME ZONE ${TZ}) - interval '1 month'), 0)::text AS last_month
           FROM billing_payments`,
        )
      ).rows[0] as { this_month: string; last_month: string };
      const plans = (
        await tx.query(
          `SELECT p.name, count(*)::int AS n
             FROM subscriptions s
             JOIN plan_versions pv ON pv.id = s.plan_version_id
             JOIN plans p ON p.id = pv.plan_id
            WHERE s.status IN ('trialing', 'active', 'past_due')
            GROUP BY p.name ORDER BY n DESC, p.name LIMIT 6`,
        )
      ).rows as Array<{ name: string; n: number }>;
      const tenants = (
        await tx.query(
          `SELECT t.id, t.name, t.status, t.created_at, s.status AS subscription, p.name AS plan
             FROM tenants t
             LEFT JOIN subscriptions s ON s.tenant_id = t.id
             LEFT JOIN plan_versions pv ON pv.id = s.plan_version_id
             LEFT JOIN plans p ON p.id = pv.plan_id
            ORDER BY t.created_at DESC LIMIT 5`,
        )
      ).rows as Array<{
        id: string;
        name: string;
        status: string;
        created_at: Date;
        subscription: string | null;
        plan: string | null;
      }>;
      const enquiries = (
        await tx.query(
          `SELECT id, kind, name, business, created_at, handled_at FROM enquiries ORDER BY created_at DESC LIMIT 5`,
        )
      ).rows as Array<{
        id: string;
        kind: string;
        name: string;
        business: string | null;
        created_at: Date;
        handled_at: Date | null;
      }>;

      return {
        tenants: await n(`SELECT count(*)::int AS n FROM tenants`),
        users: await n(`SELECT count(*)::int AS n FROM users`),
        newThisWeek: await n(
          `SELECT count(*)::int AS n FROM tenants WHERE created_at >= now() - interval '7 days'`,
        ),
        signupsByMonth: months.map((m) => ({ month: m.month, count: m.n })),
        subscriptions: Object.fromEntries(bySub.map((r) => [r.status, r.n])),
        trialsEndingSoon: await n(
          `SELECT count(*)::int AS n FROM subscriptions WHERE status='trialing' AND trial_ends_at >= now() AND trial_ends_at < now() + interval '7 days'`,
        ),
        revenue: { thisMonth: rev.this_month, lastMonth: rev.last_month },
        plans: plans.map((p) => ({ name: p.name, count: p.n })),
        recentTenants: tenants.map((t) => ({
          id: t.id,
          name: t.name,
          createdAt: t.created_at.toISOString(),
          status: t.status,
          plan: t.plan,
          subscription: t.subscription,
        })),
        enquiriesWaiting: await n(
          `SELECT count(*)::int AS n FROM enquiries WHERE handled_at IS NULL`,
        ),
        totals: {
          employees: await n(`SELECT count(*)::int AS n FROM employees`),
          inventoryItems: await n(`SELECT count(*)::int AS n FROM items`),
          documents: await n(`SELECT count(*)::int AS n FROM tenant_documents`),
          assets: await n(`SELECT count(*)::int AS n FROM fixed_assets`),
        },
        recentEnquiries: enquiries.map((e) => ({
          id: e.id,
          kind: e.kind,
          name: e.name,
          business: e.business,
          createdAt: e.created_at.toISOString(),
          handled: e.handled_at !== null,
        })),
      };
    });
  }
}
