import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, type Platform } from './platform-helpers.js';

// ADM-06: the staff audit trail can be narrowed and exported.
let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

describe('filtering and exporting the staff audit trail [ADM-06]', () => {
  it('narrows by staff, action, words and day, and exports what it shows', async () => {
    const tag = `Auditor${Date.now()}`;
    const su = await P.staff('super_admin', `${tag} Bello`);
    await P.staff('super_admin', 'Someone Else');

    const mine = await P.get(su.token, `/admin/audit?staff=${tag}&limit=50`).expect(200);
    expect(mine.body.total).toBeGreaterThan(0);
    expect(mine.body.entries.every((e: { staffName: string }) => e.staffName.includes(tag))).toBe(
      true,
    );
    expect(mine.body.actions).toContain('signed_in');

    const signIns = await P.get(su.token, `/admin/audit?staff=${tag}&action=signed_in`).expect(200);
    expect(signIns.body.entries.every((e: { action: string }) => e.action === 'signed_in')).toBe(
      true,
    );

    const today = new Date().toISOString().slice(0, 10);
    const day = await P.get(su.token, `/admin/audit?staff=${tag}&from=${today}&to=${today}`);
    expect(day.status).toBe(200);
    const old = await P.get(su.token, `/admin/audit?staff=${tag}&to=2000-01-01`).expect(200);
    expect(old.body.total).toBe(0);
    await P.get(su.token, '/admin/audit?from=yesterday').expect(422);

    const csv = await P.get(su.token, `/admin/audit/export.csv?staff=${tag}`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('What happened');
    expect(csv.text).toContain(tag);
    const after = await P.get(su.token, `/admin/audit?staff=${tag}&action=audit.exported`);
    expect(after.body.total).toBe(1);
  });
});
