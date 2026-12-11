import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { randomToken, sha256Hex } from '../../auth/crypto.js';
import { DomainError } from '../../common/domain-error.js';
import { type Env, ENV } from '../../config/env.js';
import { Logger } from '../../logger/logger.js';
import { MailService } from '../../notifications/email.service.js';
import { CompanyOperations } from './company-operations.js';
import type { StaffRole } from './create-staff.js';
import type { StaffProfile } from './platform-auth.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDbService, type PTx } from './platform-db.service.js';
import { csvCell } from '../../common/csv.js';
import { paged, pageSql, type Page } from './paging.js';

/** Who a broadcast reaches: every business not closed, narrowed by status and plan. Sending and the preview count share it. */
const BROADCAST_AUDIENCE = `FROM tenants t
           LEFT JOIN subscriptions s ON s.tenant_id = t.id
           LEFT JOIN plan_versions pv ON pv.id = s.plan_version_id
           LEFT JOIN plans p ON p.id = pv.plan_id
          WHERE t.status <> 'closed'
            AND ($1::text IS NULL OR t.status = $1 OR s.status = $1)
            AND ($2::text IS NULL OR p.key = $2)`;

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

/** a role staff can be given: one that exists on the Permissions page and is switched on */
async function assertAssignableRole(tx: PTx, role: string) {
  const r = await tx.query<{ is_active: boolean }>(
    `SELECT is_active FROM platform_roles WHERE key = $1`,
    [role],
  );
  if (!r.rows[0])
    throw fail('UNKNOWN_ROLE', 400, 'That role does not exist. Pick one from the list.');
  if (!r.rows[0].is_active)
    throw fail(
      'ROLE_INACTIVE',
      400,
      'That role is switched off. Switch it on in Permissions first.',
    );
}
/** How long a staff invitation link works. */
export const STAFF_INVITE_HOURS = 72;

function monthRangeUtc(year: number, month: number): { fromIso: string; toIso: string } {
  const from = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
  const to = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  return { fromIso: from.toISOString(), toIso: to.toISOString() };
}

