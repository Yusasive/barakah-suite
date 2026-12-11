import { randomUUID } from 'node:crypto';
import { KYC_CRITERIA } from '@barakah/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migratorPool } from './helpers.js';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

let P: Platform;
const admin = migratorPool();
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
  await admin.end();
});

const moveToPlan = (tenantId: string, planKey: string) =>
  admin.query(
    `UPDATE subscriptions SET plan_version_id = (
       SELECT pv.id FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id WHERE p.key = $2 AND pv.is_current)
      WHERE tenant_id = $1`,
    [tenantId, planKey],
  );
/** every KYC check submitted and waiting for review */
const submitAll = (tenantId: string) =>
  P.asBusiness(tenantId, async (db) => {
    for (const c of KYC_CRITERIA)
      await db.query(
        `INSERT INTO kyc_verifications (id, tenant_id, criterion, status, reference_no, submitted_at)
         VALUES ($1,$2,$3,'pending',$4,now())
         ON CONFLICT (tenant_id, criterion) DO UPDATE SET status = 'pending'`,
        [randomUUID(), tenantId, c.key, c.key === 'cac_registration' ? 'CAC-IT-77001' : 'REF-1'],
      );
  });
const review = (
  token: string,
  tenantId: string,
  criterion: string,
  decision: string,
  reason?: string,
) =>
  P.post(token, `/admin/kyc/${tenantId}/${criterion}/review`, {
    decision,
    ...(reason ? { reason } : {}),
  });
const listedNames = async (email: string) => {
  const t = (await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200)).body
    .accessToken as string;
  return (
    (await P.get(t, '/islamic/zakah/foundations').expect(200)).body.foundations as Array<{
      name: string;
    }>
  ).map((f) => f.name);
};

describe('a Zakah & Waqf organisation is listed when its KYC is complete', () => {
  it('waits for every check and a bank account, then lists it; a revoked check takes it down', async () => {
    const { token } = await P.staff('super_admin');
    const name = `Iman Foundation ${P.stamp}`;
    const org = await P.business(name, { confirm: true });
    await moveToPlan(org.id, 'zakah-waqf-foundation');
    const shopper = await P.business(`Remitting Shop ${P.stamp}`, { confirm: true });
    await submitAll(org.id);

    const [first, ...rest] = KYC_CRITERIA.map((c) => c.key);
    expect((await review(token, org.id, first!, 'approved').expect(200)).body.listing).toBe(
      'kyc_incomplete',
    );
    for (const c of rest.slice(0, -1)) await review(token, org.id, c, 'approved').expect(200);

    // KYC complete, but nowhere for businesses to send Zakah yet
    const noBank = (await review(token, org.id, rest.at(-1)!, 'approved').expect(200)).body;
    expect(noBank.listing).toBe('needs_bank_account');
    expect(await listedNames(shopper.email)).not.toContain(name);

    const orgToken = (
      await P.http.post('/auth/login').send({ email: org.email, password: PASSWORD }).expect(200)
    ).body.accessToken as string;
    await P.post(orgToken, '/accounting/bank-accounts', {
      name: 'Zakah collections',
      bankName: 'Jaiz Bank',
      accountNumber: '0099887766',
    }).expect(201);
    const listed = (await review(token, org.id, 'bank_bvn', 'approved').expect(200)).body;
    expect(listed.listing).toBe('listed');
    expect(await listedNames(shopper.email)).toContain(name);
    const row = (
      await admin.query(
        `SELECT registration_no, bank_account_no, bank_account_name, focus, status
           FROM zakah_foundations WHERE organisation_tenant_id = $1`,
        [org.id],
      )
    ).rows[0];
    expect(row).toMatchObject({
      registration_no: 'CAC-IT-77001',
      bank_account_no: '0099887766',
      bank_account_name: name,
      focus: 'zakah_waqf',
      status: 'active',
    });

    // a revoked check takes it off the list; approving again puts it back
    expect(
      (await review(token, org.id, 'owner_nin', 'revoked', 'Document no longer valid').expect(200))
        .body.listing,
    ).toBe('delisted');
    expect(await listedNames(shopper.email)).not.toContain(name);
    expect((await review(token, org.id, 'owner_nin', 'approved').expect(200)).body.listing).toBe(
      'listed',
    );
    expect(await listedNames(shopper.email)).toContain(name);
  });

  it('a trading business with complete KYC is not listed as a foundation', async () => {
    const { token } = await P.staff('super_admin');
    const shop = await P.business(`Plain Shop ${P.stamp}`, { confirm: true });
    await submitAll(shop.id);
    let last: { listing: string } = { listing: '' };
    for (const c of KYC_CRITERIA)
      last = (await review(token, shop.id, c.key, 'approved').expect(200)).body;
    expect(last.listing).toBe('not_a_foundation');
  });
});
