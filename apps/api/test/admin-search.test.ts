import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, type Platform } from './platform-helpers.js';

// ADM-02: one search box across the console, showing only what the role may see.
let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

describe('console search [ADM-02]', () => {
  it('finds businesses and their people, within what the role may see', async () => {
    const tag = `Zebrafinch${Date.now()}`;
    const biz = await P.business(`${tag} Stores`, { confirm: true });
    const su = await P.staff('super_admin');
    const r = await P.get(su.token, `/admin/search?q=${tag}`).expect(200);
    const types = (r.body.results as Array<{ type: string; href: string }>).map((x) => x.type);
    expect(types).toContain('Business');
    expect(r.body.results[0].href).toBe(`/companies/${biz.id}`);
    const byEmail = await P.get(su.token, `/admin/search?q=${encodeURIComponent(biz.email)}`);
    expect(byEmail.body.results.some((x: { type: string }) => x.type === 'Person')).toBe(true);

    // a KYC reviewer may read companies but not their people
    const kyc = await P.staff('kyc_reviewer');
    const k = await P.get(kyc.token, `/admin/search?q=${encodeURIComponent(biz.email)}`).expect(
      200,
    );
    expect(k.body.results.some((x: { type: string }) => x.type === 'Person')).toBe(false);

    expect((await P.get(su.token, '/admin/search?q=a').expect(200)).body.results).toEqual([]);
    // % and _ are matched literally, not as wildcards
    expect((await P.get(su.token, '/admin/search?q=%25%25').expect(200)).body.results).toEqual([]);
  });
});
