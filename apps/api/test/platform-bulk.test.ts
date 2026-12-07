import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, type Platform } from './platform-helpers.js';

let P: Platform;
let su: { token: string; s: { id: string } };
beforeAll(async () => {
  P = await bootPlatform();
  su = await P.staff('super_admin', 'Bea Boss');
});
afterAll(async () => {
  await P.close();
});
const code = (r: { body: { code?: string } }) => r.body.code;

describe('saved views', () => {
  it('keeps a person’s own views, refuses a duplicate name, and shows nobody else’s', async () => {
    const other = await P.staff('support', 'Vic View');
    await P.post(su.token, '/admin/saved-views', {
      name: 'Trials ending',
      filters: { attention: 'trial_ending' },
    }).expect(201);
    expect(
      code(await P.post(su.token, '/admin/saved-views', { name: 'Trials ending', filters: {} })),
    ).toBe('VIEW_EXISTS');
    const mine = (await P.get(su.token, '/admin/saved-views').expect(200)).body.views;
    expect(mine).toEqual([
      expect.objectContaining({ name: 'Trials ending', filters: { attention: 'trial_ending' } }),
    ]);
    expect((await P.get(other.token, '/admin/saved-views')).body.views).toEqual([]);
    expect((await P.del(other.token, `/admin/saved-views/${mine[0].id}`)).status).toBe(404);
    await P.del(su.token, `/admin/saved-views/${mine[0].id}`).expect(204);
    expect((await P.post(su.token, '/admin/saved-views', { name: '', filters: {} })).status).toBe(
      422,
    );
  });
});

