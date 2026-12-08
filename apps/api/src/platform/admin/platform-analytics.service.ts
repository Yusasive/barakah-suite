import { Inject, Injectable } from '@nestjs/common';
import { PlatformDbService } from './platform-db.service.js';

const TZ = `'Africa/Lagos'`;

/** The modules whose use is measured, with the plan module that grants each (procurement comes with inventory). */
export const MEASURED_MODULES: Array<{ key: string; label: string; planModule: string }> = [
  { key: 'accounting', label: 'Accounting', planModule: 'accounting' },
  { key: 'inventory', label: 'Inventory', planModule: 'inventory' },
  { key: 'procurement', label: 'Procurement', planModule: 'inventory' },
  { key: 'hr', label: 'HR', planModule: 'hr' },
  { key: 'payroll', label: 'Payroll', planModule: 'payroll' },
  { key: 'islamic', label: 'Halal finance', planModule: 'islamic' },
  { key: 'crm', label: 'CRM', planModule: 'crm' },
  { key: 'assets', label: 'Fixed assets', planModule: 'assets' },
  { key: 'projects', label: 'Projects', planModule: 'projects' },
  { key: 'documents', label: 'Documents', planModule: 'documents' },
  { key: 'funding', label: 'Funding', planModule: 'funding' },
  { key: 'budgeting', label: 'Budgeting', planModule: 'budgeting' },
  { key: 'qhse', label: 'QHSE', planModule: 'qhse' },
];

export interface Analytics {
  asOf: string;
  /** monthly recurring revenue at the end of each month (now, for this month), in kobo */
  mrr: Array<{ month: string; mrrKobo: string; payingCompanies: number }>;
  /** paying companies at the start of each month that were no longer paying at its end */
  churn: Array<{ month: string; payingAtStart: number; churned: number; rate: number | null }>;
  /** businesses that started a trial each month, and how many have paid since */
  conversion: Array<{
    month: string;
    trials: number;
    converted: number;
    stillTrialing: number;
    rate: number | null;
  }>;
  conversionSummary: {
    trialsEnded: number;
    converted: number;
    rate: number | null;
    medianDaysToPay: number | null;
  };
  /** the last 30 days: businesses doing work in each module, against businesses whose plan includes it */
  modules: Array<{
    key: string;
    label: string;
    activeCompanies: number;
    entitledCompanies: number;
    actions: number;
    rate: number | null;
    storageBytes: number;
    rowCount: number;
  }>;
  storage: {
    totalDatabaseBytes: number;
    trackedModulesBytes: number;
    coreAndPlatformBytes: number;
  };
}

function moduleForTable(table: string): string | null {
  const t = table.toLowerCase();
  if (
    /^(accounts|journal_|sales_invoice|credit_note|receipt|bill|supplier_credit|supplier_payment|payables_|expense_claim|requisition|bank_|contact|tax_|fiscal_|payment_method|waybill)/.test(
      t,
    )
  )
    return 'accounting';
  if (/^(item|warehouse|stock_)/.test(t)) return 'inventory';
  if (/^(purchase_|grn|goods_received|rfq|vendor_)/.test(t)) return 'procurement';
  if (/^(employee|department|designation|leave_|attendance|shift|hr_|job_|performance_)/.test(t))
    return 'hr';
  if (/^(payroll_|payslip|salary_|statutory_)/.test(t)) return 'payroll';
  if (/^(zakah_|islamic_|waqf_|qard_hasan|takaful_|halal_)/.test(t)) return 'islamic';
  if (/^crm_/.test(t)) return 'crm';
  if (/^(fixed_asset|asset_|depreciation_)/.test(t)) return 'assets';
  if (/^project/.test(t)) return 'projects';
  if (/^(attachment|document)/.test(t)) return 'documents';
  if (/^(funding_|financing_|amanah_|kyc_|investment_|afcr_)/.test(t)) return 'funding';
  if (/^budget/.test(t)) return 'budgeting';
  if (/^qhse_/.test(t)) return 'qhse';
  return null;
}

const ratio = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/**
 * Platform analytics (FEAT-07). Subscriptions keep only their current state, so revenue and churn over time are read
 * from paid invoices: each one keeps a company paying from its payment until its period ends, plus the grace days a
 * late renewal is allowed. MRR counts each company's latest paid plan at its list price, a yearly plan as a twelfth.
 */
@Injectable()
export class PlatformAnalyticsService {
  constructor(@Inject(PlatformDbService) private readonly db: PlatformDbService) {}

