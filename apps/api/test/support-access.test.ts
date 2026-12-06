import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

// SEC-06: support access is asked for, approved by the business, read-only, and ends when the business says so.
let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

async function ownerToken(email: string): Promise<string> {
  const res = await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return res.body.accessToken as string;
}
const tokenFrom = (url: string) => decodeURIComponent(url.split('#token=')[1]!);

async function setup() {
  const biz = await P.business(`Consent Traders ${Date.now()}`, { confirm: true });
  const owner = await ownerToken(biz.email);
  const sup = await P.staff('support', 'Sade Support');
  const req = await P.post(sup.token, '/admin/support/access-grants', {
    tenantId: biz.id,
    reason: 'Customer reports a wrong invoice total',
    durationMinutes: 20,
  }).expect(201);
  return { biz, owner, sup, grantId: req.body.id as string };
}

describe('support access needs the business to agree [SEC-06]', () => {
  it('a request grants nothing, and the business owner is e-mailed about it', async () => {
    const { biz, sup, grantId } = await setup();
    const open = await P.post(sup.token, `/admin/support/access-grants/${grantId}/session`);
    expect(open.status).toBe(409);
    expect(P.mail.sent.some((m) => m.to === biz.email && /asks to view/.test(m.subject))).toBe(
      true,
    );
  });

  it('once approved, the requesting staff member gets a read-only view as the owner', async () => {
    const { biz, owner, sup, grantId } = await setup();
    await P.post(owner, `/support/access-grants/${grantId}/approve`).expect(200);
    const open = await P.post(sup.token, `/admin/support/access-grants/${grantId}/session`).expect(
      200,
    );
    expect(open.body.url).toContain('/support-view#token=');
    const t = tokenFrom(open.body.url);

    const me = await P.get(t, '/me').expect(200);
    expect(me.body.support).toMatchObject({ grantId, staffName: 'Sade Support' });
    expect(me.body.tenants.map((x: { id: string }) => x.id)).toEqual([biz.id]);
    const access = await P.get(t, '/me/access').expect(200);
    expect(access.body.subscription.readOnly).toBe(true);
    await P.get(t, '/support/tickets').expect(200);

    // nothing can be changed, including routes that skip the permission check
    for (const [method, path] of [
      ['post', '/support/tickets'],
      ['patch', '/me'],
      ['post', `/support/access-grants/${grantId}/revoke`],
    ] as const) {
      const r = await (P.http as never as Record<string, (p: string) => import('supertest').Test>)[
        method
      ]!(path)
        .set({ Authorization: `Bearer ${t}` })
        .send({ subject: 'x', message: 'y', name: 'Hacked' });
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(r.body.code).toBe('SUPPORT_READ_ONLY');
    }
    // the owner's private sign-in history stays private
    await P.get(t, '/me/sessions').expect(403);
    // the business sees that support looked, once per session
    const log = await P.get(owner, '/org/audit-log?module=support').expect(200);
    const started = JSON.stringify(log.body).match(/opened a read-only view/g) ?? [];
    expect(started.length).toBe(1);
  });

  it('revoking ends the session at once', async () => {
    const { owner, sup, grantId } = await setup();
    await P.post(owner, `/support/access-grants/${grantId}/approve`).expect(200);
    const open = await P.post(sup.token, `/admin/support/access-grants/${grantId}/session`);
    const t = tokenFrom(open.body.url);
    await P.get(t, '/me').expect(200);
    await P.post(owner, `/support/access-grants/${grantId}/revoke`).expect(200);
    const after = await P.get(t, '/me').expect(401);
    expect(after.body.code).toBe('SUPPORT_ACCESS_ENDED');
    await P.post(sup.token, `/admin/support/access-grants/${grantId}/session`).expect(409);
  });

  it('a denied request never opens, and only the staff member who asked may use an approval', async () => {
    const a = await setup();
    await P.post(a.owner, `/support/access-grants/${a.grantId}/deny`).expect(200);
    await P.post(a.sup.token, `/admin/support/access-grants/${a.grantId}/session`).expect(409);
    await P.post(a.owner, `/support/access-grants/${a.grantId}/approve`).expect(409);

    const b = await setup();
    await P.post(b.owner, `/support/access-grants/${b.grantId}/approve`).expect(200);
    const other = await P.staff('super_admin', 'Someone Else');
    await P.post(other.token, `/admin/support/access-grants/${b.grantId}/session`).expect(403);
  });

  it('a support token is not a sign-in token, and staff without support:act cannot open sessions', async () => {
    const { owner, grantId, sup } = await setup();
    await P.post(owner, `/support/access-grants/${grantId}/approve`).expect(200);
    const kyc = await P.staff('kyc_reviewer');
    await P.post(kyc.token, `/admin/support/access-grants/${grantId}/session`).expect(403);
    const open = await P.post(sup.token, `/admin/support/access-grants/${grantId}/session`);
    const t = tokenFrom(open.body.url);
    // presented to the staff console, it is refused
    await P.get(t, '/admin/me').expect(401);
  });
});