describe('several businesses at once', () => {
  it('tags, assigns and e-mails the owners of the selected businesses, and records each', async () => {
    const a = await P.business(`BulkA ${P.stamp}`, { confirm: true });
    const b = await P.business(`BulkB ${P.stamp}`, { confirm: true });
    const ids = [a.id, b.id];
    expect(
      (
        await P.post(su.token, '/admin/companies-bulk/tags', {
          ids,
          tag: 'Pilot',
          mode: 'add',
        }).expect(200)
      ).body,
    ).toEqual({ selected: 2, changed: 2 });
    // adding again changes nothing
    expect(
      (await P.post(su.token, '/admin/companies-bulk/tags', { ids, tag: 'pilot', mode: 'add' }))
        .body.changed,
    ).toBe(0);
    expect((await P.get(su.token, `/admin/companies?tag=pilot&search=${a.name}`)).body.total).toBe(
      1,
    );
    expect(
      (await P.post(su.token, '/admin/companies-bulk/tags', { ids, tag: 'pilot', mode: 'remove' }))
        .body.changed,
    ).toBe(2);
    expect(
      (await P.post(su.token, '/admin/companies-bulk/tags', { ids, tag: 'no!', mode: 'add' }))
        .status,
    ).toBe(422);

    await P.post(su.token, '/admin/companies-bulk/assign', { ids, staffId: su.s.id }).expect(200);
    expect(
      (await P.get(su.token, `/admin/companies?assignee=me&search=BulkA ${P.stamp}`)).body.total,
    ).toBe(1);

    const r = (
      await P.post(su.token, '/admin/companies-bulk/email', {
        ids,
        subject: 'A short notice',
        text: 'We are updating our terms next week.',
      }).expect(200)
    ).body;
    expect(r).toMatchObject({ selected: 2, sent: 2, failed: 0 });
    expect(P.mail.last('notification', a.email)!.subject).toBe('A short notice');
    const audit = await P.pool.query(
      `SELECT count(*)::int AS n FROM platform_audit WHERE action IN ('bulk_tags_changed','bulk_assigned','bulk_email_sent') AND staff_id = $1`,
      [su.s.id],
    );
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(4);
  });

  it('lists paid plans ending this week, and reminds owners to renew once a day at most', async () => {
    const a = await P.business(`RenewA ${P.stamp}`, { confirm: true });
    const b = await P.business(`RenewB ${P.stamp}`, { confirm: true });
    // a: a paid plan that runs out in two days; b: suspended, so there is nothing to renew
    await P.asBusiness(a.id, (db) =>
      db.query(
        `UPDATE subscriptions SET status = 'active', current_period_end = now() + interval '2 days' WHERE tenant_id = $1`,
        [a.id],
      ),
    );
    await P.pool.query(`UPDATE tenants SET status = 'suspended' WHERE id = $1`, [b.id]);

    const list = (
      await P.get(su.token, `/admin/companies?attention=plan_ending&search=Renew&sort=plan_ending`)
    ).body;
    expect(list.companies.map((c: { id: string }) => c.id)).toContain(a.id);
    expect(list.companies.find((c: { id: string }) => c.id === a.id).signals.planEnding).toBe(true);
    expect(list.counts.planEnding).toBeGreaterThanOrEqual(1);

    const r = (
      await P.post(su.token, '/admin/companies-bulk/renewal-reminder', {
        ids: [a.id, b.id],
        note: 'Call us any time.',
      }).expect(200)
    ).body;
    expect(r).toMatchObject({ selected: 2, sent: 1, failed: [] });
    expect(r.skipped).toEqual([
      expect.objectContaining({ id: b.id, reason: 'the business is suspended' }),
    ]);
    const mail = P.mail.last('notification', a.email)!;
    expect(mail.subject).toBe('Your Barakah Suite plan ends in 2 days');
    expect(mail.text).toContain('Call us any time.');

    // a second reminder the same day is held back
    const again = (
      await P.post(su.token, '/admin/companies-bulk/renewal-reminder', { ids: [a.id] }).expect(200)
    ).body;
    expect(again).toMatchObject({ sent: 0 });
    expect(again.skipped[0].reason).toBe('already reminded in the last day');
    const audit = await P.pool.query(
      `SELECT count(*)::int AS n FROM platform_audit WHERE action = 'renewal_reminder_sent' AND entity_id = $1`,
      [a.id],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it('refuses too many, an unknown business, a missing right, and no sign-in', async () => {
    const support = await P.staff('support');
    const finance = await P.staff('finance');
    const ghost = '00000000-0000-4000-8000-000000000000';
    expect(
      (
        await P.post(su.token, '/admin/companies-bulk/tags', {
          ids: [ghost],
          tag: 'x1',
          mode: 'add',
        })
      ).status,
    ).toBe(404);
    const many = Array.from(
      { length: 101 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    expect(
      (await P.post(su.token, '/admin/companies-bulk/tags', { ids: many, tag: 'x1', mode: 'add' }))
        .status,
    ).toBe(422);
    expect(
      (
        await P.post(su.token, '/admin/companies-bulk/email', {
          ids: many.slice(0, 51),
          subject: 'Hello there',
          text: 'A message long enough.',
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await P.post(finance.token, '/admin/companies-bulk/email', {
          ids: [ghost],
          subject: 'Hello there',
          text: 'A message long enough.',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await P.post(support.token, '/admin/companies-bulk/tags', {
          ids: [ghost],
          tag: 'x1',
          mode: 'add',
        })
      ).status,
    ).toBe(404); // allowed, then not found
    expect((await P.http.post('/admin/companies-bulk/assign').send({})).status).toBe(401);
  });
});

describe('partners and referrals', () => {
  it('lists referral codes with their businesses, for the roles that may see money', async () => {
    const support = await P.staff('support');
    const finance = await P.staff('finance');
    const code1 = `REF${P.stamp}`.slice(0, 20);
    const b = await P.business(`Ref ${P.stamp}`, { confirm: true });
    await P.asBusiness(b.id, (db) =>
      db.query(`UPDATE tenants SET referral_code = $2 WHERE id = $1`, [b.id, code1]),
    );
    const rows = (await P.get(finance.token, '/admin/partners').expect(200)).body
      .partners as Array<{ code: string; businesses: number }>;
    expect(rows.find((x) => x.code === code1)).toMatchObject({
      businesses: 1,
      paying: 0,
      totalPaid: '0',
    });
    expect((await P.get(support.token, '/admin/partners')).status).toBe(403);
    expect((await P.get(su.token, '/admin/partners')).status).toBe(200);
  });
});