@Injectable()
export class PlatformOpsService {
  private readonly adminUrl: string;

  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(CompanyOperations) private readonly ops: CompanyOperations,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(Logger) private readonly log: Logger,
    @Inject(ENV) env: Env,
  ) {
    this.adminUrl = env.ADMIN_BASE_URL.replace(/\/$/, '');
  }

  async listPlans() {
    return this.db.tx(async (tx) => {
      const plansRes = await tx.query<{
        id: string;
        key: string;
        name: string;
        tier: string;
        description: string | null;
        user_limit: number | null;
        modules: string[];
        features: Record<string, unknown>;
        is_active: boolean;
        sort_order: number;
        created_at: string;
      }>(
        `SELECT id, key, name, tier, description, user_limit, modules, features, is_active, sort_order, created_at::text
           FROM plans
          ORDER BY sort_order ASC, created_at ASC`,
      );

      const versionsRes = await tx.query<{
        id: string;
        plan_id: string;
        version: number;
        monthly_price: string;
        yearly_price: string;
        partner_monthly_price: string;
        partner_yearly_price: string;
        is_current: boolean;
        created_at: string;
        subscribers: number;
      }>(
        `SELECT pv.id, pv.plan_id, pv.version,
                pv.monthly_price::text, pv.yearly_price::text,
                pv.partner_monthly_price::text, pv.partner_yearly_price::text,
                pv.is_current, pv.created_at::text,
                COUNT(s.id) FILTER (WHERE s.status IN ('trialing','active','past_due'))::int AS subscribers
           FROM plan_versions pv
           LEFT JOIN subscriptions s ON s.plan_version_id = pv.id
          GROUP BY pv.id
          ORDER BY pv.plan_id, pv.version DESC`,
      );

      const byPlan = new Map<string, typeof versionsRes.rows>();
      for (const v of versionsRes.rows) {
        const list = byPlan.get(v.plan_id) ?? [];
        list.push(v);
        byPlan.set(v.plan_id, list);
      }

      return {
        plans: plansRes.rows.map((p) => {
          const versions = (byPlan.get(p.id) ?? []).map((v) => ({
            id: v.id,
            version: v.version,
            monthlyPriceKobo: v.monthly_price,
            yearlyPriceKobo: v.yearly_price,
            partnerMonthlyPriceKobo: v.partner_monthly_price,
            partnerYearlyPriceKobo: v.partner_yearly_price,
            isCurrent: v.is_current,
            subscribers: v.subscribers,
            createdAt: v.created_at,
          }));
          const currentVersion = versions.find((v) => v.isCurrent) ?? versions[0] ?? null;
          const totalSubscribers = versions.reduce((acc, v) => acc + v.subscribers, 0);
          return {
            id: p.id,
            key: p.key,
            name: p.name,
            tier: p.tier,
            description: p.description,
            userLimit: p.user_limit,
            modules: p.modules,
            features: p.features,
            isActive: p.is_active,
            sortOrder: p.sort_order,
            createdAt: p.created_at,
            totalSubscribers,
            currentVersion,
            versions,
          };
        }),
      };
    });
  }

  async createPlan(
    staff: StaffProfile,
    input: {
      key: string;
      name: string;
      tier: 'starter' | 'growth' | 'enterprise' | 'foundation';
      description?: string | null;
      userLimit?: number | null;
      modules: string[];
      features?: Record<string, unknown>;
      isActive?: boolean;
      sortOrder?: number;
      monthlyPriceKobo: number;
      yearlyPriceKobo: number;
      partnerMonthlyPriceKobo: number;
      partnerYearlyPriceKobo: number;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const planId = randomUUID();
      const versionId = randomUUID();
      try {
        await tx.query(
          `INSERT INTO plans (id, key, name, tier, description, user_limit, modules, features, is_active, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8::jsonb, $9, $10)`,
          [
            planId,
            input.key.trim().toLowerCase(),
            input.name.trim(),
            input.tier,
            input.description?.trim() || null,
            input.userLimit ?? null,
            input.modules,
            JSON.stringify(input.features ?? {}),
            input.isActive ?? true,
            input.sortOrder ?? 0,
          ],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw fail('CONFLICT', 409, `A plan with key "${input.key}" already exists.`);
        }
        throw e;
      }

      await tx.query(
        `INSERT INTO plan_versions (
           id, plan_id, version, monthly_price, yearly_price, partner_monthly_price, partner_yearly_price, is_current
         ) VALUES ($1, $2, 1, $3::bigint, $4::bigint, $5::bigint, $6::bigint, true)`,
        [
          versionId,
          planId,
          input.monthlyPriceKobo,
          input.yearlyPriceKobo,
          input.partnerMonthlyPriceKobo,
          input.partnerYearlyPriceKobo,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'plan.created',
        entityType: 'plan',
        entityId: planId,
        summary: `Created plan ${input.key} (${input.name}) with v1 pricing.`,
        ip,
      });

      return { id: planId, versionId, key: input.key.trim().toLowerCase() };
    });
  }

  async updatePlan(
    staff: StaffProfile,
    planId: string,
    input: {
      name?: string;
      description?: string | null;
      userLimit?: number | null;
      modules?: string[];
      features?: Record<string, unknown>;
      isActive?: boolean;
      sortOrder?: number;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const existing = await tx.query<{ id: string; key: string }>(
        `SELECT id, key FROM plans WHERE id = $1 FOR UPDATE`,
        [planId],
      );
      const row = existing.rows[0];
      if (!row) throw fail('NOT_FOUND', 404, 'Plan not found.');

      await tx.query(
        `UPDATE plans
            SET name = COALESCE($2, name),
                description = CASE WHEN $3::boolean THEN $4 ELSE description END,
                user_limit = CASE WHEN $5::boolean THEN $6::integer ELSE user_limit END,
                modules = COALESCE($7::text[], modules),
                features = COALESCE($8::jsonb, features),
                is_active = COALESCE($9::boolean, is_active),
                sort_order = COALESCE($10::integer, sort_order)
          WHERE id = $1`,
        [
          planId,
          input.name?.trim() ?? null,
          input.description !== undefined,
          input.description ?? null,
          input.userLimit !== undefined,
          input.userLimit ?? null,
          input.modules ?? null,
          input.features !== undefined ? JSON.stringify(input.features) : null,
          input.isActive ?? null,
          input.sortOrder ?? null,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'plan.updated',
        entityType: 'plan',
        entityId: planId,
        summary: `Updated plan ${row.key}.`,
        ip,
      });

      return { id: planId, updated: true };
    });
  }

  async publishPlanVersion(
    staff: StaffProfile,
    planId: string,
    input: {
      monthlyPriceKobo: number;
      yearlyPriceKobo: number;
      partnerMonthlyPriceKobo: number;
      partnerYearlyPriceKobo: number;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const planRes = await tx.query<{ id: string; key: string }>(
        `SELECT id, key FROM plans WHERE id = $1 FOR UPDATE`,
        [planId],
      );
      const plan = planRes.rows[0];
      if (!plan) throw fail('NOT_FOUND', 404, 'Plan not found.');

      const maxRes = await tx.query<{ max_ver: number }>(
        `SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM plan_versions WHERE plan_id = $1`,
        [planId],
      );
      const nextVersion = (maxRes.rows[0]?.max_ver ?? 0) + 1;

      await tx.query(
        `UPDATE plan_versions SET is_current = false WHERE plan_id = $1 AND is_current = true`,
        [planId],
      );

      const versionId = randomUUID();
      await tx.query(
        `INSERT INTO plan_versions (
           id, plan_id, version, monthly_price, yearly_price, partner_monthly_price, partner_yearly_price, is_current
         ) VALUES ($1, $2, $3, $4::bigint, $5::bigint, $6::bigint, $7::bigint, true)`,
        [
          versionId,
          planId,
          nextVersion,
          input.monthlyPriceKobo,
          input.yearlyPriceKobo,
          input.partnerMonthlyPriceKobo,
          input.partnerYearlyPriceKobo,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'plan.version_published',
        entityType: 'plan_version',
        entityId: versionId,
        summary: `Published v${nextVersion} pricing for ${plan.key} (monthly=${input.monthlyPriceKobo} kobo). Existing subscribers retain prior version.`,
        ip,
      });

      return { id: versionId, planId, version: nextVersion };
    });
  }

  private async querySettlementPeriod(
    tx: Parameters<Parameters<PlatformDbService['tx']>[0]>[0],
    year: number,
    month: number,
  ) {
    const { fromIso, toIso } = monthRangeUtc(year, month);

    const rowsRes = await tx.query<{
      settlement_id: string;
      tenant_id: string;
      company_name: string;
      invoice_number: string | null;
      billing_period: string | null;
      kind: string | null;
      plan_key: string;
      plan_version: number;
      expected_monthly: string;
      expected_yearly: string;
      amount_paid: string;
      commission_kobo: string;
      partner_id: string | null;
      partner_name: string | null;
      partner_bps: number | null;
      referral_code: string | null;
      paid_at: string;
      provider: string | null;
      method: string | null;
    }>(
      `SELECT s.id AS settlement_id, s.tenant_id, t.name AS company_name,
              bi.number AS invoice_number, bi.billing_period, bi.kind,
              pl.key AS plan_key, pv.version AS plan_version,
              pv.monthly_price::text AS expected_monthly,
              pv.yearly_price::text AS expected_yearly,
              s.amount_paid::text,
              COALESCE((
                SELECT SUM(ac.commission_amount_kobo)
                  FROM agent_commissions ac
                 WHERE ac.payment_id = s.payment_id AND ac.status <> 'reversed'
              ), 0)::text AS commission_kobo,
              pa.id AS partner_id,
              pa.name AS partner_name,
              pa.commission_bps AS partner_bps,
              COALESCE(s.referral_code, t.referral_code) AS referral_code,
              COALESCE(bp.paid_at, s.created_at)::text AS paid_at,
              bp.provider, bp.method
         FROM settlements s
         JOIN tenants t ON t.id = s.tenant_id
         JOIN billing_payments bp ON bp.id = s.payment_id
         LEFT JOIN billing_invoices bi ON bi.id = bp.invoice_id
         JOIN plan_versions pv ON pv.id = s.plan_version_id
         JOIN plans pl ON pl.id = pv.plan_id
         LEFT JOIN platform_agents pa
           ON UPPER(pa.referral_code) = UPPER(COALESCE(s.referral_code, t.referral_code, ''))
        WHERE COALESCE(bp.paid_at, s.created_at) >= $1::timestamptz
          AND COALESCE(bp.paid_at, s.created_at) < $2::timestamptz
        ORDER BY COALESCE(bp.paid_at, s.created_at) DESC`,
      [fromIso, toIso],
    );

    let gross = 0n;
    let partner = 0n;
    let net = 0n;
    const anomalies: Array<{ settlementId: string; invoiceNumber: string | null; reason: string }> =
      [];

    const rows = rowsRes.rows.map((r) => {
      const paid = BigInt(r.amount_paid);
      // Pull actual partner commission accrued for this payment; if a referred payment predates
      // auto-accrual, derive from the linked partner profile's commission_bps. Non-referred payments = 0.
      const recordedComm = BigInt(r.commission_kobo);
      const part =
        recordedComm > 0n
          ? recordedComm
          : r.partner_id && r.partner_bps
            ? (paid * BigInt(r.partner_bps) + 5000n) / 10000n
            : 0n;
      const netAmt = paid > part ? paid - part : 0n;
      gross += paid;
      partner += part;
      net += netAmt;

      let integrityOk = true;
      if (part + netAmt !== paid) {
        integrityOk = false;
        anomalies.push({
          settlementId: r.settlement_id,
          invoiceNumber: r.invoice_number,
          reason: `Split mismatch: partner commission (${part}) + net (${netAmt}) != paid (${paid})`,
        });
      }
      if (r.kind && ['initial', 'renewal', 'period_change'].includes(r.kind)) {
        const expected =
          r.billing_period === 'yearly' ? BigInt(r.expected_yearly) : BigInt(r.expected_monthly);
        if (paid !== expected && paid > 0n) {
          integrityOk = false;
          anomalies.push({
            settlementId: r.settlement_id,
            invoiceNumber: r.invoice_number,
            reason: `Price integrity variance: paid ${paid} kobo vs catalog ${expected} kobo (${r.plan_key} v${r.plan_version})`,
          });
        }
      }

      return {
        settlementId: r.settlement_id,
        tenantId: r.tenant_id,
        companyName: r.company_name,
        invoiceNumber: r.invoice_number,
        billingPeriod: r.billing_period,
        kind: r.kind,
        planKey: r.plan_key,
        planVersion: r.plan_version,
        amountPaidKobo: r.amount_paid,
        partnerAmountKobo: part.toString(),
        netAmountKobo: netAmt.toString(),
        partnerId: r.partner_id,
        partnerName: r.partner_name,
        referralCode: r.referral_code,
        paidAt: r.paid_at,
        provider: r.provider,
        method: r.method,
        integrityOk,
      };
    });

    const batchRes = await tx.query<{
      id: string;
      status: string;
      notes: string | null;
      approved_at: string | null;
      approved_by_name: string | null;
    }>(
      `SELECT sb.id, sb.status, sb.notes, sb.approved_at::text, pu.name AS approved_by_name
         FROM settlement_batches sb
         LEFT JOIN platform_users pu ON pu.id = sb.approved_by
        WHERE sb.period_year = $1 AND sb.period_month = $2`,
      [year, month],
    );

    return {
      period: { year, month },
      batch: batchRes.rows[0]
        ? {
            id: batchRes.rows[0].id,
            status: batchRes.rows[0].status,
            notes: batchRes.rows[0].notes,
            approvedAt: batchRes.rows[0].approved_at,
            approvedBy: batchRes.rows[0].approved_by_name,
          }
        : null,
      totals: {
        paymentCount: rows.length,
        grossAmountKobo: gross.toString(),
        partnerAmountKobo: partner.toString(),
        netAmountKobo: net.toString(),
        anomaliesCount: anomalies.length,
      },
      anomalies,
      rows,
    };
  }

  async getSettlements(year: number, month: number) {
    return this.db.tx((tx) => this.querySettlementPeriod(tx, year, month));
  }

  async approveSettlementBatch(
    staff: StaffProfile,
    input: { year: number; month: number; notes?: string },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const existing = await tx.query<{ id: string; status: string }>(
        `SELECT id, status FROM settlement_batches WHERE period_year = $1 AND period_month = $2 FOR UPDATE`,
        [input.year, input.month],
      );
      if (existing.rows[0]?.status === 'approved') {
        throw fail(
          'ALREADY_APPROVED',
          409,
          `Settlement batch for ${input.year}-${String(input.month).padStart(2, '0')} is already approved and locked.`,
        );
      }

      const report = await this.querySettlementPeriod(tx, input.year, input.month);
      const res = await tx.query<{ id: string; approved_at: string }>(
        `INSERT INTO settlement_batches (
           period_year, period_month, gross_amount_kobo, partner_amount_kobo, net_amount_kobo,
           payment_count, anomalies_count, status, notes, approved_by, approved_at
         ) VALUES ($1, $2, $3::bigint, $4::bigint, $5::bigint, $6, $7, 'approved', $8, $9, now())
         ON CONFLICT (period_year, period_month) DO UPDATE
           SET gross_amount_kobo = EXCLUDED.gross_amount_kobo,
               partner_amount_kobo = EXCLUDED.partner_amount_kobo,
               net_amount_kobo = EXCLUDED.net_amount_kobo,
               payment_count = EXCLUDED.payment_count,
               anomalies_count = EXCLUDED.anomalies_count,
               status = 'approved',
               notes = EXCLUDED.notes,
               approved_by = EXCLUDED.approved_by,
               approved_at = now()
         RETURNING id, approved_at::text`,
        [
          input.year,
          input.month,
          report.totals.grossAmountKobo,
          report.totals.partnerAmountKobo,
          report.totals.netAmountKobo,
          report.totals.paymentCount,
          report.totals.anomaliesCount,
          input.notes?.trim() || null,
          staff.id,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'finance.settlement_approved',
        entityType: 'settlement_batch',
        entityId: res.rows[0]!.id,
        summary: `Approved settlement batch ${input.year}-${String(input.month).padStart(2, '0')} (gross=${report.totals.grossAmountKobo}, partner=${report.totals.partnerAmountKobo}, net=${report.totals.netAmountKobo}).`,
        ip,
      });

      return {
        id: res.rows[0]!.id,
        year: input.year,
        month: input.month,
        status: 'approved',
        approvedAt: res.rows[0]!.approved_at,
        totals: report.totals,
      };
    });
  }

  async exportSettlementsCsv(staff: StaffProfile, year: number, month: number, ip?: string) {
    return this.db.tx(async (tx) => {
      const report = await this.querySettlementPeriod(tx, year, month);
      await this.audit.record(tx, staff, {
        action: 'finance.settlement_exported',
        entityType: 'settlement_batch',
        summary: `Exported settlement CSV for ${year}-${String(month).padStart(2, '0')} (${report.rows.length} rows).`,
        ip,
      });

      const header = [
        'Settlement ID',
        'Company',
        'Invoice',
        'Plan',
        'Version',
        'Billing Period',
        'Paid (kobo)',
        'Partner Share (kobo)',
        'Net (kobo)',
        'Referral Code',
        'Paid At',
        'Integrity OK',
      ].join(',');

      const lines = report.rows.map((r) =>
        [
          csvCell(r.settlementId),
          csvCell(r.companyName),
          csvCell(r.invoiceNumber),
          csvCell(r.planKey),
          csvCell(r.planVersion),
          csvCell(r.billingPeriod),
          csvCell(r.amountPaidKobo),
          csvCell(r.partnerAmountKobo),
          csvCell(r.netAmountKobo),
          csvCell(r.referralCode),
          csvCell(r.paidAt),
          csvCell(r.integrityOk ? 'yes' : 'no'),
        ].join(','),
      );
      return [header, ...lines].join('\n');
    });
  }

  async getCompanyFinanceSummary(staff: StaffProfile, tenantId: string, ip?: string) {
    return this.db.tx(async (tx) => {
      const tenantRes = await tx.query<{ id: string; name: string; status: string }>(
        `SELECT id, name, status FROM tenants WHERE id = $1`,
        [tenantId],
      );
      const company = tenantRes.rows[0];
      if (!company) throw fail('NOT_FOUND', 404, 'Company not found.');

      const subRes = await tx.query<{
        status: string;
        billing_period: string;
        plan_key: string;
        plan_name: string;
        version: number;
      }>(
        `SELECT s.status, s.billing_period, p.key AS plan_key, p.name AS plan_name, pv.version
           FROM subscriptions s
           JOIN plan_versions pv ON pv.id = s.plan_version_id
           JOIN plans p ON p.id = pv.plan_id
          WHERE s.tenant_id = $1`,
        [tenantId],
      );

      const totalsRes = await tx.query<{
        invoice_count: number;
        paid_invoice_count: number;
        total_paid_kobo: string;
        partner_share_kobo: string;
      }>(
        `SELECT (SELECT COUNT(*)::int FROM billing_invoices WHERE tenant_id = $1) AS invoice_count,
                (SELECT COUNT(*)::int FROM billing_invoices WHERE tenant_id = $1 AND status = 'paid') AS paid_invoice_count,
                COALESCE((SELECT SUM(amount_paid) FROM settlements WHERE tenant_id = $1), 0)::text AS total_paid_kobo,
                COALESCE((SELECT SUM(commission_amount_kobo) FROM agent_commissions WHERE tenant_id = $1 AND status <> 'reversed'), 0)::text AS partner_share_kobo`,
        [tenantId],
      );

      const invRes = await tx.query<{
        id: string;
        number: string;
        kind: string;
        status: string;
        total: string;
        due_at: string;
        paid_at: string | null;
      }>(
        `SELECT id, number, kind, status, total::text, due_at::text, paid_at::text
           FROM billing_invoices
          WHERE tenant_id = $1
          ORDER BY created_at DESC
          LIMIT 25`,
        [tenantId],
      );

      const facRes = await tx.query<{
        active_count: number;
        total_repayable_kobo: string;
      }>(
        `SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active_count,
                COALESCE(SUM(total_repayable_kobo) FILTER (WHERE status = 'active'), 0)::text AS total_repayable_kobo
           FROM financing_facilities
          WHERE tenant_id = $1`,
        [tenantId],
      );

      await this.audit.record(tx, staff, {
        action: 'finance.company_viewed',
        entityType: 'company',
        entityId: tenantId,
        summary: `Viewed read-only finance summary for ${company.name}.`,
        ip,
      });

      return {
        readOnly: true,
        company,
        subscription: subRes.rows[0] ?? null,
        billingTotals: totalsRes.rows[0],
        recentInvoices: invRes.rows,
        financingSummary: facRes.rows[0],
      };
    });
  }

  async listAgents() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        name: string;
        email: string;
        phone: string | null;
        referral_code: string;
        code_locked: boolean;
        commission_bps: number;
        status: string;
        bank_name: string | null;
        bank_account_no: string | null;
        bank_account_name: string | null;
        created_at: string;
        referred_tenants: number;
        total_earned_kobo: string;
        approved_earned_kobo: string;
        reserved_payouts_kobo: string;
        paid_payouts_kobo: string;
      }>(
        `SELECT a.id, a.name, a.email, a.phone, a.referral_code, a.code_locked,
                a.commission_bps, a.status, a.bank_name, a.bank_account_no, a.bank_account_name,
                a.created_at::text,
                (SELECT COUNT(DISTINCT t.id)::int FROM tenants t WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER(a.referral_code)) AS referred_tenants,
                COALESCE((SELECT SUM(c.commission_amount_kobo) FROM agent_commissions c WHERE c.agent_id = a.id AND c.status <> 'reversed'), 0)::text AS total_earned_kobo,
                COALESCE((SELECT SUM(c.commission_amount_kobo) FROM agent_commissions c WHERE c.agent_id = a.id AND c.status IN ('approved', 'paid')), 0)::text AS approved_earned_kobo,
                COALESCE((SELECT SUM(p.amount_kobo) FROM agent_payouts p WHERE p.agent_id = a.id AND p.status IN ('pending', 'approved', 'paid')), 0)::text AS reserved_payouts_kobo,
                COALESCE((SELECT SUM(p.amount_kobo) FROM agent_payouts p WHERE p.agent_id = a.id AND p.status = 'paid'), 0)::text AS paid_payouts_kobo
           FROM platform_agents a
          ORDER BY a.created_at DESC`,
      );
      return {
        agents: rows.map((r) => {
          const approved = BigInt(r.approved_earned_kobo);
          const reserved = BigInt(r.reserved_payouts_kobo);
          const available = approved > reserved ? approved - reserved : 0n;
          return {
            ...r,
            available_for_payout_kobo: available.toString(),
          };
        }),
      };
    });
  }

  async createAgent(
    staff: StaffProfile,
    input: {
      name: string;
      email: string;
      phone?: string;
      referralCode: string;
      commissionBps: number;
      bankName?: string;
      bankAccountNo?: string;
      bankAccountName?: string;
    },
    ip?: string,
  ) {
    const code = input.referralCode.trim().toUpperCase();
    return this.db.tx(async (tx) => {
      try {
        const res = await tx.query<{ id: string }>(
          `INSERT INTO platform_agents (
             name, email, phone, referral_code, commission_bps, bank_name, bank_account_no, bank_account_name, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id`,
          [
            input.name.trim(),
            input.email.trim().toLowerCase(),
            input.phone?.trim() || null,
            code,
            input.commissionBps,
            input.bankName?.trim() || null,
            input.bankAccountNo?.trim() || null,
            input.bankAccountName?.trim() || null,
            staff.id,
          ],
        );

        await this.audit.record(tx, staff, {
          action: 'agent.created',
          entityType: 'platform_agent',
          entityId: res.rows[0]!.id,
          summary: `Onboarded agent ${input.name.trim()} with referral code ${code} (${input.commissionBps} bps).`,
          ip,
        });

        return { id: res.rows[0]!.id, referralCode: code };
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw fail('CONFLICT', 409, 'An agent with that email or referral code already exists.');
        }
        throw e;
      }
    });
  }

  async updateAgent(
    staff: StaffProfile,
    agentId: string,
    input: {
      name?: string;
      phone?: string | null;
      referralCode?: string;
      lockCode?: boolean;
      commissionBps?: number;
      status?: 'active' | 'suspended';
      bankName?: string | null;
      bankAccountNo?: string | null;
      bankAccountName?: string | null;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const res = await tx.query<{ id: string; referral_code: string; code_locked: boolean }>(
        `SELECT id, referral_code, code_locked FROM platform_agents WHERE id = $1 FOR UPDATE`,
        [agentId],
      );
      const agent = res.rows[0];
      if (!agent) throw fail('NOT_FOUND', 404, 'Agent not found.');

      const normalizedCode = input.referralCode?.trim().toUpperCase();
      if (normalizedCode && normalizedCode !== agent.referral_code && agent.code_locked) {
        throw fail(
          'CODE_LOCKED',
          409,
          'This agent referral code is locked because commissions or referrals already reference it.',
        );
      }

      try {
        await tx.query(
          `UPDATE platform_agents
              SET name = COALESCE($2, name),
                  phone = CASE WHEN $3::boolean THEN $4 ELSE phone END,
                  referral_code = COALESCE($5, referral_code),
                  code_locked = CASE WHEN $6::boolean THEN true ELSE code_locked END,
                  commission_bps = COALESCE($7::integer, commission_bps),
                  status = COALESCE($8, status),
                  bank_name = CASE WHEN $9::boolean THEN $10 ELSE bank_name END,
                  bank_account_no = CASE WHEN $11::boolean THEN $12 ELSE bank_account_no END,
                  bank_account_name = CASE WHEN $13::boolean THEN $14 ELSE bank_account_name END,
                  updated_at = now()
            WHERE id = $1`,
          [
            agentId,
            input.name?.trim() ?? null,
            input.phone !== undefined,
            input.phone ?? null,
            normalizedCode ?? null,
            Boolean(input.lockCode),
            input.commissionBps ?? null,
            input.status ?? null,
            input.bankName !== undefined,
            input.bankName ?? null,
            input.bankAccountNo !== undefined,
            input.bankAccountNo ?? null,
            input.bankAccountName !== undefined,
            input.bankAccountName ?? null,
          ],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw fail('CONFLICT', 409, 'That referral code is already in use.');
        }
        throw e;
      }

      await this.audit.record(tx, staff, {
        action: 'agent.updated',
        entityType: 'platform_agent',
        entityId: agentId,
        summary: `Updated agent ${agentId}${normalizedCode ? ` (code=${normalizedCode})` : ''}.`,
        ip,
      });

      return { id: agentId, updated: true };
    });
  }

  async listCommissions(agentId?: string, page: Page = { limit: 50, offset: 0 }) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        agent_id: string;
        agent_name: string;
        referral_code: string;
        tenant_id: string;
        company_name: string;
        payment_id: string | null;
        gross_amount_kobo: string;
        commission_bps: number;
        commission_amount_kobo: string;
        status: string;
        notes: string | null;
        created_at: string;
      }>(
        `SELECT count(*) OVER()::int AS total_count, c.id, c.agent_id, a.name AS agent_name, a.referral_code,
                c.tenant_id, t.name AS company_name, c.payment_id,
                c.gross_amount_kobo::text, c.commission_bps, c.commission_amount_kobo::text,
                c.status, c.notes, c.created_at::text
           FROM agent_commissions c
           JOIN platform_agents a ON a.id = c.agent_id
           JOIN tenants t ON t.id = c.tenant_id
          WHERE ($1::uuid IS NULL OR c.agent_id = $1)
          ORDER BY c.created_at DESC
          ${pageSql(page)}`,
        [agentId ?? null],
      );
      const pg = paged(rows, page);
      return { commissions: pg.rows, total: pg.total, limit: pg.limit, offset: pg.offset };
    });
  }

  async recordCommission(
    staff: StaffProfile,
    input: {
      agentId: string;
      tenantId: string;
      paymentId?: string;
      grossAmountKobo: number;
      commissionBps?: number;
      status?: 'pending' | 'approved';
      notes?: string;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const agentRes = await tx.query<{
        id: string;
        name: string;
        commission_bps: number;
        status: string;
      }>(`SELECT id, name, commission_bps, status FROM platform_agents WHERE id = $1 FOR UPDATE`, [
        input.agentId,
      ]);
      const agent = agentRes.rows[0];
      if (!agent) throw fail('NOT_FOUND', 404, 'Agent not found.');
      if (agent.status !== 'active') {
        throw fail('INVALID_STATE', 409, 'Suspended agents cannot earn new commissions.');
      }

      const tenantRes = await tx.query<{ id: string }>(`SELECT id FROM tenants WHERE id = $1`, [
        input.tenantId,
      ]);
      if (!tenantRes.rows[0]) throw fail('NOT_FOUND', 404, 'Company not found.');

      const bps = input.commissionBps ?? agent.commission_bps;
      const commissionKobo = Math.round((input.grossAmountKobo * bps) / 10_000);
      const status = input.status ?? 'pending';

      const ins = await tx.query<{ id: string }>(
        `INSERT INTO agent_commissions (
           agent_id, tenant_id, payment_id, gross_amount_kobo, commission_bps, commission_amount_kobo, status, notes
         ) VALUES ($1, $2, $3, $4::bigint, $5, $6::bigint, $7, $8)
         RETURNING id`,
        [
          input.agentId,
          input.tenantId,
          input.paymentId ?? null,
          input.grossAmountKobo,
          bps,
          commissionKobo,
          status,
          input.notes?.trim() || null,
        ],
      );

      // Recording a commission automatically locks the agent's referral code
      await tx.query(
        `UPDATE platform_agents SET code_locked = true, updated_at = now() WHERE id = $1`,
        [input.agentId],
      );

      await this.audit.record(tx, staff, {
        action: 'agent.commission_recorded',
        entityType: 'agent_commission',
        entityId: ins.rows[0]!.id,
        summary: `Recorded ${commissionKobo} kobo commission (${bps} bps on ${input.grossAmountKobo}) for ${agent.name}.`,
        ip,
      });

      return { id: ins.rows[0]!.id, commissionAmountKobo: commissionKobo, status };
    });
  }

  async updateCommissionStatus(
    staff: StaffProfile,
    commissionId: string,
    status: 'approved' | 'paid' | 'reversed',
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const res = await tx.query<{ id: string; status: string }>(
        `SELECT id, status FROM agent_commissions WHERE id = $1 FOR UPDATE`,
        [commissionId],
      );
      const row = res.rows[0];
      if (!row) throw fail('NOT_FOUND', 404, 'Commission not found.');
      if (row.status === 'reversed') {
        throw fail('INVALID_STATE', 409, 'Reversed commissions cannot change status.');
      }

      await tx.query(`UPDATE agent_commissions SET status = $2, updated_at = now() WHERE id = $1`, [
        commissionId,
        status,
      ]);

      await this.audit.record(tx, staff, {
        action: 'agent.commission_status',
        entityType: 'agent_commission',
        entityId: commissionId,
        summary: `Commission ${commissionId} moved from ${row.status} to ${status}.`,
        ip,
      });

      return { id: commissionId, status };
    });
  }

  async listPayouts(agentId?: string, page: Page = { limit: 50, offset: 0 }) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        agent_id: string;
        agent_name: string;
        referral_code: string;
        amount_kobo: string;
        bank_reference: string | null;
        status: string;
        notes: string | null;
        approved_at: string | null;
        paid_at: string | null;
        created_at: string;
      }>(
        `SELECT count(*) OVER()::int AS total_count, p.id, p.agent_id, a.name AS agent_name, a.referral_code,
                p.amount_kobo::text, p.bank_reference, p.status, p.notes,
                p.approved_at::text, p.paid_at::text, p.created_at::text
           FROM agent_payouts p
           JOIN platform_agents a ON a.id = p.agent_id
          WHERE ($1::uuid IS NULL OR p.agent_id = $1)
          ORDER BY p.created_at DESC
          ${pageSql(page)}`,
        [agentId ?? null],
      );
      const pg = paged(rows, page);
      return { payouts: pg.rows, total: pg.total, limit: pg.limit, offset: pg.offset };
    });
  }

  private async agentAvailableBalance(
    tx: Parameters<Parameters<PlatformDbService['tx']>[0]>[0],
    agentId: string,
    excludePayoutId?: string,
  ): Promise<bigint> {
    const res = await tx.query<{ approved_kobo: string; used_kobo: string }>(
      `SELECT COALESCE((
                SELECT SUM(commission_amount_kobo) FROM agent_commissions
                 WHERE agent_id = $1 AND status IN ('approved', 'paid')
              ), 0)::text AS approved_kobo,
              COALESCE((
                SELECT SUM(amount_kobo) FROM agent_payouts
                 WHERE agent_id = $1
                   AND status IN ('pending', 'approved', 'paid')
                   AND ($2::uuid IS NULL OR id <> $2)
              ), 0)::text AS used_kobo`,
      [agentId, excludePayoutId ?? null],
    );
    const approved = BigInt(res.rows[0]?.approved_kobo ?? '0');
    const used = BigInt(res.rows[0]?.used_kobo ?? '0');
    return approved > used ? approved - used : 0n;
  }

  async createPayout(
    staff: StaffProfile,
    input: { agentId: string; amountKobo: number; notes?: string },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const agentRes = await tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM platform_agents WHERE id = $1 FOR UPDATE`,
        [input.agentId],
      );
      const agent = agentRes.rows[0];
      if (!agent) throw fail('NOT_FOUND', 404, 'Agent not found.');

      const available = await this.agentAvailableBalance(tx, input.agentId);
      if (BigInt(input.amountKobo) > available) {
        throw fail(
          'INSUFFICIENT_COMMISSION_BALANCE',
          409,
          `Requested payout (${input.amountKobo} kobo) exceeds available approved commissions (${available} kobo).`,
        );
      }

      const ins = await tx.query<{ id: string }>(
        `INSERT INTO agent_payouts (agent_id, amount_kobo, status, notes, requested_by)
         VALUES ($1, $2::bigint, 'pending', $3, $4)
         RETURNING id`,
        [input.agentId, input.amountKobo, input.notes?.trim() || null, staff.id],
      );

      await this.audit.record(tx, staff, {
        action: 'agent.payout_requested',
        entityType: 'agent_payout',
        entityId: ins.rows[0]!.id,
        summary: `Requested payout of ${input.amountKobo} kobo for agent ${agent.name}.`,
        ip,
      });

      return { id: ins.rows[0]!.id, status: 'pending' };
    });
  }

  async decidePayout(
    staff: StaffProfile,
    payoutId: string,
    input: { decision: 'approved' | 'paid' | 'rejected'; bankReference?: string; notes?: string },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const pRes = await tx.query<{
        id: string;
        agent_id: string;
        amount_kobo: string;
        status: string;
      }>(
        `SELECT id, agent_id, amount_kobo::text, status FROM agent_payouts WHERE id = $1 FOR UPDATE`,
        [payoutId],
      );
      const payout = pRes.rows[0];
      if (!payout) throw fail('NOT_FOUND', 404, 'Payout not found.');
      if (payout.status === 'paid' || payout.status === 'rejected') {
        throw fail('INVALID_STATE', 409, `Payout is already ${payout.status}.`);
      }

      if (input.decision !== 'rejected') {
        const available = await this.agentAvailableBalance(tx, payout.agent_id, payoutId);
        if (BigInt(payout.amount_kobo) > available) {
          throw fail(
            'INSUFFICIENT_COMMISSION_BALANCE',
            409,
            `Payout (${payout.amount_kobo} kobo) exceeds available approved commissions (${available} kobo).`,
          );
        }
      }

      await tx.query(
        `UPDATE agent_payouts
            SET status = $2,
                bank_reference = COALESCE($3, bank_reference),
                notes = COALESCE($4, notes),
                approved_by = $5,
                approved_at = COALESCE(approved_at, now()),
                paid_at = CASE WHEN $2 = 'paid' THEN now() ELSE paid_at END
          WHERE id = $1`,
        [
          payoutId,
          input.decision,
          input.bankReference?.trim() || null,
          input.notes?.trim() || null,
          staff.id,
        ],
      );

      await this.audit.record(tx, staff, {
        action: `agent.payout_${input.decision}`,
        entityType: 'agent_payout',
        entityId: payoutId,
        summary: `Agent payout ${payoutId} (${payout.amount_kobo} kobo) set to ${input.decision}${input.bankReference ? ` ref=${input.bankReference}` : ''}.`,
        ip,
      });

      return { id: payoutId, status: input.decision };
    });
  }

  async agentLeaderboard() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        name: string;
        referral_code: string;
        referred_tenants: number;
        total_earned_kobo: string;
      }>(
        `SELECT a.id, a.name, a.referral_code,
                (SELECT COUNT(DISTINCT t.id)::int FROM tenants t WHERE UPPER(COALESCE(t.referral_code,'')) = UPPER(a.referral_code)) AS referred_tenants,
                COALESCE((SELECT SUM(c.commission_amount_kobo) FROM agent_commissions c WHERE c.agent_id = a.id AND c.status <> 'reversed'), 0)::text AS total_earned_kobo
           FROM platform_agents a
          WHERE a.status = 'active'
          ORDER BY COALESCE((SELECT SUM(c.commission_amount_kobo) FROM agent_commissions c WHERE c.agent_id = a.id AND c.status <> 'reversed'), 0) DESC,
                   referred_tenants DESC
          LIMIT 50`,
      );
      return { leaderboard: rows };
    });
  }

  async listSupportTickets(
    filters: { status?: string; priority?: string; search?: string },
    page: Page = { limit: 50, offset: 0 },
  ) {
    return this.db.tx(async (tx) => {
      const status = filters.status && filters.status !== 'all' ? filters.status : null;
      const priority = filters.priority && filters.priority !== 'all' ? filters.priority : null;
      const search = filters.search?.trim() ? `%${filters.search.trim()}%` : null;

      const { rows } = await tx.query<{
        id: string;
        ticket_no: string;
        tenant_id: string;
        company_name: string;
        subject: string;
        category: string;
        priority: string;
        status: string;
        assigned_to: string | null;
        assigned_name: string | null;
        resolved_at: string | null;
        created_at: string;
        updated_at: string;
        message_count: number;
      }>(
        `SELECT count(*) OVER()::int AS total_count, st.id, st.ticket_no, st.tenant_id, t.name AS company_name,
                st.subject, st.category, st.priority, st.status,
                st.assigned_to, pu.name AS assigned_name,
                st.resolved_at::text, st.created_at::text, st.updated_at::text,
                st.satisfaction_rating,
                (SELECT COUNT(*)::int FROM support_ticket_messages m WHERE m.ticket_id = st.id) AS message_count
           FROM support_tickets st
           JOIN tenants t ON t.id = st.tenant_id
           LEFT JOIN platform_users pu ON pu.id = st.assigned_to
          WHERE ($1::text IS NULL OR st.status = $1)
            AND ($2::text IS NULL OR st.priority = $2)
            AND ($3::text IS NULL OR st.subject ILIKE $3 OR st.ticket_no ILIKE $3 OR t.name ILIKE $3)
          ORDER BY
            CASE st.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
            st.updated_at DESC
          ${pageSql(page)}`,
        [status, priority, search],
      );
      const pg = paged(rows, page);
      return { tickets: pg.rows, total: pg.total, limit: pg.limit, offset: pg.offset };
    });
  }

  async getSupportTicket(ticketId: string) {
    return this.db.tx(async (tx) => {
      const tRes = await tx.query<{
        id: string;
        ticket_no: string;
        tenant_id: string;
        company_name: string;
        subject: string;
        category: string;
        priority: string;
        status: string;
        assigned_to: string | null;
        assigned_name: string | null;
        resolved_at: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT st.id, st.ticket_no, st.tenant_id, t.name AS company_name,
                st.subject, st.category, st.priority, st.status,
                st.assigned_to, pu.name AS assigned_name,
                st.resolved_at::text, st.created_at::text, st.updated_at::text,
                st.satisfaction_rating, st.satisfaction_comment
           FROM support_tickets st
           JOIN tenants t ON t.id = st.tenant_id
           LEFT JOIN platform_users pu ON pu.id = st.assigned_to
          WHERE st.id = $1`,
        [ticketId],
      );
      const ticket = tRes.rows[0];
      if (!ticket) throw fail('NOT_FOUND', 404, 'Support ticket not found.');

      const mRes = await tx.query<{
        id: string;
        sender_type: string;
        sender_name: string;
        body: string;
        is_internal: boolean;
        created_at: string;
      }>(
        `SELECT id, sender_type, sender_name, body, is_internal, created_at::text
           FROM support_ticket_messages
          WHERE ticket_id = $1
          ORDER BY created_at ASC`,
        [ticketId],
      );

      return { ticket, messages: mRes.rows };
    });
  }

  async updateSupportTicket(
    staff: StaffProfile,
    ticketId: string,
    input: {
      status?: 'open' | 'in_progress' | 'waiting_customer' | 'resolved' | 'closed';
      priority?: 'low' | 'normal' | 'high' | 'urgent';
      assignedTo?: string | null;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const existing = await tx.query<{ id: string; ticket_no: string; status: string }>(
        `SELECT id, ticket_no, status FROM support_tickets WHERE id = $1 FOR UPDATE`,
        [ticketId],
      );
      const row = existing.rows[0];
      if (!row) throw fail('NOT_FOUND', 404, 'Support ticket not found.');

      await tx.query(
        // Resolving records who did it, and an unassigned ticket becomes theirs, so Staff Performance credits the
        // person who did the work. Reopening clears the resolution, so the next resolve counts again.
        `UPDATE support_tickets
            SET status = COALESCE($2, status),
                priority = COALESCE($3, priority),
                assigned_to = CASE WHEN $4::boolean THEN $5::uuid
                                   WHEN $2 IN ('resolved', 'closed') AND assigned_to IS NULL THEN $6::uuid
                                   ELSE assigned_to END,
                resolved_at = CASE WHEN $2 IN ('resolved', 'closed') THEN COALESCE(resolved_at, now())
                                   WHEN $2 IN ('open', 'in_progress', 'waiting_customer') THEN NULL
                                   ELSE resolved_at END,
                resolved_by = CASE WHEN $2 IN ('resolved', 'closed') AND resolved_by IS NULL THEN $6::uuid
                                   WHEN $2 IN ('open', 'in_progress', 'waiting_customer') THEN NULL
                                   ELSE resolved_by END,
                updated_at = now()
          WHERE id = $1`,
        [
          ticketId,
          input.status ?? null,
          input.priority ?? null,
          input.assignedTo !== undefined,
          input.assignedTo ?? null,
          staff.id,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'support.ticket_updated',
        entityType: 'support_ticket',
        entityId: ticketId,
        summary: `Updated ticket ${row.ticket_no}${input.status ? ` status=${input.status}` : ''}${input.priority ? ` priority=${input.priority}` : ''}.`,
        ip,
      });

      return { id: ticketId, updated: true };
    });
  }

  async replySupportTicket(
    staff: StaffProfile,
    ticketId: string,
    input: { body: string; isInternal?: boolean },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const tRes = await tx.query<{ id: string; tenant_id: string; ticket_no: string }>(
        `SELECT id, tenant_id, ticket_no FROM support_tickets WHERE id = $1 FOR UPDATE`,
        [ticketId],
      );
      const ticket = tRes.rows[0];
      if (!ticket) throw fail('NOT_FOUND', 404, 'Support ticket not found.');

      const isInternal = Boolean(input.isInternal);
      const ins = await tx.query<{ id: string; created_at: string }>(
        `INSERT INTO support_ticket_messages (
           ticket_id, tenant_id, sender_type, sender_name, sender_staff_id, body, is_internal
         ) VALUES ($1, $2, 'staff', $3, $4, $5, $6)
         RETURNING id, created_at::text`,
        [ticketId, ticket.tenant_id, staff.name, staff.id, input.body.trim(), isInternal],
      );

      await tx.query(
        // a reply the customer sees is the first response (once), and an unassigned ticket becomes the replier's
        `UPDATE support_tickets
            SET status = CASE WHEN NOT $2::boolean AND status = 'open' THEN 'waiting_customer' ELSE status END,
                first_responded_at = CASE WHEN NOT $2::boolean THEN COALESCE(first_responded_at, now())
                                          ELSE first_responded_at END,
                assigned_to = CASE WHEN NOT $2::boolean THEN COALESCE(assigned_to, $3::uuid) ELSE assigned_to END,
                updated_at = now()
          WHERE id = $1`,
        [ticketId, isInternal, staff.id],
      );

      await this.audit.record(tx, staff, {
        action: isInternal ? 'support.internal_note' : 'support.ticket_replied',
        entityType: 'support_ticket',
        entityId: ticketId,
        summary: `${isInternal ? 'Added internal note' : 'Replied'} on ticket ${ticket.ticket_no}.`,
        ip,
      });

      return { id: ins.rows[0]!.id, isInternal, createdAt: ins.rows[0]!.created_at };
    });
  }

  async listAccessGrants(page: Page = { limit: 50, offset: 0 }) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
        staff_id: string;
        staff_name: string;
        reason: string;
        scope: string;
        expires_at: string;
        revoked_at: string | null;
        created_at: string;
        is_active: boolean;
        status: 'requested' | 'approved' | 'denied';
        duration_minutes: number;
        decided_at: string | null;
        last_session_at: string | null;
      }>(
        `SELECT count(*) OVER()::int AS total_count, g.id, g.tenant_id, t.name AS company_name, g.staff_id, g.staff_name,
                g.reason, g.scope, g.expires_at::text, g.revoked_at::text, g.created_at::text,
                g.duration_minutes, g.decided_at::text, g.last_session_at::text,
                CASE WHEN g.status = 'requested' AND g.expires_at <= now() THEN 'denied' ELSE g.status END AS status,
                (g.status = 'approved' AND g.revoked_at IS NULL AND g.expires_at > now()) AS is_active
           FROM support_access_grants g
           JOIN tenants t ON t.id = g.tenant_id
          ORDER BY g.created_at DESC
          ${pageSql(page)}`,
      );
      const pg = paged(rows, page);
      return { grants: pg.rows, total: pg.total, limit: pg.limit, offset: pg.offset };
    });
  }

  /**
   * Staff ask the business for read-only access (SEC-06). Nothing is granted until an owner or admin of the
   * business approves it; an unanswered request lapses after a day.
   */
  async createAccessGrant(
    staff: StaffProfile,
    input: { tenantId: string; reason: string; durationMinutes?: number },
    ip?: string,
  ) {
    const minutes = Math.min(120, Math.max(5, input.durationMinutes ?? 30));
    const out = await this.db.tx(async (tx) => {
      const company = (
        await tx.query<{ id: string; name: string }>(`SELECT id, name FROM tenants WHERE id = $1`, [
          input.tenantId,
        ])
      ).rows[0];
      if (!company) throw fail('NOT_FOUND', 404, 'Company not found.');
      const ins = await tx.query<{ id: string; expires_at: string }>(
        `INSERT INTO support_access_grants (
           tenant_id, staff_id, staff_name, reason, scope, status, duration_minutes, expires_at
         ) VALUES ($1, $2, $3, $4, 'read_only', 'requested', $5, now() + interval '24 hours')
         RETURNING id, expires_at::text`,
        [input.tenantId, staff.id, staff.name, input.reason.trim(), minutes],
      );
      // the people who can answer: owners and admins of the business
      const approvers = (
        await tx.query<{ email: string; name: string }>(
          `SELECT u.email, u.name FROM tenant_users tu
             JOIN users u ON u.id = tu.user_id
             JOIN roles r ON r.id = tu.role_id
            WHERE tu.tenant_id = $1 AND tu.status = 'active' AND r.key IN ('owner', 'admin')`,
          [input.tenantId],
        )
      ).rows;
      await this.audit.record(tx, staff, {
        action: 'support.access_requested',
        entityType: 'company',
        entityId: input.tenantId,
        summary: `Asked ${company.name} for ${minutes}m read-only support access. Reason: ${input.reason.trim()}`,
        ip,
      });
      return { id: ins.rows[0]!.id, requestExpiresAt: ins.rows[0]!.expires_at, company, approvers };
    });
    for (const a of out.approvers) {
      try {
        await this.mail.send(
          {
            to: a.email,
            kind: 'notification',
            token: '',
            subject: `Barakah support asks to view ${out.company.name}`,
            text:
              `Hello ${a.name},\n\n${staff.name} from Barakah support asks for ${minutes} minutes of read-only access ` +
              `to ${out.company.name}.\n\nReason: ${input.reason.trim()}\n\n` +
              `Nothing is shared unless you approve it. Answer in Settings, then Support, within 24 hours. ` +
              `You can end the access at any time.`,
          },
          { tenantId: input.tenantId },
        );
      } catch (e) {
        this.log.warn({ err: e }, 'support access request e-mail failed');
      }
    }
    return {
      id: out.id,
      status: 'requested',
      requestExpiresAt: out.requestExpiresAt,
      durationMinutes: minutes,
    };
  }

  /** An approved grant becomes a short read-only session for the staff member who asked for it, and no one else. */
  async openSupportSession(
    staff: StaffProfile,
    grantId: string,
    sign: (c: {
      grantId: string;
      tenantId: string;
      ownerUserId: string;
      staffId: string;
      staffName: string;
      secondsLeft: number;
    }) => Promise<{ token: string; expiresIn: number }>,
    appBaseUrl: string,
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const g = (
        await tx.query<{
          tenant_id: string;
          staff_id: string;
          company_name: string;
          seconds_left: number;
        }>(
          `SELECT g.tenant_id, g.staff_id, t.name AS company_name,
                  extract(epoch from (g.expires_at - now()))::int AS seconds_left
             FROM support_access_grants g JOIN tenants t ON t.id = g.tenant_id
            WHERE g.id = $1 AND g.status = 'approved' AND g.revoked_at IS NULL AND g.expires_at > now()`,
          [grantId],
        )
      ).rows[0];
      if (!g)
        throw fail(
          'SUPPORT_ACCESS_NOT_APPROVED',
          409,
          'The business has not approved this request, or the access has ended.',
        );
      if (g.staff_id !== staff.id)
        throw fail('FORBIDDEN', 403, 'Only the staff member who asked for this access can use it.');
      const owner = (
        await tx.query<{ user_id: string }>(
          `SELECT tu.user_id FROM tenant_users tu JOIN roles r ON r.id = tu.role_id
            WHERE tu.tenant_id = $1 AND tu.status = 'active' AND r.key = 'owner'
            ORDER BY tu.created_at LIMIT 1`,
          [g.tenant_id],
        )
      ).rows[0];
      if (!owner) throw fail('NOT_FOUND', 404, 'This business has no active owner to view as.');
      const t = await sign({
        grantId,
        tenantId: g.tenant_id,
        ownerUserId: owner.user_id,
        staffId: staff.id,
        staffName: staff.name,
        secondsLeft: g.seconds_left,
      });
      await this.audit.record(tx, staff, {
        action: 'support.session_opened',
        entityType: 'support_access_grant',
        entityId: grantId,
        summary: `Opened a read-only support view of ${g.company_name}`,
        ip,
      });
      return {
        token: t.token,
        expiresIn: t.expiresIn,
        companyName: g.company_name,
        url: `${appBaseUrl.replace(/\/$/, '')}/support-view#token=${encodeURIComponent(t.token)}`,
      };
    });
  }

  async revokeAccessGrant(staff: StaffProfile, grantId: string, ip?: string) {
    return this.db.tx(async (tx) => {
      const res = await tx.query<{ id: string; tenant_id: string; revoked_at: string | null }>(
        `SELECT id, tenant_id, revoked_at::text FROM support_access_grants WHERE id = $1 FOR UPDATE`,
        [grantId],
      );
      const row = res.rows[0];
      if (!row) throw fail('NOT_FOUND', 404, 'Support access grant not found.');
      if (row.revoked_at) throw fail('INVALID_STATE', 409, 'Access grant is already revoked.');

      await tx.query(
        `UPDATE support_access_grants SET revoked_at = now(), revoked_by = $2 WHERE id = $1`,
        [grantId, staff.id],
      );

      await this.audit.record(tx, staff, {
        action: 'support.access_revoked',
        entityType: 'support_access_grant',
        entityId: grantId,
        summary: `Revoked read-only support access grant ${grantId}.`,
        ip,
      });

      return { id: grantId, revoked: true };
    });
  }

  /** How many businesses a broadcast with this audience would reach, so staff see it before sending (ADM-06). */
  async broadcastAudience(filter: { status?: string; planKey?: string }) {
    return this.db.tx(async (tx) => {
      const r = await tx.query<{ n: number }>(
        `SELECT count(DISTINCT t.id)::int AS n ${BROADCAST_AUDIENCE}`,
        [filter.status?.trim() || null, filter.planKey?.trim() || null],
      );
      return { businesses: r.rows[0]?.n ?? 0 };
    });
  }

  async listBroadcasts(page: Page = { limit: 50, offset: 0 }) {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        title: string;
        body: string;
        channel: string;
        audience_filter: Record<string, unknown>;
        status: string;
        recipient_count: number;
        delivered_count: number;
        failed_count: number;
        sent_at: string | null;
        created_at: string;
      }>(
        `SELECT count(*) OVER()::int AS total_count, id, title, body, channel, audience_filter, status,
                recipient_count, delivered_count, failed_count,
                sent_at::text, created_at::text
           FROM platform_broadcasts
          ORDER BY created_at DESC
          ${pageSql(page)}`,
      );
      const pg = paged(rows, page);
      return { broadcasts: pg.rows, total: pg.total, limit: pg.limit, offset: pg.offset };
    });
  }

  async createBroadcast(
    staff: StaffProfile,
    input: {
      title: string;
      body: string;
      channel: 'in_app' | 'email' | 'both';
      audienceFilter?: { status?: string; planKey?: string };
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO platform_broadcasts (title, body, channel, audience_filter, created_by)
         VALUES ($1, $2, $3, $4::jsonb, $5)
         RETURNING id`,
        [
          input.title.trim(),
          input.body.trim(),
          input.channel,
          JSON.stringify(input.audienceFilter ?? {}),
          staff.id,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'broadcast.created',
        entityType: 'platform_broadcast',
        entityId: res.rows[0]!.id,
        summary: `Created ${input.channel} broadcast draft "${input.title.trim()}".`,
        ip,
      });

      return { id: res.rows[0]!.id, status: 'draft' };
    });
  }

  async sendBroadcast(staff: StaffProfile, broadcastId: string, ip?: string) {
    const prep = await this.db.tx(async (tx) => {
      const bRes = await tx.query<{
        id: string;
        title: string;
        body: string;
        channel: 'in_app' | 'email' | 'both';
        audience_filter: { status?: string; planKey?: string };
        status: string;
      }>(
        `SELECT id, title, body, channel, audience_filter, status
           FROM platform_broadcasts
          WHERE id = $1
          FOR UPDATE`,
        [broadcastId],
      );
      const b = bRes.rows[0];
      if (!b) throw fail('NOT_FOUND', 404, 'Broadcast not found.');
      if (b.status === 'sent')
        throw fail('ALREADY_SENT', 409, 'This broadcast has already been sent.');

      const filterStatus = b.audience_filter?.status?.trim() || null;
      const filterPlan = b.audience_filter?.planKey?.trim() || null;

      const tRes = await tx.query<{ id: string; name: string }>(
        `SELECT DISTINCT t.id, t.name, t.created_at ${BROADCAST_AUDIENCE}
          ORDER BY t.created_at DESC`,
        [filterStatus, filterPlan],
      );

      const recipients: Array<{ tenantId: string; to: string | null; name: string }> = [];
      for (const t of tRes.rows) {
        const owner = await this.ops.ownerOf(tx, t.id);
        recipients.push({ tenantId: t.id, to: owner?.email ?? null, name: owner?.name ?? t.name });
      }
      return { b, recipients };
    });

    let delivered = 0;
    let failed = 0;
    if (prep.b.channel === 'email' || prep.b.channel === 'both') {
      for (const r of prep.recipients) {
        if (!r.to) {
          failed += 1;
          continue;
        }
        try {
          const ok = await this.mail.send(
            {
              to: r.to,
              kind: 'notification',
              token: '',
              subject: prep.b.title,
              text: `Hello ${r.name},\n\n${prep.b.body}`,
            },
            { tenantId: r.tenantId },
          );
          if (ok) delivered += 1;
          else failed += 1;
        } catch (e) {
          failed += 1;
          this.log.error({ err: e }, 'broadcast email failed');
        }
      }
    } else {
      delivered = prep.recipients.length;
    }

    return this.db.tx(async (tx) => {
      await tx.query(
        `UPDATE platform_broadcasts
            SET status = 'sent',
                recipient_count = $2,
                delivered_count = $3,
                failed_count = $4,
                sent_by = $5,
                sent_at = now()
          WHERE id = $1`,
        [broadcastId, prep.recipients.length, delivered, failed, staff.id],
      );

      await this.audit.record(tx, staff, {
        action: 'broadcast.sent',
        entityType: 'platform_broadcast',
        entityId: broadcastId,
        summary: `Sent broadcast "${prep.b.title}" (${prep.b.channel}) to ${prep.recipients.length} companies (delivered=${delivered}, failed=${failed}).`,
        ip,
      });

      return {
        id: broadcastId,
        status: 'sent',
        recipientCount: prep.recipients.length,
        deliveredCount: delivered,
        failedCount: failed,
      };
    });
  }

  async getSettings() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        platform_name: string;
        support_email: string;
        default_trial_days: number;
        default_grace_days: number;
        default_partner_share_bps: number;
        maintenance_mode: boolean;
        updated_at: string;
      }>(`SELECT * FROM platform_settings WHERE id = 1`);
      return rows[0];
    });
  }

  async updateSettings(
    staff: StaffProfile,
    input: {
      platformName?: string;
      supportEmail?: string;
      defaultTrialDays?: number;
      defaultGraceDays?: number;
      defaultPartnerShareBps?: number;
      maintenanceMode?: boolean;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const res = await tx.query(
        `UPDATE platform_settings
            SET platform_name = COALESCE($1, platform_name),
                support_email = COALESCE($2, support_email),
                default_trial_days = COALESCE($3::integer, default_trial_days),
                default_grace_days = COALESCE($4::integer, default_grace_days),
                default_partner_share_bps = COALESCE($5::integer, default_partner_share_bps),
                maintenance_mode = COALESCE($6::boolean, maintenance_mode),
                updated_by = $7,
                updated_at = now()
          WHERE id = 1
          RETURNING *`,
        [
          input.platformName?.trim() ?? null,
          input.supportEmail?.trim().toLowerCase() ?? null,
          input.defaultTrialDays ?? null,
          input.defaultGraceDays ?? null,
          input.defaultPartnerShareBps ?? null,
          input.maintenanceMode ?? null,
          staff.id,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'settings.updated',
        entityType: 'platform_settings',
        entityId: '1',
        summary: 'Updated platform configuration settings.',
        ip,
      });

      return res.rows[0];
    });
  }

  async listStaff() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        email: string;
        name: string;
        role: string;
        status: string;
        failed_attempts: number;
        last_login_at: string | null;
        created_at: string;
        invite_expires_at: string | null;
      }>(
        `SELECT id, email, name, role, status, failed_attempts, last_login_at::text, created_at::text,
                invite_expires_at::text
           FROM platform_users
          ORDER BY created_at ASC`,
      );
      return { staff: rows };
    });
  }

  /**
   * Invites a staff member: the account waits as 'invited', with no password or authenticator yet, and the person is
   * e-mailed a link to choose their own password and set up their authenticator app from a QR code. Nobody else ever
   * sees their credentials.
   */
  async createStaffAccount(
    staff: StaffProfile,
    input: { email: string; name: string; role: StaffRole },
    ip?: string,
  ) {
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();
    const token = randomToken();
    const out = await this.db.tx(async (tx) => {
      const taken = await tx.query(`SELECT 1 FROM platform_users WHERE lower(email) = $1`, [email]);
      if (taken.rowCount)
        throw fail('CONFLICT', 409, 'A staff account with that email already exists.');
      await assertAssignableRole(tx, input.role);
      const id = randomUUID();
      const r = await tx.query<{ expires: Date }>(
        `INSERT INTO platform_users (id, email, name, role, status, invite_token_hash, invite_expires_at)
         VALUES ($1, $2, $3, $4, 'invited', $5, now() + make_interval(hours => $6))
         RETURNING invite_expires_at AS expires`,
        [id, email, name, input.role, sha256Hex(token), STAFF_INVITE_HOURS],
      );
      await this.audit.record(tx, staff, {
        action: 'staff.invited',
        entityType: 'platform_user',
        entityId: id,
        summary: `Invited ${email} to join as ${input.role}.`,
        ip,
      });
      return { id, expiresAt: r.rows[0]!.expires };
    });
    const sent = await this.sendStaffInvite(email, name, token, staff.name, out.expiresAt);
    return {
      id: out.id,
      email,
      name,
      role: input.role,
      status: 'invited' as const,
      inviteExpiresAt: new Date(out.expiresAt).toISOString(),
      inviteSent: sent,
      // only when the e-mail could not go out, so the person can still be sent the link another way
      ...(sent ? {} : { inviteUrl: this.inviteUrl(token) }),
    };
  }

  /**
   * A fresh set-up link; any earlier link stops working. For someone still invited it is simply a new invitation. For
   * an account already in use (made before invitations, or whose password or phone is lost or exposed) it also clears
   * the password and authenticator and signs them out everywhere, so they choose new ones from the link.
   */
  async resendStaffInvite(staff: StaffProfile, targetId: string, ip?: string) {
    const token = randomToken();
    const out = await this.db.tx(async (tx) => {
      const row = (
        await tx.query<{ email: string; name: string; status: string }>(
          `SELECT email, name, status FROM platform_users WHERE id = $1 FOR UPDATE`,
          [targetId],
        )
      ).rows[0];
      if (!row) throw fail('NOT_FOUND', 404, 'Staff member not found.');
      const reset = row.status !== 'invited';
      if (reset && targetId === staff.id)
        throw fail(
          'FORBIDDEN_SELF_CHANGE',
          409,
          'You cannot reset your own sign-in here. Change your password from your profile.',
        );
      const r = await tx.query<{ expires: Date }>(
        `UPDATE platform_users
            SET status = 'invited', invite_token_hash = $2,
                invite_expires_at = now() + make_interval(hours => $3),
                password_hash = NULL, pending_totp_enc = NULL, totp_secret_enc = NULL,
                totp_last_step = NULL, failed_attempts = 0, locked_until = NULL
          WHERE id = $1
          RETURNING invite_expires_at AS expires`,
        [targetId, sha256Hex(token), STAFF_INVITE_HOURS],
      );
      if (reset)
        await tx.query(
          `UPDATE platform_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
          [targetId],
        );
      await this.audit.record(tx, staff, {
        action: reset ? 'staff.signin_reset' : 'staff.invite_resent',
        entityType: 'platform_user',
        entityId: targetId,
        summary: reset
          ? `Reset the sign-in of ${row.email}: cleared their password and authenticator, signed them out, and sent a new set-up link.`
          : `Sent ${row.email} a new invitation link.`,
        ip,
      });
      return { ...row, reset, expiresAt: r.rows[0]!.expires };
    });
    const sent = await this.sendStaffInvite(
      out.email,
      out.name,
      token,
      staff.name,
      out.expiresAt,
      out.reset,
    );
    return {
      id: targetId,
      inviteExpiresAt: new Date(out.expiresAt).toISOString(),
      inviteSent: sent,
      ...(sent ? {} : { inviteUrl: this.inviteUrl(token) }),
    };
  }

  private inviteUrl(token: string) {
    return `${this.adminUrl}/accept-invite#${token}`;
  }

  private sendStaffInvite(
    email: string,
    name: string,
    token: string,
    by: string,
    expires: Date,
    reset = false,
  ) {
    const until = new Date(expires).toLocaleString('en-NG', {
      day: 'numeric',
      month: 'long',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'Africa/Lagos',
    });
    return this.mail.send({
      to: email,
      kind: 'notification',
      token: '',
      subject: reset
        ? 'Set up your Barakah Suite admin sign-in again'
        : 'You have been invited to the Barakah Suite admin console',
      text: `Hello ${name},\n\n${
        reset
          ? `${by} has reset your sign-in to the Barakah Suite admin console. Your old password and authenticator code no longer work.`
          : `${by} has invited you to the Barakah Suite admin console.`
      }\n\nOpen this link to choose your password and set up two-step sign-in with an authenticator app (such as Google Authenticator or Microsoft Authenticator):\n\n${this.inviteUrl(token)}\n\nThe link works once, until ${until} (Lagos time). If you were not expecting this, you can ignore this e-mail.\n\nThe Barakah Suite team`,
    });
  }

  async updateStaffAccount(
    staff: StaffProfile,
    targetId: string,
    input: { name?: string; role?: StaffRole; status?: 'active' | 'disabled' },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const existing = await tx.query<{
        id: string;
        email: string;
        role: string;
        status: string;
        set_up: boolean;
      }>(
        `SELECT id, email, role, status, (password_hash IS NOT NULL AND totp_secret_enc IS NOT NULL) AS set_up
           FROM platform_users WHERE id = $1 FOR UPDATE`,
        [targetId],
      );
      const row = existing.rows[0];
      if (!row) throw fail('NOT_FOUND', 404, 'Staff member not found.');
      if (input.role && input.role !== row.role) await assertAssignableRole(tx, input.role);
      // an account only becomes active by its owner accepting the invitation
      if (input.status === 'active' && !row.set_up)
        throw fail(
          'INVITE_PENDING',
          409,
          'This person has not accepted their invitation yet. Send them a new link instead.',
        );

      if (
        targetId === staff.id &&
        (input.status === 'disabled' || (input.role && input.role !== row.role))
      ) {
        throw fail(
          'FORBIDDEN_SELF_CHANGE',
          409,
          'You cannot disable or change the role of your own active account.',
        );
      }

      await tx.query(
        `UPDATE platform_users
            SET name = COALESCE($2, name),
                role = COALESCE($3, role),
                status = COALESCE($4, status),
                -- switching off an invited account also ends its link
                invite_token_hash = CASE WHEN $4 = 'disabled' THEN NULL ELSE invite_token_hash END,
                invite_expires_at = CASE WHEN $4 = 'disabled' THEN NULL ELSE invite_expires_at END
          WHERE id = $1`,
        [targetId, input.name?.trim() ?? null, input.role ?? null, input.status ?? null],
      );

      await this.audit.record(tx, staff, {
        action: 'staff.updated',
        entityType: 'platform_user',
        entityId: targetId,
        summary: `Updated staff account ${row.email}${input.role ? ` role=${input.role}` : ''}${input.status ? ` status=${input.status}` : ''}.`,
        ip,
      });

      return { id: targetId, updated: true };
    });
  }

  async listNisabRates() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        standard: string;
        weight_grams: string;
        price_per_gram_kobo: string;
        nisab_kobo: string;
        currency: string;
        effective_date: string;
        source_note: string;
        created_at: string;
      }>(
        `SELECT id, standard, weight_grams::text, price_per_gram_kobo::text, nisab_kobo::text,
                currency, effective_date::text, source_note, created_at::text
           FROM zakah_nisab_rates
          ORDER BY effective_date DESC, created_at DESC
          LIMIT 50`,
      );
      return { rates: rows };
    });
  }

  async createNisabRate(
    staff: StaffProfile,
    input: {
      standard: 'gold' | 'silver';
      pricePerGramKobo: number;
      effectiveDate: string;
      sourceNote: string;
    },
    ip?: string,
  ) {
    const weightGrams = input.standard === 'gold' ? 85 : 595;
    const nisabKobo = Math.round(weightGrams * input.pricePerGramKobo);
    return this.db.tx(async (tx) => {
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO zakah_nisab_rates (
           standard, weight_grams, price_per_gram_kobo, nisab_kobo, currency, effective_date, source_note, created_by
         ) VALUES ($1, $2, $3::bigint, $4::bigint, 'NGN', $5::date, $6, $7)
         RETURNING id`,
        [
          input.standard,
          weightGrams,
          input.pricePerGramKobo,
          nisabKobo,
          input.effectiveDate,
          input.sourceNote.trim(),
          staff.id,
        ],
      );

      await this.audit.record(tx, staff, {
        action: 'nisab.updated',
        entityType: 'zakah_nisab_rate',
        entityId: ins.rows[0]!.id,
        summary: `Published ${input.standard} (${weightGrams}g) Nisab rate = ${nisabKobo} kobo effective ${input.effectiveDate}.`,
        ip,
      });

      return { id: ins.rows[0]!.id, nisabKobo };
    });
  }
}
