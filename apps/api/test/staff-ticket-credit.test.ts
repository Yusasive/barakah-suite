import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());

describe('support tickets count for the staff member who did the work', () => {
  it('an unassigned ticket that a member answers and resolves is credited to them, with response time', async () => {
    const su = await P.staff('super_admin', 'Kpi Boss');
    const agent = await P.staff('support', `Ayo Agent ${P.stamp}`);
    const biz = await P.business(`Ticket Credit Co ${P.stamp}`, { confirm: true });
    const tenant = (
      await P.http.post('/auth/login').send({ email: biz.email, password: PASSWORD }).expect(200)
    ).body.accessToken as string;
    const ticket = (
      await P.post(tenant, '/support/tickets', {
        subject: 'No logos on reports',
        category: 'technical',
        priority: 'low',
        message: 'Our logo is missing on the budgeting and reports pages.',
      }).expect(201)
    ).body as { id: string };

    // a rating before it is resolved is refused
    expect(
      (await P.post(tenant, `/support/tickets/${ticket.id}/rating`, { rating: 5 }).expect(409)).body
        .code,
    ).toBe('NOT_RESOLVED');

    // nobody assigned it; the agent answers and resolves it
    await P.post(agent.token, `/admin/support/tickets/${ticket.id}/reply`, {
      body: 'Thanks, we are fixing it now.',
      isInternal: false,
    }).expect(201);
    await P.http
      .patch(`/admin/support/tickets/${ticket.id}`)
      .set({ Authorization: `Bearer ${agent.token}` })
      .send({ status: 'resolved' })
      .expect(200);

    const row = (
      await P.pool.query(
        `SELECT assigned_to, resolved_by, resolved_at IS NOT NULL AS resolved, first_responded_at IS NOT NULL AS answered
           FROM support_tickets WHERE id = $1`,
        [ticket.id],
      )
    ).rows[0];
    expect(row).toMatchObject({
      assigned_to: agent.s.id,
      resolved_by: agent.s.id,
      resolved: true,
      answered: true,
    });

    const kpi = (
      await P.get(su.token, `/admin/staff-performance?from=${today()}&to=${today()}`).expect(200)
    ).body as {
      customerServiceTeam: Array<{
        staffId: string;
        ticketsResolved: number;
        ticketsOutstanding: number;
        avgResponseHours: string | null;
      }>;
    };
    const me = kpi.customerServiceTeam.find((r) => r.staffId === agent.s.id);
    expect(me).toMatchObject({ ticketsResolved: 1, ticketsOutstanding: 0 });
    expect(me?.avgResponseHours).not.toBeNull();

    // the business rates it: that is the CSAT staff performance shows, and staff see the comment on the ticket
    await P.post(tenant, `/support/tickets/${ticket.id}/rating`, { rating: 6 }).expect(422);
    await P.post(tenant, `/support/tickets/${ticket.id}/rating`, {
      rating: 4,
      comment: 'Quick and clear.',
    }).expect(200);
    const rated = (
      await P.get(su.token, `/admin/staff-performance?from=${today()}&to=${today()}`).expect(200)
    ).body.customerServiceTeam.find((r: { staffId: string }) => r.staffId === agent.s.id);
    expect(rated.avgSatisfaction).toBe(4);
    const seen = (await P.get(agent.token, `/admin/support/tickets/${ticket.id}`).expect(200)).body
      .ticket;
    expect(seen).toMatchObject({
      satisfaction_rating: 4,
      satisfaction_comment: 'Quick and clear.',
    });

    // reopened, it is outstanding again and no longer counted as resolved
    await P.http
      .patch(`/admin/support/tickets/${ticket.id}`)
      .set({ Authorization: `Bearer ${agent.token}` })
      .send({ status: 'open' })
      .expect(200);
    const after = (
      await P.get(su.token, `/admin/staff-performance?from=${today()}&to=${today()}`).expect(200)
    ).body.customerServiceTeam.find((r: { staffId: string }) => r.staffId === agent.s.id);
    expect(after).toMatchObject({ ticketsResolved: 0, ticketsOutstanding: 1 });
  });

  it("an internal note does not claim someone else's ticket", async () => {
    const agent = await P.staff('support', `Ivy Internal ${P.stamp}`);
    const biz = await P.business(`Note Co ${P.stamp}`, { confirm: true });
    const tenant = (
      await P.http.post('/auth/login').send({ email: biz.email, password: PASSWORD }).expect(200)
    ).body.accessToken as string;
    const ticket = (
      await P.post(tenant, '/support/tickets', {
        subject: 'Question',
        category: 'general',
        priority: 'normal',
        message: 'How do I export?',
      }).expect(201)
    ).body as { id: string };
    await P.post(agent.token, `/admin/support/tickets/${ticket.id}/reply`, {
      body: 'Looking into this.',
      isInternal: true,
    }).expect(201);
    const row = (
      await P.pool.query(
        `SELECT assigned_to, first_responded_at FROM support_tickets WHERE id = $1`,
        [ticket.id],
      )
    ).rows[0];
    expect(row).toMatchObject({ assigned_to: null, first_responded_at: null });
  });
});

describe('a KPI target puts the person in its team', () => {
  it('this month moves them; a past month does not', async () => {
    const su = await P.staff('super_admin', 'Target Boss');
    const rep = await P.staff('support', `Tola Target ${P.stamp}`);
    const dept = async () =>
      (
        await P.pool.query<{ d: string }>(
          `SELECT performance_department AS d FROM platform_users WHERE id = $1`,
          [rep.s.id],
        )
      ).rows[0]!.d;
    expect(await dept()).toBe('operations');

    const [y, m] = today().split('-').map(Number) as [number, number];
    await P.post(su.token, '/admin/staff-performance/targets', {
      staffId: rep.s.id,
      periodYear: y - 1,
      periodMonth: m,
      department: 'sales',
      ticketsTarget: 5,
    }).expect(200);
    expect(await dept()).toBe('operations');

    const saved = await P.post(su.token, '/admin/staff-performance/targets', {
      staffId: rep.s.id,
      periodYear: y,
      periodMonth: m,
      department: 'customer_service',
      ticketsTarget: 40,
    }).expect(200);
    expect(saved.body).toMatchObject({ movedFrom: 'operations', department: 'customer_service' });
    expect(await dept()).toBe('customer_service');
  });
});
