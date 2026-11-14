import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../../common/domain-error.js';
import {
  ATTENTION,
  BASE_CTE,
  type CompanyFilters,
  filterSql,
  type Lifecycle,
} from './company-filters.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { type PTx, PlatformDbService } from './platform-db.service.js';
import type { StaffProfile } from './platform-auth.service.js';
import { permissionsOf, need, staffCan } from './staff-permissions.js';

export interface ActivityQuery {
  limit: number;
  offset: number;
  search?: string;
  category?: string;
  status?: string;
  from?: string;
  to?: string;
}
/** Text for a LIKE pattern with its own wildcards made literal. */
const like = (t: string) => t.replace(/[\\%_]/g, (c) => '\\' + c);
const iso = (d: unknown): string | null => (d ? (d as Date).toISOString() : null);
const clip = (s: unknown, n: number): string | null =>
  typeof s === 'string' ? s.slice(0, n) : null;

/** The yes/no signals about one business, worked out in the database with the same wording the filters use. */
const SIGNALS = `
  (lifecycle = 'trialing' AND trial_ends_at <= now() + interval '7 days') AS sig_trial_ending,
  (invoices = 0 AND created_at < now() - interval '3 days' AND lifecycle IN ('trialing', 'active')) AS sig_stalled,
  (COALESCE(owner_verified, false) = false) AS sig_unverified,
  (lifecycle IN ('trialing', 'active', 'past_due') AND ((last_active IS NULL AND created_at < now() - interval '7 days') OR last_active < now() - interval '30 days')) AS sig_inactive`;

export interface CompanyListRow {
  id: string;
  name: string;
  /** Whether staff have suspended or closed the business: active, suspended or closed. */
  status: string;
  /** Where the subscription stands today: trialing, active, past_due, expired, cancelled, or none. */
  subscription: string;
  /** Suspended or closed if staff did that; otherwise the same as subscription. */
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

export interface CompanyCounts {
  all: number;
  trialEnding: number;
  overdue: number;
  expired: number;
  suspended: number;
}

const toRow = (x: Record<string, unknown>): CompanyListRow => ({
  id: x.id as string,
  name: x.name as string,
  status: x.tenant_status as string,
  subscription: x.effective as string,
  lifecycle: x.lifecycle as Lifecycle,
  statusReason: (x.status_reason as string | null) ?? null,
  state: (x.state as string | null) ?? null,
  createdAt: iso(x.created_at)!,
  plan: (x.plan_name as string | null) ?? null,
  planKey: (x.plan_key as string | null) ?? null,
  trialEndsAt: iso(x.trial_ends_at),
  people: x.people as number,
  ownerEmail: (x.owner_email as string | null) ?? null,
  ownerPhone: (x.owner_phone as string | null) ?? null,
  lastActiveAt: iso(x.last_active),
  invoices: x.invoices as number,
  referralCode: (x.referral_code as string | null) ?? null,
  tags: (x.tags as string[]) ?? [],
  assignee: x.assignee_id
    ? { id: x.assignee_id as string, name: (x.assignee_name as string) ?? '' }
    : null,
  signals: {
    trialEnding: x.sig_trial_ending === true,
    stalled: x.sig_stalled === true,
    unverified: x.sig_unverified === true,
    inactive: x.sig_inactive === true,
  },
});

/** A value for a spreadsheet. Text that begins with = + - or @ would be run as a formula by Excel, so it is made plain text. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const EXPORT_MAX = 10_000;

/**
 * Read-only views across every business: the list with its filters and counts, the export, and one business in full. What a person
 * sees of one business depends on their role, and opening one is written to the staff record.
 */
@Injectable()
export class PlatformCompaniesService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  async list(
    f: CompanyFilters,
    page: { limit: number; offset: number },
  ): Promise<{ companies: CompanyListRow[]; total: number; more: boolean; counts: CompanyCounts }> {
    const { where, order, params } = filterSql(f);
    return this.db.tx(async (tx) => {
      const n = params.length;
      const rows = await tx.query(
        `${BASE_CTE} SELECT *, ${SIGNALS} FROM base ${where} ORDER BY ${order} LIMIT $${n + 1} OFFSET $${n + 2}`,
        [...params, page.limit + 1, page.offset],
      );
      const total = Number(
        (await tx.query(`${BASE_CTE} SELECT count(*) AS n FROM base ${where}`, params)).rows[0].n,
      );
      return {
        companies: rows.rows.slice(0, page.limit).map(toRow),
        total,
        more: rows.rows.length > page.limit,
        counts: await this.counts(tx),
      };
    });
  }

