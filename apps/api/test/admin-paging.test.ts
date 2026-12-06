import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readPage } from '../src/platform/admin/paging.js';
import { bootPlatform, type Platform } from './platform-helpers.js';

// OPS-04: staff work queues page instead of stopping silently at 100-250 rows.
let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

describe('paging staff work queues [OPS-04]', () => {
  it('reads limit and offset, and refuses nonsense', () => {
    expect(readPage()).toEqual({ limit: 50, offset: 0 });
    expect(readPage('25', '50')).toEqual({ limit: 25, offset: 50 });
    for (const [l, o] of [
      ['0', '0'],
      ['500', '0'],
      ['abc', '0'],
      ['10', '-1'],
      ['1.5', '0'],
    ])
      expect(() => readPage(l, o), `${l}/${o}`).toThrow();
  });

  it('a queue reports its total and walks through it page by page', async () => {
    const { token } = await P.staff('super_admin');
    for (let i = 0; i < 3; i++) await P.business(`Paging Co ${Date.now()} ${i}`, { confirm: true });
    const first = await P.get(token, '/admin/customers?limit=1&offset=0').expect(200);
    const all = await P.get(token, '/admin/customers?limit=200').expect(200);
    expect(first.body.limit).toBe(1);
    expect(first.body.total).toBe(all.body.total);
    expect(first.body.customers.length).toBeLessThanOrEqual(1);
    const kyc = await P.get(token, '/admin/kyc?status=all&limit=2&offset=0').expect(200);
    expect(kyc.body).toMatchObject({ limit: 2, offset: 0, total: expect.any(Number) });
    expect(kyc.body.items.length).toBeLessThanOrEqual(2);
    expect(kyc.body.items.every((x: object) => !('total_count' in x))).toBe(true);
    await P.get(token, '/admin/vendors?limit=1000').expect(422);
  });
});
