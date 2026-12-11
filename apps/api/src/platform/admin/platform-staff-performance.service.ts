import { Inject, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { randomUUID } from 'node:crypto';
import { DomainError } from '../../common/domain-error.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { StaffProfile } from './platform-auth.service.js';
import { PlatformDbService } from './platform-db.service.js';

export type StaffDepartment =
  | 'sales'
  | 'implementation'
  | 'customer_service'
  | 'finance'
  | 'compliance'
  | 'operations'
  | 'executive';

/** A staff member's performance department: its own column (0103), apart from the profile's free-text department. */
const DEPT_SQL = 'performance_department';

export interface PerformanceFilters {
  staffId?: string;
  department?: string;
  from?: string;
  to?: string;
}

function formatNairaPlain(kobo: string | bigint): string {
  const n = Number(BigInt(kobo)) / 100;
  return `NGN ${n.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

@Injectable()
export class PlatformStaffPerformanceService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  async getAnalytics(filters: PerformanceFilters) {
    const now = new Date();
    const defaultFrom = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
    const fromDate = filters.from || defaultFrom;
    const toDate = filters.to || now.toISOString().slice(0, 10);
    const targetYear = Number(fromDate.slice(0, 4)) || now.getUTCFullYear();
    const targetMonth = Number(fromDate.slice(5, 7)) || now.getUTCMonth() + 1;

    return this.db.tx(async (tx) => {
      const staffRows = (
        await tx.query<{
          id: string;
          name: string;
          email: string;
          role: string;
          department: StaffDepartment;
          sales_code: string | null;
          commission_bps: number;
          is_active: boolean;
        }>(
          `SELECT id, name, email, role, ${DEPT_SQL} AS department, sales_code, commission_bps, (status = 'active') AS is_active
             FROM platform_users
            WHERE status = 'active'
              AND ($1::uuid IS NULL OR id = $1)
              AND ($2::text IS NULL OR ${DEPT_SQL} = $2)
            ORDER BY name ASC`,
          [filters.staffId || null, filters.department || null],
        )
      ).rows;

      const allStaff = (
        await tx.query<{
          id: string;
          name: string;
          email: string;
          role: string;
          department: StaffDepartment;
          sales_code: string | null;
          commission_bps: number;
        }>(
          `SELECT id, name, email, role, ${DEPT_SQL} AS department, sales_code, commission_bps
             FROM platform_users
            WHERE status = 'active'
            ORDER BY name ASC`,
        )
      ).rows;

      const targets = new Map(
        (
          await tx.query<{
            staff_id: string;
            sales_target_kobo: string;
            customers_target: number;
            onboarding_target: number;
            tickets_target: number;
            sla_hours_target: string;
          }>(
            `SELECT staff_id, sales_target_kobo::text, customers_target, onboarding_target,
                    tickets_target, sla_hours_target::text
               FROM staff_kpi_targets
              WHERE period_year = $1 AND period_month = $2`,
            [targetYear, targetMonth],
          )
        ).rows.map((r) => [r.staff_id, r]),
      );

      // 1. Sales Team metrics per staff
      const salesAgg = new Map(
        (
          await tx.query<{
            staff_id: string;
            total_customers: number;
            trial_customers: number;
            paying_customers: number;
            revenue_kobo: string;
            comm_earned_kobo: string;
            comm_paid_kobo: string;
          }>(
            `SELECT pu.id AS staff_id,
                    (SELECT COUNT(DISTINCT t.id)::int
                       FROM tenants t
                      WHERE (t.sales_staff_id = pu.id
                             OR (pu.sales_code IS NOT NULL AND UPPER(COALESCE(t.referral_code,'')) = UPPER(pu.sales_code)))
                        AND t.created_at::date BETWEEN $1::date AND $2::date) AS total_customers,
                    (SELECT COUNT(DISTINCT t.id)::int
                       FROM tenants t
                       LEFT JOIN subscriptions s ON s.tenant_id = t.id
                      WHERE (t.sales_staff_id = pu.id
                             OR (pu.sales_code IS NOT NULL AND UPPER(COALESCE(t.referral_code,'')) = UPPER(pu.sales_code)))
                        AND COALESCE(s.status, 'trialing') = 'trialing'
                        AND t.created_at::date BETWEEN $1::date AND $2::date) AS trial_customers,
                    (SELECT COUNT(DISTINCT t.id)::int
                       FROM tenants t
                       JOIN subscriptions s ON s.tenant_id = t.id
                      WHERE (t.sales_staff_id = pu.id
                             OR (pu.sales_code IS NOT NULL AND UPPER(COALESCE(t.referral_code,'')) = UPPER(pu.sales_code)))
                        AND s.status = 'active'
                        AND EXISTS (SELECT 1 FROM settlements st WHERE st.tenant_id = t.id AND st.amount_paid > 0)
                        AND t.created_at::date BETWEEN $1::date AND $2::date) AS paying_customers,
                    COALESCE((SELECT SUM(st.amount_paid)
                                FROM settlements st
                                JOIN tenants t ON t.id = st.tenant_id
                               WHERE (t.sales_staff_id = pu.id
                                      OR (pu.sales_code IS NOT NULL AND UPPER(COALESCE(t.referral_code,'')) = UPPER(pu.sales_code)))
                                 AND st.created_at::date BETWEEN $1::date AND $2::date), 0)::text AS revenue_kobo,
                    COALESCE((SELECT SUM(c.commission_amount_kobo)
                                FROM staff_sales_commissions c
                               WHERE c.staff_id = pu.id AND c.status <> 'reversed'
                                 AND c.created_at::date BETWEEN $1::date AND $2::date), 0)::text AS comm_earned_kobo,
                    COALESCE((SELECT SUM(c.commission_amount_kobo)
                                FROM staff_sales_commissions c
                               WHERE c.staff_id = pu.id AND c.status = 'paid'
                                 AND c.created_at::date BETWEEN $1::date AND $2::date), 0)::text AS comm_paid_kobo
               FROM platform_users pu
              WHERE pu.status = 'active'`,
            [fromDate, toDate],
          )
        ).rows.map((r) => [r.staff_id, r]),
      );

      // Sales acquisition & commission history
      const salesHistory = (
        await tx.query<{
          id: string;
          staff_id: string;
          staff_name: string;
          tenant_id: string;
          company_name: string;
          gross_amount_kobo: string;
          commission_bps: number;
          commission_amount_kobo: string;
          status: string;
          paid_reference: string | null;
          created_at: string;
        }>(
          `SELECT c.id, c.staff_id, pu.name AS staff_name, c.tenant_id, t.name AS company_name,
                  c.gross_amount_kobo::text, c.commission_bps, c.commission_amount_kobo::text,
                  c.status, c.paid_reference, c.created_at::text
             FROM staff_sales_commissions c
             JOIN platform_users pu ON pu.id = c.staff_id
             JOIN tenants t ON t.id = c.tenant_id
            WHERE ($1::uuid IS NULL OR c.staff_id = $1)
              AND c.created_at::date BETWEEN $2::date AND $3::date
            ORDER BY c.created_at DESC
            LIMIT 100`,
          [filters.staffId || null, fromDate, toDate],
        )
      ).rows;

      // 2. Implementation Team metrics per staff
      const implAgg = new Map(
        (
          await tx.query<{
            staff_id: string;
            customers_assigned: number;
            completed: number;
            pending: number;
            sessions_conducted: number;
            avg_days: string | null;
          }>(
            `SELECT staff_id,
                    COUNT(*)::int AS customers_assigned,
                    COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
                    COUNT(*) FILTER (WHERE status IN ('pending', 'in_progress', 'on_hold'))::int AS pending,
                    COALESCE(SUM(sessions_conducted), 0)::int AS sessions_conducted,
                    ROUND(AVG(EXTRACT(EPOCH FROM (completed_at - assigned_at)) / 86400.0) FILTER (WHERE status = 'completed' AND completed_at IS NOT NULL)::numeric, 1)::text AS avg_days
               FROM staff_implementations
              WHERE assigned_at::date BETWEEN $1::date AND $2::date
              GROUP BY staff_id`,
            [fromDate, toDate],
          )
        ).rows.map((r) => [r.staff_id, r]),
      );

      // 3. Customer Service Team metrics per staff
      const csAgg = new Map(
        (
          await tx.query<{
            staff_id: string;
            customers_assigned: number;
            retained_customers: number;
            tickets_handled: number;
            tickets_resolved: number;
            tickets_outstanding: number;
            avg_response_hours: string | null;
            avg_resolution_hours: string | null;
            avg_csat: string | null;
          }>(
            `SELECT pu.id AS staff_id,
                    (SELECT COUNT(*)::int FROM company_assignments ca WHERE ca.staff_id = pu.id) AS customers_assigned,
                    (SELECT COUNT(*)::int
                       FROM company_assignments ca
                       JOIN subscriptions s ON s.tenant_id = ca.company_id
                      WHERE ca.staff_id = pu.id AND s.status IN ('active', 'trialing')) AS retained_customers,
                    -- a ticket is theirs if it is assigned to them or they resolved it; resolved work counts in the
                    -- period it was resolved, and outstanding work is what they hold open now
                    (SELECT COUNT(*)::int FROM support_tickets st
                      WHERE (st.assigned_to = pu.id OR st.resolved_by = pu.id)
                        AND (st.created_at::date BETWEEN $1::date AND $2::date
                             OR st.resolved_at::date BETWEEN $1::date AND $2::date)) AS tickets_handled,
                    (SELECT COUNT(*)::int FROM support_tickets st
                      WHERE COALESCE(st.resolved_by, st.assigned_to) = pu.id AND st.status IN ('resolved', 'closed')
                        AND st.resolved_at::date BETWEEN $1::date AND $2::date) AS tickets_resolved,
                    (SELECT COUNT(*)::int FROM support_tickets st
                      WHERE st.assigned_to = pu.id
                        AND st.status IN ('open', 'in_progress', 'waiting_customer')) AS tickets_outstanding,
                    (SELECT ROUND(AVG(EXTRACT(EPOCH FROM (st.first_responded_at - st.created_at)) / 3600.0)::numeric, 1)::text
                       FROM support_tickets st
                      WHERE st.assigned_to = pu.id AND st.first_responded_at IS NOT NULL
                        AND st.created_at::date BETWEEN $1::date AND $2::date) AS avg_response_hours,
                    (SELECT ROUND(AVG(EXTRACT(EPOCH FROM (st.resolved_at - st.created_at)) / 3600.0)::numeric, 1)::text
                       FROM support_tickets st
                      WHERE COALESCE(st.resolved_by, st.assigned_to) = pu.id AND st.resolved_at IS NOT NULL
                        AND st.resolved_at::date BETWEEN $1::date AND $2::date) AS avg_resolution_hours,
                    (SELECT ROUND(AVG(st.satisfaction_rating)::numeric, 2)::text
                       FROM support_tickets st
                      WHERE COALESCE(st.resolved_by, st.assigned_to) = pu.id AND st.satisfaction_rating IS NOT NULL
                        AND st.resolved_at::date BETWEEN $1::date AND $2::date) AS avg_csat
               FROM platform_users pu
              WHERE pu.status = 'active'`,
            [fromDate, toDate],
          )
        ).rows.map((r) => [r.staff_id, r]),
      );

      const salesTeam = staffRows
        .filter((s) => !filters.department || s.department === filters.department)
        .filter(
          (s) =>
            s.department === 'sales' ||
            (salesAgg.get(s.id)?.total_customers ?? 0) > 0 ||
            BigInt(salesAgg.get(s.id)?.revenue_kobo ?? '0') > 0n,
        )
        .map((s) => {
          const a = salesAgg.get(s.id);
          const t = targets.get(s.id);
          const totalCust = a?.total_customers ?? 0;
          const paying = a?.paying_customers ?? 0;
          const rev = BigInt(a?.revenue_kobo ?? '0');
          const target = BigInt(t?.sales_target_kobo ?? '0');
          const earned = BigInt(a?.comm_earned_kobo ?? '0');
          const paid = BigInt(a?.comm_paid_kobo ?? '0');
          const outstanding = earned > paid ? earned - paid : 0n;
          const conversionRatePct =
            totalCust > 0 ? Math.round((paying / totalCust) * 1000) / 10 : 0;
          const targetAchievedPct =
            target > 0n ? Math.round((Number(rev) / Number(target)) * 1000) / 10 : 0;

          return {
            staffId: s.id,
            name: s.name,
            email: s.email,
            salesCode: s.sales_code,
            commissionBps: s.commission_bps,
            totalCustomers: totalCust,
            freeTrialCustomers: a?.trial_customers ?? 0,
            payingCustomers: paying,
            conversionRatePct,
            totalRevenueKobo: rev.toString(),
            salesTargetKobo: target.toString(),
            targetAchievedPct,
            commissionEarnedKobo: earned.toString(),
            commissionPaidKobo: paid.toString(),
            commissionOutstandingKobo: outstanding.toString(),
          };
        })
        .sort((x, y) => Number(BigInt(y.totalRevenueKobo) - BigInt(x.totalRevenueKobo)))
        .map((row, idx) => ({ rank: idx + 1, ...row }));

      const implementationTeam = staffRows
        .filter((s) => s.department === 'implementation' || implAgg.has(s.id))
        .map((s) => {
          const a = implAgg.get(s.id);
          const t = targets.get(s.id);
          const completed = a?.completed ?? 0;
          const onbTarget = t?.onboarding_target ?? 0;
          return {
            staffId: s.id,
            name: s.name,
            email: s.email,
            customersAssigned: a?.customers_assigned ?? 0,
            customersOnboarded: completed,
            pendingImplementations: a?.pending ?? 0,
            sessionsConducted: a?.sessions_conducted ?? 0,
            avgCompletionDays: a?.avg_days ? Number(a.avg_days) : null,
            onboardingTarget: onbTarget,
            targetAchievedPct: onbTarget > 0 ? Math.round((completed / onbTarget) * 1000) / 10 : 0,
          };
        });

      const customerServiceTeam = staffRows
        .filter(
          (s) =>
            s.department === 'customer_service' ||
            s.role === 'support' ||
            (csAgg.get(s.id)?.tickets_handled ?? 0) > 0,
        )
        .map((s) => {
          const a = csAgg.get(s.id);
          const t = targets.get(s.id);
          const assigned = a?.customers_assigned ?? 0;
          const retained = a?.retained_customers ?? 0;
          return {
            staffId: s.id,
            name: s.name,
            email: s.email,
            customersAssigned: assigned,
            ticketsHandled: a?.tickets_handled ?? 0,
            ticketsResolved: a?.tickets_resolved ?? 0,
            ticketsOutstanding: a?.tickets_outstanding ?? 0,
            avgResponseHours: a?.avg_response_hours ? Number(a.avg_response_hours) : null,
            avgResolutionHours: a?.avg_resolution_hours ? Number(a.avg_resolution_hours) : null,
            avgSatisfaction: a?.avg_csat ? Number(a.avg_csat) : null,
            retentionRatePct: assigned > 0 ? Math.round((retained / assigned) * 1000) / 10 : 0,
            ticketsTarget: t?.tickets_target ?? 0,
            slaHoursTarget: t?.sla_hours_target ? Number(t.sla_hours_target) : 24,
          };
        });

      const totalSalesRevenue = salesTeam.reduce((s, r) => s + BigInt(r.totalRevenueKobo), 0n);
      const totalCommissionEarned = salesTeam.reduce(
        (s, r) => s + BigInt(r.commissionEarnedKobo),
        0n,
      );

      return {
        period: { from: fromDate, to: toDate, year: targetYear, month: targetMonth },
        staffList: allStaff,
        summary: {
          salesRevenueKobo: totalSalesRevenue.toString(),
          salesCustomersAcquired: salesTeam.reduce((s, r) => s + r.totalCustomers, 0),
          salesCommissionEarnedKobo: totalCommissionEarned.toString(),
          implementationsCompleted: implementationTeam.reduce(
            (s, r) => s + r.customersOnboarded,
            0,
          ),
          implementationsPending: implementationTeam.reduce(
            (s, r) => s + r.pendingImplementations,
            0,
          ),
          ticketsResolved: customerServiceTeam.reduce((s, r) => s + r.ticketsResolved, 0),
          ticketsOutstanding: customerServiceTeam.reduce((s, r) => s + r.ticketsOutstanding, 0),
        },
        salesTeam,
        salesHistory,
        implementationTeam,
        customerServiceTeam,
      };
    });
  }

  async updateStaffConfig(
    staff: StaffProfile,
    targetStaffId: string,
    input: { department?: StaffDepartment; salesCode?: string | null; commissionBps?: number },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      try {
        const res = await tx.query<{ id: string; name: string }>(
          `UPDATE platform_users
              SET performance_department = COALESCE($2, performance_department),
                  sales_code = CASE WHEN $3::boolean THEN $4 ELSE sales_code END,
                  commission_bps = COALESCE($5, commission_bps)
            WHERE id = $1
            RETURNING id, name`,
          [
            targetStaffId,
            input.department ?? null,
            input.salesCode !== undefined,
            input.salesCode?.trim().toUpperCase() || null,
            input.commissionBps ?? null,
          ],
        );
        if (res.rows.length === 0)
          throw new DomainError('NOT_FOUND', 404, 'Staff member not found.');
        await this.audit.record(tx, staff, {
          action: 'staff.performance_config_updated',
          entityType: 'platform_user',
          entityId: targetStaffId,
          summary: `Updated performance profile for ${res.rows[0]!.name} (${JSON.stringify(input)})`,
          ip,
        });
        return { ok: true };
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw new DomainError(
            'CONFLICT',
            409,
            'That sales code is already assigned to another staff member.',
          );
        }
        throw e;
      }
    });
  }

  async upsertKpiTarget(
    staff: StaffProfile,
    input: {
      staffId: string;
      periodYear: number;
      periodMonth: number;
      department: StaffDepartment;
      salesTargetKobo?: string;
      customersTarget?: number;
      onboardingTarget?: number;
      ticketsTarget?: number;
      slaHoursTarget?: number;
      notes?: string;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO staff_kpi_targets (
           id, staff_id, period_year, period_month, department,
           sales_target_kobo, customers_target, onboarding_target, tickets_target, sla_hours_target,
           notes, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6::bigint,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (staff_id, period_year, period_month) DO UPDATE SET
           department = EXCLUDED.department,
           sales_target_kobo = EXCLUDED.sales_target_kobo,
           customers_target = EXCLUDED.customers_target,
           onboarding_target = EXCLUDED.onboarding_target,
           tickets_target = EXCLUDED.tickets_target,
           sla_hours_target = EXCLUDED.sla_hours_target,
           notes = EXCLUDED.notes,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
        [
          id,
          input.staffId,
          input.periodYear,
          input.periodMonth,
          input.department,
          input.salesTargetKobo ?? '0',
          input.customersTarget ?? 0,
          input.onboardingTarget ?? 0,
          input.ticketsTarget ?? 0,
          input.slaHoursTarget ?? 24,
          input.notes?.trim() || null,
          staff.id,
        ],
      );
      await this.audit.record(tx, staff, {
        action: 'staff.kpi_target_saved',
        entityType: 'staff_kpi_target',
        entityId: input.staffId,
        summary: `Saved ${input.periodYear}-${String(input.periodMonth).padStart(2, '0')} KPI target for staff ${input.staffId}`,
        ip,
      });

      // A target for this month or a later one also puts the person in that team: setting someone a Customer
      // Service target and still listing them under Operations was the trap. A past month's target moves nobody.
      const thisMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' })
        .format(new Date())
        .slice(0, 7);
      const period = `${input.periodYear}-${String(input.periodMonth).padStart(2, '0')}`;
      let movedFrom: string | null = null;
      if (period >= thisMonth) {
        const moved = await tx.query<{ was: string }>(
          `UPDATE platform_users p SET performance_department = $2
             FROM (SELECT id, performance_department AS was FROM platform_users WHERE id = $1 FOR UPDATE) o
            WHERE p.id = o.id AND o.was IS DISTINCT FROM $2
            RETURNING o.was`,
          [input.staffId, input.department],
        );
        movedFrom = moved.rows[0]?.was ?? null;
        if (movedFrom)
          await this.audit.record(tx, staff, {
            action: 'staff.config_updated',
            entityType: 'platform_user',
            entityId: input.staffId,
            summary: `Moved staff ${input.staffId} from ${movedFrom} to ${input.department} with their ${period} KPI target`,
            ip,
          });
      }
      return { ok: true, movedFrom, department: input.department };
    });
  }

  async upsertImplementation(
    staff: StaffProfile,
    input: {
      tenantId: string;
      staffId: string;
      status: 'pending' | 'in_progress' | 'completed' | 'on_hold';
      sessionsConducted: number;
      notes?: string;
    },
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO staff_implementations (
           id, tenant_id, staff_id, status, sessions_conducted, started_at, completed_at, notes
         ) VALUES (
           $1, $2, $3, $4, $5,
           CASE WHEN $4 IN ('in_progress', 'completed') THEN now() ELSE NULL END,
           CASE WHEN $4 = 'completed' THEN now() ELSE NULL END,
           $6
         )
         ON CONFLICT (tenant_id, staff_id) DO UPDATE SET
           status = EXCLUDED.status,
           sessions_conducted = EXCLUDED.sessions_conducted,
           started_at = COALESCE(staff_implementations.started_at, CASE WHEN EXCLUDED.status IN ('in_progress','completed') THEN now() ELSE NULL END),
           completed_at = CASE WHEN EXCLUDED.status = 'completed' THEN COALESCE(staff_implementations.completed_at, now()) ELSE NULL END,
           notes = COALESCE(EXCLUDED.notes, staff_implementations.notes),
           updated_at = now()`,
        [
          id,
          input.tenantId,
          input.staffId,
          input.status,
          input.sessionsConducted,
          input.notes?.trim() || null,
        ],
      );
      await this.audit.record(tx, staff, {
        action: 'staff.implementation_updated',
        entityType: 'staff_implementation',
        entityId: input.tenantId,
        summary: `Updated implementation status for tenant ${input.tenantId} (${input.status}, ${input.sessionsConducted} sessions)`,
        ip,
      });
      return { ok: true };
    });
  }

  async markCommissionPaid(
    staff: StaffProfile,
    commissionId: string,
    paidReference: string,
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const res = await tx.query<{ id: string }>(
        `UPDATE staff_sales_commissions
            SET status = 'paid', paid_at = now(), paid_reference = $2
          WHERE id = $1 AND status = 'earned'
          RETURNING id`,
        [commissionId, paidReference.trim()],
      );
      if (res.rows.length === 0) {
        throw new DomainError('NOT_FOUND', 404, 'Earned sales commission not found.');
      }
      await this.audit.record(tx, staff, {
        action: 'staff.commission_paid',
        entityType: 'staff_sales_commission',
        entityId: commissionId,
        summary: `Marked staff sales commission ${commissionId} paid (ref ${paidReference.trim()})`,
        ip,
      });
      return { ok: true };
    });
  }

  /**
   * Automatically accrues salesperson commission when a referred/attributed customer pays a subscription.
   */
  async accrueFromPayment(ev: {
    tenantId: string;
    paymentId: string;
    grossAmountKobo: bigint;
    referralCode: string | null;
  }) {
    if (!this.db.enabled || ev.grossAmountKobo <= 0n) return;
    await this.db.tx(async (tx) => {
      const t = (
        await tx.query<{ sales_staff_id: string | null; referral_code: string | null }>(
          `SELECT sales_staff_id, referral_code FROM tenants WHERE id = $1`,
          [ev.tenantId],
        )
      ).rows[0];
      let staffId = t?.sales_staff_id ?? null;
      const code = ev.referralCode ?? t?.referral_code ?? null;

      if (!staffId && code) {
        const match = (
          await tx.query<{ id: string }>(
            `SELECT id FROM platform_users WHERE status = 'active' AND UPPER(sales_code) = UPPER($1) LIMIT 1`,
            [code.trim()],
          )
        ).rows[0];
        if (match) {
          staffId = match.id;
          await tx.query(`UPDATE tenants SET sales_staff_id = $2 WHERE id = $1`, [
            ev.tenantId,
            staffId,
          ]);
        }
      }
      if (!staffId) return;

      const sp = (
        await tx.query<{ commission_bps: number }>(
          `SELECT commission_bps FROM platform_users WHERE id = $1 AND status = 'active'`,
          [staffId],
        )
      ).rows[0];
      if (!sp || sp.commission_bps <= 0) return;

      const amount = (ev.grossAmountKobo * BigInt(sp.commission_bps) + 5000n) / 10000n;
      if (amount <= 0n) return;

      await tx.query(
        `INSERT INTO staff_sales_commissions (
           id, staff_id, tenant_id, payment_id, gross_amount_kobo, commission_bps, commission_amount_kobo, status, notes
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'earned','Auto-accrued from verified subscription payment')
         ON CONFLICT (staff_id, payment_id) WHERE payment_id IS NOT NULL DO NOTHING`,
        [
          randomUUID(),
          staffId,
          ev.tenantId,
          ev.paymentId,
          ev.grossAmountKobo.toString(),
          sp.commission_bps,
          amount.toString(),
        ],
      );
    });
  }

  async exportExcel(filters: PerformanceFilters): Promise<Buffer> {
    const data = await this.getAnalytics(filters);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Barakah Suite Admin Console';

    const s1 = wb.addWorksheet('Sales Team');
    s1.addRow([
      'Rank',
      'Staff Name',
      'Sales Code',
      'Total Customers',
      'Free Trial',
      'Paying',
      'Conversion %',
      'Revenue (NGN)',
      'Target (NGN)',
      'Target Achieved %',
      'Commission Earned (NGN)',
      'Commission Paid (NGN)',
      'Commission Outstanding (NGN)',
    ]);
    for (const r of data.salesTeam) {
      s1.addRow([
        r.rank,
        r.name,
        r.salesCode ?? '',
        r.totalCustomers,
        r.freeTrialCustomers,
        r.payingCustomers,
        r.conversionRatePct,
        Number(BigInt(r.totalRevenueKobo)) / 100,
        Number(BigInt(r.salesTargetKobo)) / 100,
        r.targetAchievedPct,
        Number(BigInt(r.commissionEarnedKobo)) / 100,
        Number(BigInt(r.commissionPaidKobo)) / 100,
        Number(BigInt(r.commissionOutstandingKobo)) / 100,
      ]);
    }

    const s2 = wb.addWorksheet('Implementation Team');
    s2.addRow([
      'Staff Name',
      'Customers Assigned',
      'Onboarded (Completed)',
      'Pending',
      'Sessions Conducted',
      'Avg Completion (Days)',
      'Target',
      'Target Achieved %',
    ]);
    for (const r of data.implementationTeam) {
      s2.addRow([
        r.name,
        r.customersAssigned,
        r.customersOnboarded,
        r.pendingImplementations,
        r.sessionsConducted,
        r.avgCompletionDays ?? '',
        r.onboardingTarget,
        r.targetAchievedPct,
      ]);
    }

    const s3 = wb.addWorksheet('Customer Service Team');
    s3.addRow([
      'Staff Name',
      'Customers Assigned',
      'Tickets Handled',
      'Resolved',
      'Outstanding',
      'Avg Response (Hrs)',
      'Avg Resolution (Hrs)',
      'CSAT (/5)',
      'Retention %',
    ]);
    for (const r of data.customerServiceTeam) {
      s3.addRow([
        r.name,
        r.customersAssigned,
        r.ticketsHandled,
        r.ticketsResolved,
        r.ticketsOutstanding,
        r.avgResponseHours ?? '',
        r.avgResolutionHours ?? '',
        r.avgSatisfaction ?? '',
        r.retentionRatePct,
      ]);
    }

    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  async exportPdf(filters: PerformanceFilters): Promise<Buffer> {
    const data = await this.getAnalytics(filters);
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ margin: 40, size: 'A4' });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fontSize(16).text('Barakah Suite — Staff Performance Analytics', { underline: true });
      doc.fontSize(10).text(`Period: ${data.period.from} to ${data.period.to}`).moveDown(0.8);

      doc.fontSize(12).text('1. Sales Team Leaderboard');
      if (data.salesTeam.length === 0) {
        doc.fontSize(9).text('No sales records in this period.');
      } else {
        for (const r of data.salesTeam) {
          doc
            .fontSize(9)
            .text(
              `#${r.rank} ${r.name} | Customers: ${r.totalCustomers} (${r.payingCustomers} paying, ${r.conversionRatePct}%) | Revenue: ${formatNairaPlain(r.totalRevenueKobo)} | Target: ${r.targetAchievedPct}% | Comm Earned: ${formatNairaPlain(r.commissionEarnedKobo)} (Outstanding: ${formatNairaPlain(r.commissionOutstandingKobo)})`,
            );
        }
      }
      doc.moveDown(0.8);

      doc.fontSize(12).text('2. Implementation Team');
      if (data.implementationTeam.length === 0) {
        doc.fontSize(9).text('No implementation records in this period.');
      } else {
        for (const r of data.implementationTeam) {
          doc
            .fontSize(9)
            .text(
              `${r.name} | Assigned: ${r.customersAssigned} | Onboarded: ${r.customersOnboarded} | Pending: ${r.pendingImplementations} | Sessions: ${r.sessionsConducted} | Avg Days: ${r.avgCompletionDays ?? 'N/A'}`,
            );
        }
      }
      doc.moveDown(0.8);

      doc.fontSize(12).text('3. Customer Service Team');
      if (data.customerServiceTeam.length === 0) {
        doc.fontSize(9).text('No customer service records in this period.');
      } else {
        for (const r of data.customerServiceTeam) {
          doc
            .fontSize(9)
            .text(
              `${r.name} | Assigned: ${r.customersAssigned} | Tickets: ${r.ticketsHandled} (${r.ticketsResolved} resolved, ${r.ticketsOutstanding} open) | Resp: ${r.avgResponseHours ?? 'N/A'}h | Res: ${r.avgResolutionHours ?? 'N/A'}h | CSAT: ${r.avgSatisfaction ?? 'N/A'}/5 | Retention: ${r.retentionRatePct}%`,
            );
        }
      }

      doc.end();
    });
  }
}