  /** The numbers on the tabs. Always for the whole platform, whatever filter is on, so the tabs do not shift as you click. */
  private async counts(tx: PTx): Promise<CompanyCounts> {
    const r = (
      await tx.query(
        `${BASE_CTE} SELECT count(*)::int AS "all",
           count(*) FILTER (WHERE lifecycle = 'trialing' AND trial_ends_at <= now() + interval '7 days')::int AS trial_ending,
           count(*) FILTER (WHERE lifecycle = 'past_due')::int AS overdue,
           count(*) FILTER (WHERE lifecycle = 'expired')::int AS expired,
           count(*) FILTER (WHERE lifecycle = 'suspended')::int AS suspended
         FROM base`,
      )
    ).rows[0];
    return {
      all: r.all,
      trialEnding: r.trial_ending,
      overdue: r.overdue,
      expired: r.expired,
      suspended: r.suspended,
    };
  }

  /** The choices the filter bar offers. */
  async facets() {
    return this.db.tx(async (tx) => {
      const [plans, states, tags, staff] = await Promise.all([
        tx.query(`SELECT key, name FROM plans WHERE is_active ORDER BY sort_order, name`),
        tx.query(
          `SELECT DISTINCT state FROM tenants WHERE state IS NOT NULL AND state <> '' ORDER BY state`,
        ),
        tx.query(`SELECT tag, count(*)::int AS n FROM company_tags GROUP BY tag ORDER BY tag`),
        tx.query(`SELECT id, name, role FROM platform_users WHERE status = 'active' ORDER BY name`),
      ]);
      return {
        plans: plans.rows.map((x) => ({ key: x.key as string, name: x.name as string })),
        states: states.rows.map((x) => x.state as string),
        tags: tags.rows.map((x) => ({ tag: x.tag as string, count: x.n as number })),
        staff: staff.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          role: x.role as string,
        })),
      };
    });
  }

  /** The filtered list as a spreadsheet file, up to 10,000 rows. Written to the staff record, with the filters used. */
  async exportCsv(staff: StaffProfile, f: CompanyFilters, ip?: string): Promise<string> {
    const { where, order, params } = filterSql(f);
    return this.db.tx(async (tx) => {
      const r = await tx.query(
        `${BASE_CTE} SELECT * FROM base ${where} ORDER BY ${order} LIMIT ${EXPORT_MAX}`,
        params,
      );
      await this.audit.record(tx, staff, {
        action: 'companies_exported',
        entityType: 'company',
        summary: `Exported ${r.rowCount} business${r.rowCount === 1 ? '' : 'es'} as a spreadsheet`,
        ip,
      });
      const head = [
        'Business',
        'State',
        'Owner e-mail',
        'Owner phone',
        'Plan',
        'Status',
        'Trial ends',
        'People',
        'Invoices issued',
        'Last active',
        'Joined',
        'Referral code',
        'Tags',
        'Looked after by',
      ];
      const day = (d: unknown) => (d ? (d as Date).toISOString().slice(0, 10) : '');
      const lines = r.rows.map((x) =>
        [
          x.name,
          x.state,
          x.owner_email,
          x.owner_phone,
          x.plan_name,
          x.lifecycle,
          day(x.trial_ends_at),
          x.people,
          x.invoices,
          day(x.last_active),
          day(x.created_at),
          x.referral_code,
          (x.tags as string[]).join('; '),
          x.assignee_name,
        ]
          .map(csvCell)
          .join(','),
      );
      return `\ufeff${[head.map(csvCell).join(','), ...lines].join('\r\n')}\r\n`;
    });
  }

  /** What needs a person's attention today, across the platform. */
  async alerts() {
    return this.db.tx(async (tx) => {
      const pick = async (cond: string, order: string) =>
        (
          await tx.query(
            `${BASE_CTE} SELECT id, name, owner_email, trial_ends_at, current_period_end FROM base WHERE ${cond} ORDER BY ${order} LIMIT 8`,
          )
        ).rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          ownerEmail: (x.owner_email as string | null) ?? null,
          endsAt: iso(x.trial_ends_at ?? x.current_period_end),
        }));
      const [trialEnding, overdue] = await Promise.all([
        pick(
          `lifecycle = 'trialing' AND trial_ends_at <= now() + interval '3 days'`,
          'trial_ends_at',
        ),
        pick(`lifecycle = 'past_due'`, 'current_period_end'),
      ]);
      const payments = (
        await tx.query(
          `SELECT event_type, status, note, received_at FROM payment_provider_events
            WHERE status IN ('failed', 'rejected') AND received_at > now() - interval '14 days'
            ORDER BY received_at DESC LIMIT 8`,
        )
      ).rows.map((x) => ({
        type: x.event_type as string,
        status: x.status as string,
        note: clip(x.note, 140),
        at: iso(x.received_at)!,
      }));
      const mismatches = (
        await tx.query(
          `SELECT a.tenant_id, t.name, a.summary, a.created_at FROM audit_log a JOIN tenants t ON t.id = a.tenant_id
            WHERE a.action = 'payment_mismatch' AND a.created_at > now() - interval '14 days' ORDER BY a.created_at DESC LIMIT 8`,
        )
      ).rows.map((x) => ({
        id: x.tenant_id as string,
        name: x.name as string,
        summary: clip(x.summary, 140),
        at: iso(x.created_at)!,
      }));
      const emails = (
        await tx.query(
          `SELECT e.tenant_id, t.name, count(*)::int AS n FROM email_log e JOIN tenants t ON t.id = e.tenant_id
            WHERE e.status IN ('failed', 'dead') AND e.created_at > now() - interval '7 days'
            GROUP BY e.tenant_id, t.name ORDER BY n DESC LIMIT 8`,
        )
      ).rows.map((x) => ({
        id: x.tenant_id as string,
        name: x.name as string,
        count: x.n as number,
      }));
      return { trialEnding, overdue, payments, mismatches, emails };
    });
  }

  /** One business in full. Each section is included only if the person's role may see it, and the opening is recorded. */
  async detail(staff: StaffProfile, id: string, ip?: string) {
    const can = (p: Parameters<typeof staffCan>[1]) => staffCan(staff.role, p);
    return this.db.tx(async (tx) => {
      const head = (
        await tx.query(`${BASE_CTE} SELECT *, ${SIGNALS} FROM base WHERE id = $1`, [id])
      ).rows[0];
      if (!head) throw new DomainError('NOT_FOUND', 404, 'That business was not found');
      const t = (
        await tx.query(
          `SELECT t.address, t.phone, t.email, t.category, t.country, t.plan_key, t.status_changed_at,
                  su.name AS status_changed_by
             FROM tenants t LEFT JOIN platform_users su ON su.id = t.status_changed_by WHERE t.id = $1`,
          [id],
        )
      ).rows[0];

      // staff reading customers' data is itself recorded (once per person, business and ten minutes)
      const recent = await tx.query(
        `SELECT 1 FROM platform_audit WHERE staff_id = $1 AND action = 'company_viewed' AND entity_id = $2 AND at > now() - interval '10 minutes' LIMIT 1`,
        [staff.id, id],
      );
      if (!recent.rowCount)
        await this.audit.record(tx, staff, {
          action: 'company_viewed',
          entityType: 'company',
          entityId: id,
          summary: `Opened ${head.name}`,
          ip,
        });

      const company = {
        ...toRow(head),
        address: (t?.address as string | null) ?? null,
        phone: (t?.phone as string | null) ?? null,
        email: (t?.email as string | null) ?? null,
        category: (t?.category as string | null) ?? null,
        country: (t?.country as string | null) ?? null,
        statusChangedAt: iso(t?.status_changed_at),
        statusChangedBy: (t?.status_changed_by as string | null) ?? null,
        ownerVerified: head.owner_verified === true,
      };

      const subscription = await this.subscription(tx, id);
      const [people, billing, activity, tools, approvals] = await Promise.all([
        can('companies:people') ? this.people(tx, id) : null,
        can('companies:billing') ? this.billing(tx, id) : null,
        can('companies:activity') ? this.activity(tx, id) : null,
        this.tools(tx, id),
        this.approvals(tx, id),
      ]);
      return {
        company,
        permissions: permissionsOf(staff.role),
        subscription,
        usage: subscription
          ? { seats: head.people as number, seatLimit: subscription.seatLimit }
          : null,
        people,
        billing,
        activity,
        tools,
        approvals,
      };
    });
  }

  private async subscription(tx: PTx, id: string) {
    const s = (
      await tx.query(
        `SELECT s.status, s.billing_period, s.trial_ends_at, s.current_period_start, s.current_period_end, s.grace_days,
                s.cancel_at_period_end, s.created_at, p.key AS plan_key, p.name AS plan_name, p.user_limit, p.modules,
                pv.monthly_price, pv.yearly_price, np.name AS pending_plan, s.pending_billing_period
           FROM subscriptions s JOIN plan_versions pv ON pv.id = s.plan_version_id JOIN plans p ON p.id = pv.plan_id
           LEFT JOIN plan_versions npv ON npv.id = s.pending_plan_version_id LEFT JOIN plans np ON np.id = npv.plan_id
          WHERE s.tenant_id = $1`,
        [id],
      )
    ).rows[0];
    if (!s) return null;
    return {
      storedStatus: s.status as string,
      billingPeriod: s.billing_period as string,
      trialEndsAt: iso(s.trial_ends_at),
      periodStart: iso(s.current_period_start),
      periodEnd: iso(s.current_period_end),
      graceDays: s.grace_days as number,
      cancelAtPeriodEnd: s.cancel_at_period_end as boolean,
      planKey: s.plan_key as string,
      planName: s.plan_name as string,
      seatLimit: (s.user_limit as number | null) ?? null,
      modules: s.modules as string[],
      monthlyPrice: String(s.monthly_price),
      yearlyPrice: String(s.yearly_price),
      pendingPlan: (s.pending_plan as string | null) ?? null,
      pendingPeriod: (s.pending_billing_period as string | null) ?? null,
    };
  }

  private async people(tx: PTx, id: string) {
    const r = await tx.query(
      `SELECT u.id, u.name, u.email, u.phone, ro.name AS role, ro.key AS role_key, tu.status, tu.last_used_at, tu.created_at,
              (u.totp_enabled_at IS NOT NULL) AS two_step, (u.email_verified_at IS NOT NULL) AS verified,
              (u.locked_until IS NOT NULL AND u.locked_until > now()) AS locked, (u.password_hash IS NULL) AS google_only
         FROM tenant_users tu JOIN users u ON u.id = tu.user_id JOIN roles ro ON ro.id = tu.role_id
        WHERE tu.tenant_id = $1 ORDER BY (ro.key = 'owner') DESC, tu.created_at`,
      [id],
    );
    const inv = await tx.query(
      `SELECT i.id, i.email, ro.name AS role, i.created_at, i.expires_at
         FROM invitations i JOIN roles ro ON ro.id = i.role_id
        WHERE i.tenant_id = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL ORDER BY i.created_at DESC`,
      [id],
    );
    return {
      members: r.rows.map((x) => ({
        userId: x.id as string,
        name: x.name as string,
        email: x.email as string,
        phone: (x.phone as string | null) ?? null,
        role: x.role as string,
        isOwner: x.role_key === 'owner',
        status: x.status as string,
        lastActiveAt: iso(x.last_used_at),
        joinedAt: iso(x.created_at)!,
        twoStep: x.two_step as boolean,
        emailConfirmed: x.verified as boolean,
        locked: x.locked as boolean,
        googleOnly: x.google_only as boolean,
      })),
      invitations: inv.rows.map((x) => ({
        id: x.id as string,
        email: x.email as string,
        role: x.role as string,
        sentAt: iso(x.created_at)!,
        expiresAt: iso(x.expires_at)!,
        expired: (x.expires_at as Date).getTime() < Date.now(),
      })),
    };
  }

  private async billing(tx: PTx, id: string) {
    const inv = await tx.query(
      `SELECT bi.id, bi.number, bi.kind, bi.billing_period, bi.total, bi.status, bi.created_at, bi.paid_at, p.name AS plan,
              bp.provider, bp.method, bp.provider_ref
         FROM billing_invoices bi JOIN plan_versions pv ON pv.id = bi.plan_version_id JOIN plans p ON p.id = pv.plan_id
         LEFT JOIN billing_payments bp ON bp.invoice_id = bi.id
        WHERE bi.tenant_id = $1 ORDER BY bi.created_at DESC LIMIT 20`,
      [id],
    );
    const t = (
      await tx.query(
        `SELECT COALESCE(sum(total) FILTER (WHERE status = 'paid'), 0)::text AS paid, count(*) FILTER (WHERE status = 'open')::int AS open
           FROM billing_invoices WHERE tenant_id = $1`,
        [id],
      )
    ).rows[0];
    return {
      totalPaid: t.paid as string,
      openInvoices: t.open as number,
      invoices: inv.rows.map((x) => ({
        id: x.id as string,
        number: x.number as string,
        kind: x.kind as string,
        plan: x.plan as string,
        period: x.billing_period as string,
        total: String(x.total),
        status: x.status as string,
        createdAt: iso(x.created_at)!,
        paidAt: iso(x.paid_at),
        provider: (x.provider as string | null) ?? null,
        method: (x.method as string | null) ?? null,
        reference: (x.provider_ref as string | null) ?? null,
      })),
    };
  }

  /** The first page of each list, for the business's page to open with. The Activity tab then pages and filters through activityPage. */
  private async activity(tx: PTx, id: string) {
    const [events, emails] = await Promise.all([
      this.eventRows(tx, id, { limit: 40, offset: 0 }),
      this.emailRows(tx, id, { limit: 25, offset: 0 }),
    ]);
    return { events: events.rows, emails: emails.rows };
  }

  private async eventRows(tx: PTx, id: string, q: ActivityQuery) {
    const params: unknown[] = [id];
    let where = 'a.tenant_id = $1';
    if (q.category) where += ` AND a.category = $${params.push(q.category)}`;
    if (q.search) {
      const p = params.push(`%${like(q.search)}%`);
      where += ` AND (a.summary ILIKE $${p} OR a.action ILIKE $${p} OR u.name ILIKE $${p})`;
    }
    if (q.from) where += ` AND a.created_at >= $${params.push(q.from)}::date`;
    if (q.to) where += ` AND a.created_at < ($${params.push(q.to)}::date + 1)`;
    const n = params.length;
    const r = await tx.query(
      `SELECT a.created_at, a.actor_type, a.actor_role, a.module, a.action, a.category, a.summary, u.name AS actor_name,
              count(*) OVER ()::int AS total
         FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id AND a.actor_type = 'tenant_user'
        WHERE ${where} ORDER BY a.created_at DESC LIMIT $${n + 1} OFFSET $${n + 2}`,
      [...params, q.limit, q.offset],
    );
    return {
      total: r.rows[0] ? (r.rows[0].total as number) : 0,
      rows: r.rows.map((x) => ({
        at: iso(x.created_at)!,
        who:
          (x.actor_name as string | null) ??
          (x.actor_type === 'system' ? 'System' : (x.actor_type as string)),
        role: (x.actor_role as string | null) ?? null,
        module: x.module as string,
        action: x.action as string,
        category: x.category as string,
        summary: clip(x.summary, 200),
      })),
    };
  }

  private async emailRows(tx: PTx, id: string, q: ActivityQuery) {
    const params: unknown[] = [id];
    let where = `(e.tenant_id = $1 OR lower(e.to_email) IN (
                SELECT lower(u.email) FROM tenant_users tu JOIN users u ON u.id = tu.user_id WHERE tu.tenant_id = $1))`;
    if (q.status) where += ` AND e.status = $${params.push(q.status)}`;
    if (q.search) {
      const p = params.push(`%${like(q.search)}%`);
      where += ` AND (e.subject ILIKE $${p} OR e.to_email ILIKE $${p} OR e.kind ILIKE $${p})`;
    }
    if (q.from) where += ` AND e.created_at >= $${params.push(q.from)}::date`;
    if (q.to) where += ` AND e.created_at < ($${params.push(q.to)}::date + 1)`;
    const n = params.length;
    const r = await tx.query(
      `SELECT e.kind, e.to_email, e.subject, e.status, e.attempts, e.created_at, e.sent_at, e.last_error, count(*) OVER ()::int AS total
         FROM email_log e WHERE ${where} ORDER BY e.created_at DESC LIMIT $${n + 1} OFFSET $${n + 2}`,
      [...params, q.limit, q.offset],
    );
    return {
      total: r.rows[0] ? (r.rows[0].total as number) : 0,
      rows: r.rows.map((x) => ({
        kind: x.kind as string,
        to: x.to_email as string,
        subject: clip(x.subject, 120),
        status: x.status as string,
        attempts: x.attempts as number,
        at: iso(x.created_at)!,
        sentAt: iso(x.sent_at),
        error: clip(x.last_error, 160),
      })),
    };
  }

  /** One page of one list (what happened, or e-mails), filtered. Needs the activity right, like the tab it feeds. */
  async activityPage(
    staff: StaffProfile,
    id: string,
    section: 'events' | 'emails',
    q: ActivityQuery,
  ) {
    need(staff, 'companies:activity');
    return this.db.tx(async (tx) => {
      const exists = (await tx.query(`SELECT 1 FROM tenants WHERE id = $1`, [id])).rows[0];
      if (!exists) throw new DomainError('NOT_FOUND', 404, 'That business was not found');
      const r =
        section === 'events' ? await this.eventRows(tx, id, q) : await this.emailRows(tx, id, q);
      return { rows: r.rows, total: r.total, more: q.offset + r.rows.length < r.total };
    });
  }

  private async tools(tx: PTx, id: string) {
    const [notes, tags, follow, assigned] = await Promise.all([
      tx.query(
        `SELECT id, staff_name, body, created_at FROM company_notes WHERE company_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [id],
      ),
      tx.query(`SELECT tag FROM company_tags WHERE company_id = $1 ORDER BY tag`, [id]),
      tx.query(
        `SELECT f.id, to_char(f.due_on, 'YYYY-MM-DD') AS due_on, f.note, f.done_at, f.assigned_to, au.name AS assigned_name, cu.name AS created_name
           FROM company_followups f LEFT JOIN platform_users au ON au.id = f.assigned_to LEFT JOIN platform_users cu ON cu.id = f.created_by
          WHERE f.company_id = $1 AND (f.done_at IS NULL OR f.done_at > now() - interval '30 days')
          ORDER BY (f.done_at IS NOT NULL), f.due_on LIMIT 30`,
        [id],
      ),
      tx.query(
        `SELECT ca.staff_id, pu.name FROM company_assignments ca JOIN platform_users pu ON pu.id = ca.staff_id WHERE ca.company_id = $1`,
        [id],
      ),
    ]);
    return {
      notes: notes.rows.map((x) => ({
        id: x.id as string,
        by: x.staff_name as string,
        body: x.body as string,
        at: iso(x.created_at)!,
      })),
      tags: tags.rows.map((x) => x.tag as string),
      followups: follow.rows.map((x) => ({
        id: x.id as string,
        dueOn: x.due_on as string,
        note: x.note as string,
        done: x.done_at !== null,
        assignedTo: x.assigned_to
          ? { id: x.assigned_to as string, name: (x.assigned_name as string) ?? '' }
          : null,
        createdBy: (x.created_name as string | null) ?? null,
      })),
      assignee: assigned.rows[0]
        ? { id: assigned.rows[0].staff_id as string, name: assigned.rows[0].name as string }
        : null,
    };
  }

  private async approvals(tx: PTx, id: string) {
    const r = await tx.query(
      `SELECT id, action, reason, requested_by_name, requested_at, expires_at, user_id
         FROM platform_approvals WHERE company_id = $1 AND status = 'pending' AND expires_at > now() ORDER BY requested_at DESC`,
      [id],
    );
    return r.rows.map((x) => ({
      id: x.id as string,
      action: x.action as string,
      reason: x.reason as string,
      requestedBy: x.requested_by_name as string,
      requestedAt: iso(x.requested_at)!,
      expiresAt: iso(x.expires_at)!,
      userId: (x.user_id as string | null) ?? null,
    }));
  }
}

export { ATTENTION };
