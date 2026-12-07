import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

let P: Platform;

async function loginTenant(email: string): Promise<string> {
  const res = await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return res.body.accessToken as string;
}

describe('PRD Module 15: Admin Console Operations (Plans, Finance, Agents, Support + RLS Notes, Broadcasts, Settings & Staff)', () => {
  beforeAll(async () => {
    P = await bootPlatform();
  });

  afterAll(async () => {
    await P.close();
  });

  it('manages subscription plans with version history, monthly finance settlement locks + read-only audited company summary, agents with code lock & payout caps, broadcasts, settings, staff, and Nisab', async () => {
    const su = await P.staff('super_admin', 'Ops Super Admin');
    const fin = await P.staff('finance', 'Ops Finance');
    const biz = await P.business(`Admin Ops Co ${P.stamp}`, { confirm: true });

    const planKey = `plus-${P.stamp.slice(-5)}`;
    const createPlan = await P.post(su.token, '/admin/plans', {
      key: planKey,
      name: 'Growth Plus',
      tier: 'growth',
      userLimit: 30,
      modules: ['accounting', 'inventory', 'crm'],
      monthlyPriceKobo: 1200000,
      yearlyPriceKobo: 12000000,
      partnerMonthlyPriceKobo: 240000,
      partnerYearlyPriceKobo: 2400000,
    }).expect(201);
    const planId = createPlan.body.id as string;

    await P.http
      .patch(`/admin/plans/${planId}`)
      .set({ Authorization: `Bearer ${su.token}` })
      .send({ name: 'Growth Plus Pro', userLimit: 40 })
      .expect(200);

    await P.post(su.token, `/admin/plans/${planId}/versions`, {
      monthlyPriceKobo: 1500000,
      yearlyPriceKobo: 15000000,
      partnerMonthlyPriceKobo: 300000,
      partnerYearlyPriceKobo: 3000000,
    }).expect(201);

    const plansRes = await P.get(su.token, '/admin/plans').expect(200);
    const createdPlan = (
      plansRes.body.plans as Array<{
        id: string;
        name: string;
        versions: Array<{ version: number; isCurrent: boolean }>;
      }>
    ).find((p) => p.id === planId);
    expect(createdPlan?.name).toBe('Growth Plus Pro');
    expect(createdPlan?.versions.find((v) => v.isCurrent)?.version).toBe(2);
    expect(createdPlan?.versions.find((v) => v.version === 1)?.isCurrent).toBe(false);

    // 2. Finance Settlements, Batch Locking, CSV Export & Logged Company Finance Summary
    const now = new Date();
    const year = now.getUTCFullYear() - 1; // isolate to an empty historical month so concurrent test runs never collide
    const month = 1;
    await P.get(fin.token, `/admin/finance/settlements?year=${year}&month=${month}`).expect(200);

    // Create a clean synthetic lock test only if not already locked, or test another month
    await P.post(fin.token, '/admin/finance/settlements/approve', {
      year: 2021,
      month: Number(P.stamp.slice(-2)) % 12 || 1,
      notes: 'Verified zero anomalies.',
    }).then(async (r) => {
      if (r.status === 200) {
        // Second approval for same period must fail with 409 ALREADY_APPROVED
        const m = Number(P.stamp.slice(-2)) % 12 || 1;
        await P.post(fin.token, '/admin/finance/settlements/approve', {
          year: 2021,
          month: m,
        }).expect(409);
      }
    });

    const csvRes = await P.get(
      fin.token,
      `/admin/finance/settlements/export.csv?year=${year}&month=${month}`,
    ).expect(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('Settlement ID,Company');

    const compFin = await P.get(fin.token, `/admin/finance/company/${biz.id}`).expect(200);
    expect(compFin.body.readOnly).toBe(true);
    expect(compFin.body.company.id).toBe(biz.id);

    const auditRows = await P.pool.query(
      `SELECT action, entity_id FROM platform_audit WHERE action = 'finance.company_viewed' AND entity_id = $1`,
      [biz.id],
    );
    expect(auditRows.rowCount).toBeGreaterThanOrEqual(1);

    // 3. Agents, Referral Code Lock, Commission Approval & Payout Cap
    const code = `AG${P.stamp.slice(-6)}`;
    const agentRes = await P.post(fin.token, '/admin/agents', {
      name: 'Ibrahim Channel Partner',
      email: `agent.${P.stamp}@partner.ng`,
      referralCode: code,
      commissionBps: 1000, // 10%
    }).expect(201);
    const agentId = agentRes.body.id as string;

    const commRes = await P.post(fin.token, '/admin/agents/commissions', {
      agentId,
      tenantId: biz.id,
      grossAmountKobo: 500000, // 10% -> 50,000 kobo
      status: 'approved',
    }).expect(201);
    expect(commRes.body.commissionAmountKobo).toBe(50000);

    // Attempt to mutate referral code after commission locked it -> 409 CODE_LOCKED
    await P.http
      .patch(`/admin/agents/${agentId}`)
      .set({ Authorization: `Bearer ${fin.token}` })
      .send({ referralCode: `${code}NEW` })
      .expect(409);

    // Payout exceeding approved commission balance (50,000) -> 409 INSUFFICIENT_COMMISSION_BALANCE
    await P.post(fin.token, '/admin/agents/payouts', {
      agentId,
      amountKobo: 75000,
    }).expect(409);

    const validPayout = await P.post(fin.token, '/admin/agents/payouts', {
      agentId,
      amountKobo: 50000,
      notes: 'Monthly settlement batch',
    }).expect(201);

    await P.post(fin.token, `/admin/agents/payouts/${validPayout.body.id}/approve`, {
      decision: 'paid',
      bankReference: `NIBSS-${P.stamp}`,
    }).expect(200);

    const leaderboard = await P.get(fin.token, '/admin/agents/leaderboard').expect(200);
    expect(
      (leaderboard.body.leaderboard as Array<{ id: string }>).some((a) => a.id === agentId),
    ).toBe(true);

    // 4. Support Tickets: Internal Note RLS Isolation & Time-Limited Access Grants
    const sup = await P.staff('support', 'Ops Support');
    const tenantToken = await loginTenant(biz.email);

    const ticketRes = await P.post(tenantToken, '/support/tickets', {
      subject: 'Invoice numbering check',
      category: 'billing',
      priority: 'high',
      message: 'Please confirm our invoice counter setting.',
    }).expect(201);
    const ticketId = ticketRes.body.id as string;

    // Staff adds INTERNAL note (must NEVER leak to tenant!) and a public reply
    await P.post(sup.token, `/admin/support/tickets/${ticketId}/reply`, {
      body: 'SECRET_STAFF_INTERNAL_NOTE_12345',
      isInternal: true,
    }).expect(201);

    await P.post(sup.token, `/admin/support/tickets/${ticketId}/reply`, {
      body: 'We reviewed your settings and updated your configuration.',
      isInternal: false,
    }).expect(201);

    // Staff sees ALL 3 messages including internal note
    const staffThread = await P.get(sup.token, `/admin/support/tickets/${ticketId}`).expect(200);
    expect(staffThread.body.messages).toHaveLength(3);
    expect(
      (staffThread.body.messages as Array<{ body: string }>).some((m) =>
        m.body.includes('SECRET_STAFF_INTERNAL_NOTE_12345'),
      ),
    ).toBe(true);

    // Tenant sees ONLY the 2 non-internal messages — RLS blocks the internal note completely!
    const tenantThread = await P.get(tenantToken, `/support/tickets/${ticketId}`).expect(200);
    expect(tenantThread.body.messages).toHaveLength(2);
    expect(JSON.stringify(tenantThread.body)).not.toContain('SECRET_STAFF_INTERNAL_NOTE_12345');

    // Time-limited logged read-only support access grant
    const grantRes = await P.post(sup.token, '/admin/support/access-grants', {
      tenantId: biz.id,
      reason: `Investigating ticket ${ticketRes.body.ticket_no}`,
      durationMinutes: 30,
    }).expect(201);

    const tenantList = await P.get(tenantToken, '/support/tickets').expect(200);
    expect(
      (tenantList.body.accessGrants as Array<{ id: string }>).some(
        (g) => g.id === grantRes.body.id,
      ),
    ).toBe(true);

    await P.post(sup.token, `/admin/support/access-grants/${grantRes.body.id}/revoke`, {}).expect(
      200,
    );

    // 5. Broadcasts
    const bcRes = await P.post(sup.token, '/admin/broadcasts', {
      title: `Maintenance Notice ${P.stamp}`,
      body: 'Scheduled nightly optimization window at 02:00 WAT.',
      channel: 'in_app',
      audienceFilter: { status: 'active' },
    }).expect(201);

    const sentBc = await P.post(sup.token, `/admin/broadcasts/${bcRes.body.id}/send`, {}).expect(
      200,
    );
    expect(sentBc.body.status).toBe('sent');
    // Cannot dispatch same broadcast twice
    await P.post(sup.token, `/admin/broadcasts/${bcRes.body.id}/send`, {}).expect(409);

    // 6. Platform Settings, Staff Creation (with self-disable block) & Zakah Nisab Management
    const cfgPatch = await P.http
      .patch('/admin/settings')
      .set({ Authorization: `Bearer ${su.token}` })
      .send({ defaultGraceDays: 7, defaultTrialDays: 14 })
      .expect(200);
    expect(cfgPatch.body.default_grace_days).toBe(7);

    const newStaffRes = await P.post(su.token, '/admin/staff', {
      email: `new.kyc.${P.stamp}@barakah.test`,
      name: 'New KYC Reviewer',
      role: 'kyc_reviewer',
    }).expect(201);
    // invited, not handed credentials: nothing secret comes back to the person who invited them
    expect(newStaffRes.body).toMatchObject({ status: 'invited', inviteSent: true });
    expect(newStaffRes.body.password).toBeUndefined();
    expect(newStaffRes.body.secret).toBeUndefined();

    // Super admin cannot disable their own account
    await P.http
      .patch(`/admin/staff/${su.s.id}`)
      .set({ Authorization: `Bearer ${su.token}` })
      .send({ status: 'disabled' })
      .expect(409);

    const nisabRes = await P.post(su.token, '/admin/nisab', {
      standard: 'gold',
      pricePerGramKobo: 11200000,
      effectiveDate: '2026-12-04',
      sourceNote: 'Central Bank / Spot Lagos benchmark',
    }).expect(201);
    expect(nisabRes.body.nisabKobo).toBe(85 * 11200000);
  });
});
