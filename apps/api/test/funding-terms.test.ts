import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, type Platform } from './platform-helpers.js';

let P: Platform;
let su: string;
beforeAll(async () => {
  P = await bootPlatform();
  su = (await P.staff('super_admin')).token;
});
afterAll(async () => {
  await P.close();
});

const put = (t: string, body: object) =>
  P.http
    .put('/admin/funding-terms/draft')
    .set({ Authorization: `Bearer ${t}` })
    .send(body);
const body = (extra = '') =>
  `## 1. About these terms\n\nThese terms apply to funding applications.${extra}\n\n## 2. Records {#financial-records}\n\n- your ledger`;

describe('funding terms staff publish', () => {
  it('starts with the version consents were already recorded under, readable by anyone', async () => {
    const pub = (await P.http.get('/public/funding-terms').expect(200)).body;
    expect(pub).toMatchObject({ current: true, title: 'Funding Terms and Conditions' });
    expect(pub.body).toContain('{#financial-records}');
    const first = (await P.http.get('/public/funding-terms/2026.12-funding-tc').expect(200)).body;
    expect(first.version).toBe('2026.12-funding-tc');
  });

  it('drafts, previews nothing publicly until published, then keeps the old version', async () => {
    const before = (await P.http.get('/public/funding-terms').expect(200)).body.version;

    await put(su, { title: 'Funding Terms and Conditions', body: body(' Draft wording.') }).expect(
      200,
    );
    const saved = (
      await put(su, {
        title: 'Funding Terms and Conditions',
        body: body(' Edited wording.'),
      }).expect(200)
    ).body;
    expect(saved).toMatchObject({ status: 'draft', version: null });
    expect(saved.body).toContain('Edited wording.');
    // the public still sees the published text
    expect((await P.http.get('/public/funding-terms').expect(200)).body.version).toBe(before);

    await P.post(su, '/admin/funding-terms/publish', { changeNote: '' }).expect(422);
    const { version } = (
      await P.post(su, '/admin/funding-terms/publish', {
        changeNote: 'Clarified who can see records.',
      }).expect(201)
    ).body;
    expect(version).toMatch(/^\d{4}\.\d{2}-v\d+$/);

    const now = (await P.http.get('/public/funding-terms').expect(200)).body;
    expect(now).toMatchObject({ version, current: true });
    expect(now.body).toContain('Edited wording.');
    const old = (await P.http.get(`/public/funding-terms/${before}`).expect(200)).body;
    expect(old).toMatchObject({ version: before, current: false });

    const o = (await P.get(su, '/admin/funding-terms').expect(200)).body;
    expect(o.draft).toBeNull();
    expect(o.published.version).toBe(version);
    expect(o.history.map((h: { version: string }) => h.version)).toEqual(
      expect.arrayContaining([version, before]),
    );
  });

  it('refuses to publish a draft identical to the published terms, and discards drafts', async () => {
    const o = (await P.get(su, '/admin/funding-terms').expect(200)).body;
    await put(su, {
      title: o.published.title,
      lead: o.published.lead,
      body: o.published.body,
    }).expect(200);
    await P.post(su, '/admin/funding-terms/publish', { changeNote: 'Nothing new' }).expect(409);
    await P.del(su, '/admin/funding-terms/draft').expect(200);
    await P.del(su, '/admin/funding-terms/draft').expect(404);
  });

  it('never changes or deletes published text, even directly in the database', async () => {
    await expect(
      P.pool.query(
        `UPDATE funding_terms_versions SET body = body || ' x' WHERE status = 'published'`,
      ),
    ).rejects.toThrow(/cannot be edited/);
    await expect(
      P.pool.query(`DELETE FROM funding_terms_versions WHERE status = 'superseded'`),
    ).rejects.toThrow(/cannot be deleted/);
  });

  it('lets funding reviewers read but not publish, and keeps others out', async () => {
    const reviewer = (await P.staff('kyc_reviewer', 'KYC Reviewer')).token;
    await P.get(reviewer, '/admin/funding-terms').expect(200);
    await put(reviewer, { title: 'Funding Terms', body: body() }).expect(403);
    await P.post(reviewer, '/admin/funding-terms/publish', { changeNote: 'Sneaky' }).expect(403);
    const support = (await P.staff('support', 'Support Staff')).token;
    await P.get(support, '/admin/funding-terms').expect(403);
    await P.http.get('/public/funding-terms/not a version').expect(422);
  });
});

describe('agreeing to the funding terms', () => {
  it('records the version in force, and refuses a version that is no longer current', async () => {
    const b = await P.business(`Terms Co ${P.stamp}`, { confirm: true });
    const login = await P.http
      .post('/auth/login')
      .send({ email: b.email, password: 'Harmattan-wind-2026' })
      .expect(200);
    const token = login.body.accessToken as string;
    const current = (await P.http.get('/public/funding-terms').expect(200)).body.version;

    await P.http
      .post('/funding/financial-consent')
      .set({ Authorization: `Bearer ${token}` })
      .send({ granted: true, version: '2026.12-funding-tc' })
      .expect(409);
    const ok = await P.http
      .post('/funding/financial-consent')
      .set({ Authorization: `Bearer ${token}` })
      .send({ granted: true, version: current })
      .expect(200);
    expect(ok.body).toMatchObject({ consentGranted: true, version: current });
  });
});
