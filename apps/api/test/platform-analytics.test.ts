import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migratorPool } from './helpers.js';
import { bootPlatform, type Platform } from './platform-helpers.js';

// FEAT-07: revenue trend, churn, trial-to-paid conversion and module usage for platform staff.
let P: Platform;
const admin = migratorPool();
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
  await admin.end();
});

interface Analytics {
  mrr: Array<{ month: string; mrrKobo: string; payingCompanies: number }>;
  churn: Array<{ month: string; payingAtStart: number; churned: number; rate: number | null }>;
  conversion: Array<{ month: string; trials: number; converted: number; stillTrialing: number }>;
  conversionSummary: { trialsEnded: number; converted: number; medianDaysToPay: number | null };
  modules: Array<{
    key: string;
    activeCompanies: number;
    entitledCompanies: number;
    actions: number;
  }>;
}

/** Records a paid monthly invoice for the company's current plan, paid at the given time. */
async function pay(tenantId: string, paidAt: string) {
  const s = (
    await admin.query(
      `SELECT s.id, s.plan_version_id, pv.monthly_price FROM subscriptions s
         JOIN plan_versions pv ON pv.id = s.plan_version_id WHERE s.tenant_id = $1`,
      [tenantId],
    )
  ).rows[0];
  const ref = `an-${tenantId.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const inv = (
    await admin.query(
      `INSERT INTO billing_invoices (id, tenant_id, number, subscription_id, plan_version_id, kind, billing_period,
                                     amount, vat, total, status, reference, due_at, paid_at, created_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, 'initial', 'monthly', $5, 0, $5, 'paid', $2, $6, $6, $6)
       RETURNING id`,
      [tenantId, ref, s.id, s.plan_version_id, s.monthly_price, paidAt],
    )
  ).rows[0].id;
  await admin.query(
    `INSERT INTO billing_payments (id, tenant_id, invoice_id, provider, provider_ref, amount, currency, paid_at)
     VALUES (gen_random_uuid(), $1, $2, 'test', $3, $4, 'NGN', $5)`,
    [tenantId, inv, ref, s.monthly_price, paidAt],
  );
  return BigInt(s.monthly_price);
}

describe('platform analytics [FEAT-07]', () => {
  it('only staff who may read finance see it', async () => {
    const support = await P.staff('support', 'Support Analyst');
    await P.get(support.token, '/admin/analytics').expect(403);
    const finance = await P.staff('super_admin', 'Finance Analyst');
    const r = await P.get(finance.token, '/admin/analytics?months=6').expect(200);
    expect(r.body.mrr).toHaveLength(6);
    expect(r.body.churn).toHaveLength(6);
    expect(r.body.conversion).toHaveLength(6);
    await P.get(finance.token, '/admin/analytics?months=99').expect(422);
  });

  it('counts revenue, conversions, churn and module use from what businesses did', async () => {
    const { token } = await P.staff('super_admin', 'Numbers Person');
    const before = (await P.get(token, '/admin/analytics').expect(200)).body as Analytics;

    // a business that started a trial this month and paid
    const payer = await P.business(`Paying Co ${Date.now()}`, { confirm: true });
    const price = await pay(payer.id, new Date().toISOString());
    // a business that paid once, ten days before last month began, and did not renew: paying at the start of last
    // month, gone by its end
    const lapsed = await P.business(`Lapsed Co ${Date.now()}`, { confirm: true });
    const now = new Date();
    const lastMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    await pay(lapsed.id, new Date(lastMonthStart.getTime() - 10 * 86_400_000).toISOString());
    // the payer works in CRM
    await admin.query(
      `INSERT INTO audit_log (id, tenant_id, actor_type, module, action, category, source, created_at)
       VALUES (gen_random_uuid(), $1, 'tenant_user', 'crm', 'create', 'data', 'web', now()),
              (gen_random_uuid(), $1, 'tenant_user', 'crm', 'update', 'data', 'web', now())`,
      [payer.id],
    );

    const after = (await P.get(token, '/admin/analytics').expect(200)).body as Analytics;
    const last = (a: Analytics) => a.mrr[a.mrr.length - 1]!;
    expect(BigInt(last(after).mrrKobo) - BigInt(last(before).mrrKobo)).toBeGreaterThanOrEqual(
      price,
    );
    expect(last(after).payingCompanies - last(before).payingCompanies).toBeGreaterThanOrEqual(1);

    const conv = (a: Analytics) => a.conversion[a.conversion.length - 1]!;
    expect(conv(after).trials - conv(before).trials).toBeGreaterThanOrEqual(2);
    expect(conv(after).converted - conv(before).converted).toBeGreaterThanOrEqual(2);

    const prev = (a: Analytics) => a.churn[a.churn.length - 2]!;
    expect(prev(after).payingAtStart - prev(before).payingAtStart).toBeGreaterThanOrEqual(1);
    expect(prev(after).churned - prev(before).churned).toBeGreaterThanOrEqual(1);
    expect(prev(after).rate).toBeGreaterThan(0);

    const crm = (a: Analytics) => a.modules.find((m) => m.key === 'crm')!;
    expect(crm(after).activeCompanies - crm(before).activeCompanies).toBeGreaterThanOrEqual(1);
    expect(crm(after).actions - crm(before).actions).toBeGreaterThanOrEqual(2);
    expect(after.modules.every((m) => m.entitledCompanies >= 0)).toBe(true);
  });
});
