import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

// Settings gap: the business audit log filters by person and action, and offers only what was recorded.
let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const TODAY = new Date().toISOString().slice(0, 10);

describe('audit log filters', () => {
  it('lists the areas and actions recorded, and filters and exports by person and action', async () => {
    const biz = await P.business(`Audit Filters ${Date.now()}`, { confirm: true });
    const token = (
      await P.http.post('/auth/login').send({ email: biz.email, password: PASSWORD }).expect(200)
    ).body.accessToken as string;
    await P.http
      .post('/accounting/contacts')
      .set(auth(token))
      .send({ name: 'Filter Buyer' })
      .expect(201);

    const f = await P.http.get('/org/audit-log/filters').set(auth(token)).expect(200);
    expect(f.body.modules).toContain('accounting');
    expect(f.body.actions).toContainEqual({ module: 'accounting', action: 'contact_created' });

    const mine = await P.http
      .get('/org/audit-log')
      .query({ actorId: biz.userId, action: 'contact_created', limit: 25 })
      .set(auth(token))
      .expect(200);
    expect(mine.body.data.length).toBeGreaterThan(0);
    expect(
      mine.body.data.every(
        (e: { action: string; actorId: string }) =>
          e.action === 'contact_created' && e.actorId === biz.userId,
      ),
    ).toBe(true);

    const nobody = await P.http
      .get('/org/audit-log')
      .query({ actorId: '00000000-0000-4000-8000-000000000000' })
      .set(auth(token))
      .expect(200);
    expect(nobody.body.data).toHaveLength(0);

    const csv = await P.http
      .get('/org/audit-log/export')
      .query({ from: TODAY, to: TODAY, action: 'contact_created', actorId: biz.userId })
      .set(auth(token))
      .expect(200);
    const lines = csv.text.trim().split('\n');
    expect(lines.length).toBe(2);
    expect(lines[1]).toContain('contact_created');
  });
});