  get(months = 12): Promise<Analytics> {
    return this.db.tx(async (tx) => {
      // one row per paid invoice: from when it was paid, until when it keeps the company paying
      const paid = `
        SELECT bi.tenant_id, p.paid_at,
               p.paid_at + (CASE bi.billing_period WHEN 'yearly' THEN interval '1 year' ELSE interval '1 month' END)
                         + make_interval(days => COALESCE(s.grace_days, 7)) AS covered_until,
               CASE bi.billing_period WHEN 'yearly' THEN pv.yearly_price / 12.0 ELSE pv.monthly_price END AS mrr
          FROM billing_invoices bi
          JOIN billing_payments p ON p.invoice_id = bi.id
          JOIN plan_versions pv ON pv.id = bi.plan_version_id
          LEFT JOIN subscriptions s ON s.tenant_id = bi.tenant_id
         WHERE bi.status = 'paid' AND bi.total > 0`;
      // the months, each with its start and end instant (this month ends now)
      const span = `
        SELECT to_char(m, 'YYYY-MM') AS month,
               (m AT TIME ZONE ${TZ}) AS starts,
               LEAST(((m + interval '1 month') AT TIME ZONE ${TZ}), now()) AS ends
          FROM generate_series(
                 date_trunc('month', now() AT TIME ZONE ${TZ}) - make_interval(months => $1::int - 1),
                 date_trunc('month', now() AT TIME ZONE ${TZ}),
                 interval '1 month') AS m`;

      const mrr = (
        await tx.query(
          `WITH paid AS (${paid}), span AS (${span})
           SELECT span.month, COALESCE(round(sum(x.mrr)), 0)::bigint::text AS mrr, count(x.tenant_id)::int AS paying
             FROM span
             LEFT JOIN LATERAL (
               SELECT DISTINCT ON (tenant_id) tenant_id, mrr FROM paid
                WHERE paid_at <= span.ends AND covered_until > span.ends
                ORDER BY tenant_id, paid_at DESC
             ) x ON true
            GROUP BY span.month ORDER BY span.month`,
          [months],
        )
      ).rows as Array<{ month: string; mrr: string; paying: number }>;

      const churn = (
        await tx.query(
          `WITH paid AS (${paid}), span AS (${span})
           SELECT span.month,
                  count(DISTINCT a.tenant_id)::int AS at_start,
                  count(DISTINCT a.tenant_id) FILTER (WHERE NOT EXISTS (
                    SELECT 1 FROM paid b WHERE b.tenant_id = a.tenant_id AND b.paid_at <= span.ends AND b.covered_until > span.ends
                  ))::int AS churned
             FROM span
             LEFT JOIN paid a ON a.paid_at <= span.starts AND a.covered_until > span.starts
            GROUP BY span.month ORDER BY span.month`,
          [months],
        )
      ).rows as Array<{ month: string; at_start: number; churned: number }>;

      const conversion = (
        await tx.query(
          `WITH span AS (${span}),
                trials AS (
                  SELECT s.tenant_id, s.created_at, s.trial_ends_at,
                         (SELECT min(p.paid_at) FROM billing_payments p
                            JOIN billing_invoices bi ON bi.id = p.invoice_id
                           WHERE p.tenant_id = s.tenant_id AND bi.total > 0) AS first_paid
                    FROM subscriptions s WHERE s.trial_ends_at IS NOT NULL)
           SELECT span.month,
                  count(t.tenant_id)::int AS trials,
                  count(t.first_paid)::int AS converted,
                  count(t.tenant_id) FILTER (WHERE t.first_paid IS NULL AND t.trial_ends_at > now())::int AS trialing
             FROM span
             LEFT JOIN trials t ON t.created_at >= span.starts AND t.created_at < span.ends
            GROUP BY span.month ORDER BY span.month`,
          [months],
        )
      ).rows as Array<{ month: string; trials: number; converted: number; trialing: number }>;

      const summary = (
        await tx.query(
          `WITH trials AS (
             SELECT s.tenant_id, s.created_at,
                    (SELECT min(p.paid_at) FROM billing_payments p
                       JOIN billing_invoices bi ON bi.id = p.invoice_id
                      WHERE p.tenant_id = s.tenant_id AND bi.total > 0) AS first_paid
               FROM subscriptions s
              WHERE s.trial_ends_at IS NOT NULL AND s.trial_ends_at <= now()
                AND s.created_at >= now() - make_interval(months => $1::int))
           SELECT count(*)::int AS ended, count(first_paid)::int AS converted,
                  percentile_cont(0.5) WITHIN GROUP (
                    ORDER BY extract(epoch FROM first_paid - created_at) / 86400
                  ) FILTER (WHERE first_paid IS NOT NULL) AS median_days
             FROM trials`,
          [months],
        )
      ).rows[0] as { ended: number; converted: number; median_days: number | null };

      const usage = (
        await tx.query(
          `SELECT module, count(DISTINCT tenant_id)::int AS companies, count(*)::int AS actions
             FROM audit_log
            WHERE created_at >= now() - interval '30 days'
              AND actor_type = 'tenant_user' AND tenant_id IS NOT NULL
              AND category IN ('data', 'financial')
              AND module = ANY($1::text[])
            GROUP BY module`,
          [MEASURED_MODULES.map((m) => m.key)],
        )
      ).rows as Array<{ module: string; companies: number; actions: number }>;
      const entitled = (
        await tx.query(
          `SELECT mod, count(*)::int AS companies
             FROM subscriptions s
             JOIN plan_versions pv ON pv.id = s.plan_version_id
             JOIN plans p ON p.id = pv.plan_id
             JOIN tenants t ON t.id = s.tenant_id AND t.status = 'active'
             CROSS JOIN LATERAL unnest(p.modules) AS mod
            WHERE s.status IN ('trialing', 'active', 'past_due')
            GROUP BY mod`,
        )
      ).rows as Array<{ mod: string; companies: number }>;
      const used = new Map(usage.map((u) => [u.module, u]));
      const has = new Map(entitled.map((e) => [e.mod, e.companies]));

      // Measure actual PostgreSQL disk footprint (tables + indexes + TOAST) per module
      const [dbSizeRes, tableSizesRes] = await Promise.all([
        tx.query<{ db_bytes: string }>(
          `SELECT pg_database_size(current_database())::bigint::text AS db_bytes`,
        ),
        tx.query<{ relname: string; total_bytes: string; est_rows: string }>(
          `SELECT c.relname,
                  pg_total_relation_size(c.oid)::bigint::text AS total_bytes,
                  GREATEST(COALESCE(c.reltuples, 0), 0)::bigint::text AS est_rows
             FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r'`,
        ),
      ]);
      const storageByMod = new Map<string, { bytes: number; rows: number }>();
      let trackedModulesBytes = 0;
      for (const row of tableSizesRes.rows) {
        const mod = moduleForTable(row.relname);
        if (!mod) continue;
        const bytes = Number(row.total_bytes || 0);
        const rows = Number(row.est_rows || 0);
        trackedModulesBytes += bytes;
        const cur = storageByMod.get(mod) ?? { bytes: 0, rows: 0 };
        cur.bytes += bytes;
        cur.rows += rows;
        storageByMod.set(mod, cur);
      }
      const totalDatabaseBytes = Number(dbSizeRes.rows[0]?.db_bytes || 0);
      const coreAndPlatformBytes = Math.max(0, totalDatabaseBytes - trackedModulesBytes);

      return {
        asOf: new Date().toISOString(),
        mrr: mrr.map((r) => ({ month: r.month, mrrKobo: r.mrr, payingCompanies: r.paying })),
        churn: churn.map((r) => ({
          month: r.month,
          payingAtStart: r.at_start,
          churned: r.churned,
          rate: ratio(r.churned, r.at_start),
        })),
        conversion: conversion.map((r) => ({
          month: r.month,
          trials: r.trials,
          converted: r.converted,
          stillTrialing: r.trialing,
          rate: ratio(r.converted, r.trials - r.trialing),
        })),
        conversionSummary: {
          trialsEnded: summary.ended,
          converted: summary.converted,
          rate: ratio(summary.converted, summary.ended),
          medianDaysToPay:
            summary.median_days == null ? null : Math.round(Number(summary.median_days) * 10) / 10,
        },
        storage: {
          totalDatabaseBytes,
          trackedModulesBytes,
          coreAndPlatformBytes,
        },
        modules: MEASURED_MODULES.map((m) => {
          const u = used.get(m.key);
          const e = has.get(m.planModule) ?? 0;
          const st = storageByMod.get(m.key);
          return {
            key: m.key,
            label: m.label,
            activeCompanies: u?.companies ?? 0,
            entitledCompanies: e,
            actions: u?.actions ?? 0,
            rate: ratio(u?.companies ?? 0, e),
            storageBytes: st?.bytes ?? 0,
            rowCount: st?.rows ?? 0,
          };
        }).sort(
          (a, b) =>
            b.activeCompanies - a.activeCompanies ||
            b.storageBytes - a.storageBytes ||
            a.label.localeCompare(b.label),
        ),
      };
    });
  }
}
