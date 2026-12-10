import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, type Platform } from './platform-helpers.js';

let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

async function partner(name: string, category: string, earnedKobo: number) {
  const code = `LB${P.stamp}${name.replace(/\W/g, '')}`.slice(0, 30).toUpperCase();
  const id = (
    await P.pool.query<{ id: string }>(
      `INSERT INTO platform_agents (name, email, referral_code, category)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [name, `${code.toLowerCase()}@partner.test`, code, category],
    )
  ).rows[0]!.id;
  if (earnedKobo)
    await P.pool.query(
      `INSERT INTO partner_commission_ledger (partner_id, entry_type, bucket, amount_kobo, reference, actor_type)
       VALUES ($1, 'accrual', 'pending', $2, $3, 'system')`,
      [id, earnedKobo, `test-${code}`],
    );
  return id;
}

describe('partner leaderboard', () => {
  it('ranks the best partners within each category: referral, strategic and channel', async () => {
    const { token } = await P.staff('super_admin');
    const top = await partner(`Ref Top ${P.stamp}`, 'referral', 9_000_000_000);
    const second = await partner(`Ref Second ${P.stamp}`, 'referral', 8_000_000_000);
    const firm = await partner(`Ledger Firm ${P.stamp}`, 'channel', 9_500_000_000);
    const voice = await partner(`Big Voice ${P.stamp}`, 'strategic', 9_400_000_000);

    const lb = (await P.get(token, '/admin/partner-hub/leaderboard').expect(200)).body;
    expect(Object.keys(lb)).toEqual(expect.arrayContaining(['channel', 'referral', 'strategic']));
    expect(lb.referral[0]).toMatchObject({ id: top, rank: 1, earned_kobo: '9000000000' });
    expect(lb.referral[1]).toMatchObject({ id: second, rank: 2 });
    expect(lb.channel[0]).toMatchObject({ id: firm, rank: 1 });
    expect(lb.strategic[0]).toMatchObject({ id: voice, rank: 1 });
    // a partner is only ranked in its own category
    expect(lb.referral.some((r: { id: string }) => r.id === firm)).toBe(false);
  });
});
