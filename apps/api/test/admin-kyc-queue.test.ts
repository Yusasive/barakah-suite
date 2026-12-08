import { randomUUID } from 'node:crypto';
import { KYC_CRITERIA } from '@barakah/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, type Platform } from './platform-helpers.js';

let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

const setKyc = (tenantId: string, rows: Array<[string, string]>) =>
  P.asBusiness(tenantId, async (db) => {
    for (const [criterion, status] of rows)
      await db.query(
        `INSERT INTO kyc_verifications (id, tenant_id, criterion, status, reference_no, submitted_at)
         VALUES ($1,$2,$3,$4,'REF-1',now())
         ON CONFLICT (tenant_id, criterion) DO UPDATE SET status = EXCLUDED.status`,
        [randomUUID(), tenantId, criterion, status],
      );
  });

describe('KYC queue by business', () => {
  it('groups checks per business, counts the tabs, and shows every criterion in the detail', async () => {
    const { token } = await P.staff('super_admin');
    const name = `Kyc Queue ${P.stamp}`;
    const biz = await P.business(name, { confirm: true });
    await setKyc(biz.id, [
      ['business_profile', 'approved'],
      ['cac_registration', 'pending'],
      ['tax_id', 'rejected'],
    ]);
    const q = (tab: string) =>
      P.get(token, `/admin/kyc/businesses?tab=${tab}&search=${encodeURIComponent(name)}`).expect(
        200,
      );

    const pending = (await q('pending')).body;
    expect(pending.items).toHaveLength(1);
    expect(pending.items[0]).toMatchObject({
      tenantId: biz.id,
      approved: 1,
      pending: 1,
      rejected: 1,
      totalCriteria: KYC_CRITERIA.length,
    });
    expect(pending.counts).toMatchObject({ pending: 1, rejected: 1, verified: 0, all: 1 });
    expect((await q('verified')).body.items).toHaveLength(0);

    const detail = (await P.get(token, `/admin/kyc/businesses/${biz.id}`).expect(200)).body;
    expect(detail.company.name).toBe(name);
    expect(detail.checks).toHaveLength(KYC_CRITERIA.length);
    expect(
      detail.checks.find((c: { criterion: string }) => c.criterion === 'owner_nin').status,
    ).toBe('not_submitted');

    await setKyc(
      biz.id,
      KYC_CRITERIA.map((c) => [c.key, 'approved'] as [string, string]),
    );
    expect((await q('verified')).body.items.map((x: { tenantId: string }) => x.tenantId)).toEqual([
      biz.id,
    ]);
    expect((await q('pending')).body.items).toHaveLength(0);
  });

  it('is refused without the KYC review permission', async () => {
    const { token } = await P.staff('support');
    expect((await P.get(token, '/admin/kyc/businesses')).status).toBe(403);
  });
});
