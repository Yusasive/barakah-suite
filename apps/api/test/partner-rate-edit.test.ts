import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const rates = (over: object = {}) => ({
  l1Year1Bps: 1000,
  l1LaterBps: 500,
  l2Year1Bps: 300,
  l2LaterBps: 150,
  l2Base: 'l1_commission',
  ...over,
});
const patch = (id: string, body: object) =>
  P.http
    .patch(`/admin/partner-hub/rates/${id}`)
    .set({ Authorization: `Bearer ${token}` })
    .send(body);
const listed = async (id: string) =>
  (
    (await P.get(token, '/admin/partner-hub/rates').expect(200)).body.rates as Array<{
      id: string;
      in_use: boolean;
      scheduled: boolean;
      l1_year1_bps: number;
      notes: string | null;
    }>
  ).find((r) => r.id === id)!;

describe('editing a commission rate version', () => {
  it('corrects a version nothing has been worked out with yet, and records the change', async () => {
    const later = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const made = (
      await P.post(token, '/admin/partner-hub/rates', {
        category: 'all',
        ...rates({ effectiveFrom: later }),
        notes: `Planned ${P.stamp}`,
      }).expect(201)
    ).body as { id: string; version: number };
    expect(await listed(made.id)).toMatchObject({ in_use: false, scheduled: true });

    await patch(made.id, rates({ l1Year1Bps: 1200, notes: 'Typo fixed' })).expect(200);
    expect(await listed(made.id)).toMatchObject({ l1_year1_bps: 1200, notes: 'Typo fixed' });

    const log = await P.pool.query<{ summary: string }>(
      `SELECT summary FROM platform_audit WHERE action = 'partner.rate_edited' AND entity_id = $1`,
      [made.id],
    );
    expect(log.rows[0]?.summary).toContain('L1 1000/500 bps');
    expect(log.rows[0]?.summary).toContain('L1 1200/500 bps');
  });

  it('refuses to change a version commission was already worked out with', async () => {
    const made = (
      await P.post(token, '/admin/partner-hub/rates', { category: 'all', ...rates() }).expect(201)
    ).body as { id: string };
    const partner = (
      await P.pool.query<{ id: string }>(
        `INSERT INTO platform_agents (name, email, referral_code) VALUES ($1, $2, $3) RETURNING id`,
        [`Rate ${P.stamp}`, `rate${P.stamp}@partner.test`, `RT${P.stamp}`.slice(0, 30)],
      )
    ).rows[0]!.id;
    await P.pool.query(
      `INSERT INTO partner_commission_ledger (partner_id, entry_type, bucket, amount_kobo, rate_version_id, reference, actor_type)
       VALUES ($1, 'accrual', 'pending', 15000, $2, $3, 'system')`,
      [partner, made.id, `TEST-${P.stamp}`],
    );
    expect(await listed(made.id)).toMatchObject({ in_use: true });
    const res = await patch(made.id, rates({ l1Year1Bps: 2000 })).expect(409);
    expect(res.body.code).toBe('RATE_IN_USE');
    expect((await listed(made.id)).l1_year1_bps).toBe(1000);
  });

  it('answers a missing or malformed version plainly', async () => {
    await patch('00000000-0000-4000-8000-000000000000', rates()).expect(404);
    await patch('not-a-version', rates()).expect(400);
  });
});
