import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { categoryKey } from '../src/partners/admin-partners.service.js';
import { migratorPool } from './helpers.js';
import { bootPlatform, type Platform } from './platform-helpers.js';

let P: Platform;
let token: string;
beforeAll(async () => {
  P = await bootPlatform();
  token = (await P.staff('super_admin')).token;
});
afterAll(async () => {
  await P.close();
});

let n = 0;
async function partner(category = 'referral') {
  const code = `AC${P.stamp}${++n}`.toUpperCase().slice(0, 30);
  const id = (
    await P.pool.query<{ id: string }>(
      `INSERT INTO platform_agents (name, email, referral_code, category, onboarding_stage)
       VALUES ($1, $2, $3, $4, 'active') RETURNING id`,
      [`Partner ${code}`, `${code.toLowerCase()}@partner.test`, code, category],
    )
  ).rows[0]!.id;
  return { id, code };
}
const patch = (p: string, body: object) =>
  P.http
    .patch(p)
    .set({ Authorization: `Bearer ${token}` })
    .send(body);
const remove = (id: string, reason = 'Left the programme') =>
  P.http
    .delete(`/admin/partner-hub/partners/${id}`)
    .set({ Authorization: `Bearer ${token}` })
    .send({ reason });
const listed = async () =>
  (
    (await P.get(token, '/admin/partner-hub/partners').expect(200)).body.partners as Array<{
      id: string;
    }>
  ).map((p) => p.id);

describe('partner categories', () => {
  it('makes a stored key from the name staff type', () => {
    expect(categoryKey('Faith-based Orgs')).toBe('faith_based_orgs');
    expect(categoryKey('  2nd Tier Resellers ')).toBe('nd_tier_resellers');
    expect(categoryKey('Ālim Circles')).toBe('alim_circles');
  });

  it('starts with referral, strategic and channel, and lets staff add, assign and retire one', async () => {
    const label = `Mosque Networks ${P.stamp}`;
    const before = (await P.get(token, '/admin/partner-hub/categories').expect(200)).body;
    expect(before.categories.map((c: { key: string }) => c.key)).toEqual(
      expect.arrayContaining(['referral', 'strategic', 'channel']),
    );

    const made = (await P.post(token, '/admin/partner-hub/categories', { label }).expect(201)).body;
    expect(made.label).toBe(label);
    await P.post(token, '/admin/partner-hub/categories', { label: label.toUpperCase() }).expect(
      409,
    );

    // a partner can be moved into it, and it gets its own leaderboard and rate schedule
    const p = await partner();
    await patch(`/admin/partner-hub/partners/${p.id}/control`, { category: made.key }).expect(200);
    const lb = (await P.get(token, '/admin/partner-hub/leaderboard').expect(200)).body;
    expect(lb[made.key].map((r: { id: string }) => r.id)).toContain(p.id);
    await P.post(token, '/admin/partner-hub/rates', {
      category: made.key,
      l1Year1Bps: 1200,
      l1LaterBps: 600,
      l2Year1Bps: 300,
      l2LaterBps: 150,
    }).expect(201);
    // and applicants can choose it
    const open = (await P.http.get('/partner/categories').expect(200)).body.categories;
    expect(open.map((c: { key: string }) => c.key)).toContain(made.key);

    // retired: no new partners in it, applicants no longer see it, existing ones keep it
    await patch(`/admin/partner-hub/categories/${made.key}`, { isActive: false }).expect(200);
    const q = await partner();
    await patch(`/admin/partner-hub/partners/${q.id}/control`, { category: made.key }).expect(400);
    const after = (await P.http.get('/partner/categories').expect(200)).body.categories;
    expect(after.map((c: { key: string }) => c.key)).not.toContain(made.key);
    const listedCat = (await P.get(token, '/admin/partner-hub/categories').expect(200)).body
      .categories as Array<{ key: string; isActive: boolean; partnerCount: number }>;
    expect(listedCat.find((c) => c.key === made.key)).toMatchObject({
      isActive: false,
      partnerCount: 1,
    });
  });

  it('refuses a category that does not exist', async () => {
    const p = await partner();
    await patch(`/admin/partner-hub/partners/${p.id}/control`, { category: 'no_such_kind' }).expect(
      400,
    );
  });
});

