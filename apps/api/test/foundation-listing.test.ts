import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migratorPool } from './helpers.js';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

let P: Platform;
const admin = migratorPool();

async function loginTenant(email: string): Promise<string> {
  const res = await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return res.body.accessToken as string;
}

async function moveToPlan(tenantId: string, planKey: string) {
  await admin.query(
    `UPDATE subscriptions SET plan_version_id = (
       SELECT pv.id FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id
        WHERE p.key = $2 AND pv.is_current)
      WHERE tenant_id = $1`,
    [tenantId, planKey],
  );
}

const application = (name: string) => ({
  name,
  registrationNo: 'CAC-IT-99001',
  email: 'hello@nurfoundation.org.ng',
  phone: '08030001111',
  focus: 'zakah_waqf',
  description: 'We feed orphans and widows in Kano and run a Waqf-backed clinic.',
  location: 'Kano',
  bankName: 'Jaiz Bank',
  bankAccountNo: '0012345678',
  bankAccountName: name,
});

describe('Zakah & Waqf organisations: accreditation and featuring', () => {
  beforeAll(async () => {
    P = await bootPlatform();
  });
  afterAll(async () => {
    await P.close();
    await admin.end();
  });

  it('applies, is approved into the accredited list, asks to be featured and is shown first', async () => {
    const biz = await P.business(`Nur Foundation ${P.stamp}`, { confirm: true });
    await moveToPlan(biz.id, 'zakah-waqf-foundation');
    const org = await loginTenant(biz.email);
    const { token: staff } = await P.staff('super_admin');
    const name = `Nur Foundation ${P.stamp}`;

    let listing = (await P.get(org, '/foundation/listing').expect(200)).body;
    expect(listing.foundation).toBeNull();
    expect(listing.organisationName).toBe(biz.name);

    // featuring before accreditation is refused
    expect((await P.post(org, '/foundation/listing/feature', {}).expect(409)).body.code).toBe(
      'NOT_ACCREDITED',
    );
    // a bad account number is refused
    await P.post(org, '/foundation/listing/accreditation', {
      ...application(name),
      bankAccountNo: '123',
    }).expect(400);

    const first = (
      await P.post(org, '/foundation/listing/accreditation', application(name)).expect(201)
    ).body;
    // one open application at a time
    expect(
      (await P.post(org, '/foundation/listing/accreditation', application(name)).expect(409)).body
        .code,
    ).toBe('REQUEST_PENDING');

    // declined, with a reason the organisation sees
    await P.post(staff, `/admin/foundation-requests/${first.id}/decision`, {
      decision: 'declined',
    }).expect(422);
    await P.post(staff, `/admin/foundation-requests/${first.id}/decision`, {
      decision: 'declined',
      note: 'The CAC number does not match.',
    }).expect(201);
    listing = (await P.get(org, '/foundation/listing').expect(200)).body;
    expect(listing.accreditation).toMatchObject({
      status: 'declined',
      decision_note: 'The CAC number does not match.',
    });

    // applies again and is approved: now in the list businesses remit to
    const second = (
      await P.post(org, '/foundation/listing/accreditation', application(name)).expect(201)
    ).body;
    const queue = (await P.get(staff, '/admin/foundation-requests?status=pending').expect(200)).body
      .requests;
    expect(queue.some((r: { id: string }) => r.id === second.id)).toBe(true);
    await P.post(staff, `/admin/foundation-requests/${second.id}/decision`, {
      decision: 'approved',
    }).expect(201);
    // a decided request cannot be decided again
    await P.post(staff, `/admin/foundation-requests/${second.id}/decision`, {
      decision: 'approved',
    }).expect(409);

    listing = (await P.get(org, '/foundation/listing').expect(200)).body;
    expect(listing.foundation).toMatchObject({
      name,
      status: 'active',
      focus: 'zakah_waqf',
      is_featured: false,
      bank_account_no: '0012345678',
    });

    const business = await P.business(`Remitting Co ${P.stamp}`, { confirm: true });
    const buyer = await loginTenant(business.email);
    const names = async () =>
      (
        (await P.get(buyer, '/islamic/zakah/foundations').expect(200)).body.foundations as Array<{
          name: string;
          is_featured: boolean;
        }>
      ).map((f) => f.name);
    expect(await names()).toContain(name);

    // asks to be featured, withdraws, asks again, is featured and listed first
    const ask = (
      await P.post(org, '/foundation/listing/feature', { note: 'We serve 4,000 families.' }).expect(
        201,
      )
    ).body;
    await P.post(org, `/foundation/listing/requests/${ask.id}/withdraw`, {}).expect(201);
    const ask2 = (await P.post(org, '/foundation/listing/feature', {}).expect(201)).body;
    await P.post(staff, `/admin/foundation-requests/${ask2.id}/decision`, {
      decision: 'approved',
    }).expect(201);
    expect((await names())[0]).toBe(name);
    expect((await P.post(org, '/foundation/listing/feature', {}).expect(409)).body.code).toBe(
      'ALREADY_FEATURED',
    );

    // admin can stop featuring it directly
    const fid = (await P.get(org, '/foundation/listing').expect(200)).body.foundation.id;
    await P.http
      .patch(`/admin/zakah-foundations/${fid}`)
      .set({ Authorization: `Bearer ${staff}` })
      .send({ isFeatured: false })
      .expect(200);
    expect((await P.get(org, '/foundation/listing').expect(200)).body.foundation.is_featured).toBe(
      false,
    );
  });

  it('never lets an organisation approve or feature itself in the database', async () => {
    const biz = await P.business(`Self Approver ${P.stamp}`, { confirm: true });
    await moveToPlan(biz.id, 'zakah-waqf-foundation');
    const org = await loginTenant(biz.email);
    const req = (
      await P.post(
        org,
        '/foundation/listing/accreditation',
        application(`Self Approver ${P.stamp}`),
      ).expect(201)
    ).body;

    await expect(
      P.asBusiness(biz.id, (tx) =>
        tx.query(`UPDATE foundation_listing_requests SET status='approved' WHERE id=$1`, [req.id]),
      ),
    ).rejects.toThrow();
    await expect(
      P.asBusiness(biz.id, (tx) =>
        tx.query(
          `INSERT INTO zakah_foundations (name, bank_name, bank_account_no, bank_account_name, organisation_tenant_id)
           VALUES ('Fake', 'Bank', '0000000000', 'Fake', $1)`,
          [biz.id],
        ),
      ),
    ).rejects.toThrow();
  });

  it('keeps the accreditation page to Zakah & Waqf organisations', async () => {
    const biz = await P.business(`Trading Co ${P.stamp}`, { confirm: true });
    const token = await loginTenant(biz.email);
    await P.get(token, '/foundation/listing').expect(402);
  });
});