describe('suspending and removing partners', () => {
  it('suspends and reinstates a partner', async () => {
    const p = await partner();
    await patch(`/admin/partner-hub/partners/${p.id}/control`, {
      lifecycleStatus: 'suspended',
    }).expect(200);
    const row = async () =>
      (
        await P.pool.query(`SELECT status, lifecycle_status FROM platform_agents WHERE id = $1`, [
          p.id,
        ])
      ).rows[0];
    expect(await row()).toEqual({ status: 'suspended', lifecycle_status: 'suspended' });
    await patch(`/admin/partner-hub/partners/${p.id}/control`, {
      lifecycleStatus: 'active',
    }).expect(200);
    expect(await row()).toEqual({ status: 'active', lifecycle_status: 'active' });
  });

  it('deletes a partner with no history outright', async () => {
    const p = await partner();
    expect((await remove(p.id).expect(200)).body).toEqual({ outcome: 'deleted' });
    expect(
      (await P.pool.query(`SELECT 1 FROM platform_agents WHERE id = $1`, [p.id])).rowCount,
    ).toBe(0);
    expect(await listed()).not.toContain(p.id);
  });

  it('archives a partner with commission history, keeping the ledger', async () => {
    const p = await partner();
    await P.pool.query(
      `INSERT INTO partner_commission_ledger (partner_id, entry_type, bucket, amount_kobo, reference, actor_type)
       VALUES ($1, 'accrual', 'pending', 500000, $2, 'system')`,
      [p.id, `test-${p.code}`],
    );
    expect((await remove(p.id).expect(200)).body).toEqual({ outcome: 'archived' });
    const row = (
      await P.pool.query(
        `SELECT status, lifecycle_status, archived_at IS NOT NULL AS archived,
                (SELECT COUNT(*)::int FROM partner_commission_ledger WHERE partner_id = $1) AS entries
           FROM platform_agents WHERE id = $1`,
        [p.id],
      )
    ).rows[0];
    expect(row).toEqual({
      status: 'suspended',
      lifecycle_status: 'terminated',
      archived: true,
      entries: 1,
    });
    expect(await listed()).not.toContain(p.id);
    await remove(p.id).expect(404); // already gone from the console
  });

  it('archives a partner whose code a business signed up with', async () => {
    const p = await partner();
    const b = await P.business(`Referred ${P.stamp}`);
    const m = migratorPool();
    await m.query(`UPDATE tenants SET referral_code = $2 WHERE id = $1`, [b.id, p.code]);
    await m.end();
    expect((await remove(p.id).expect(200)).body).toEqual({ outcome: 'archived' });
  });

  it('needs a reason', async () => {
    const p = await partner();
    await remove(p.id, '').expect(422);
  });
});

describe('crediting a partner when staff onboard a business', () => {
  const company = (extra: object) => ({
    businessName: `Onboarded ${P.stamp} ${++n}`,
    ownerName: 'Aisha Bello',
    email: `onboard.${P.stamp}.${n}@biz.test`,
    phone: '+2348030000000',
    password: 'Harmattan-wind-2026',
    ...extra,
  });

  it('lists partners who can be credited, leaving out suspended and archived ones', async () => {
    const ok = await partner();
    const off = await partner();
    await patch(`/admin/partner-hub/partners/${off.id}/control`, {
      lifecycleStatus: 'suspended',
    }).expect(200);
    const opts = (await P.get(token, '/admin/onboarding/partner-options').expect(200)).body
      .partners as Array<{ id: string; referralCode: string; activated: boolean }>;
    expect(opts.find((o) => o.id === ok.id)).toMatchObject({
      referralCode: ok.code,
      activated: true,
    });
    expect(opts.some((o) => o.id === off.id)).toBe(false);
  });

  it('stores the partner code on the new business, and refuses one that cannot earn', async () => {
    const p = await partner();
    const made = (
      await P.post(
        token,
        '/admin/companies',
        company({ referralCode: p.code.toLowerCase() }),
      ).expect(201)
    ).body;
    const m = migratorPool();
    const t = await m.query(`SELECT referral_code FROM tenants WHERE id = $1`, [made.tenantId]);
    await m.end();
    expect(t.rows[0].referral_code).toBe(p.code); // stored as the partner's own code

    await P.post(token, '/admin/companies', company({ referralCode: 'NO-SUCH-CODE' })).expect(400);
    await patch(`/admin/partner-hub/partners/${p.id}/control`, {
      lifecycleStatus: 'suspended',
    }).expect(200);
    await P.post(token, '/admin/companies', company({ referralCode: p.code })).expect(400);
  });
});
