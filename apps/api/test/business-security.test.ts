import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migratorPool } from './helpers.js';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

// FEAT-08: business security settings: session length, allowed sign-in methods, and members' sessions.
let P: Platform;
const admin = migratorPool();
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
  await admin.end();
});

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString());
async function login(email: string) {
  const r = await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  const cookie = ((r.headers['set-cookie'] as unknown as string[]) ?? [])
    .find((c) => c.startsWith('refresh_token='))!
    .split(';')[0]!;
  return { token: r.body.accessToken as string, cookie };
}
const renew = (cookie: string) =>
  P.http.post('/auth/refresh').set('Origin', 'http://localhost:3001').set('Cookie', cookie);

async function companyWithColleague(name: string) {
  const biz = await P.business(`${name} ${Date.now()}`, { confirm: true });
  const owner = await login(biz.email);
  const roles = await P.http.get('/org/roles').set(auth(owner.token)).expect(200);
  const roleId = roles.body.roles.find((r: { key: string }) => r.key === 'accountant').id;
  const email = `colleague.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@dir.test`;
  await P.http.post('/org/invitations').set(auth(owner.token)).send({ email, roleId }).expect(201);
  await P.http
    .post('/org/invitations/accept')
    .send({
      token: P.mail.last('invitation', email)!.token,
      name: 'Bola Colleague',
      password: PASSWORD,
    })
    .expect(201);
  return { biz, owner, colleague: await login(email), colleagueEmail: email };
}

describe('business security settings [FEAT-08]', () => {
  it('records how each sign-in began, and keeps it through renewals', async () => {
    const biz = await P.business(`Method Co ${Date.now()}`, { confirm: true });
    const s = await login(biz.email);
    expect(claims(s.token).sim).toBe('password');
    const r = await renew(s.cookie).expect(200);
    expect(claims(r.body.accessToken).sim).toBe('password');
  });

  it('will not let the owner lock everyone out', async () => {
    const { owner } = await companyWithColleague('Lockout Co');
    // Google sign-in is not configured in tests, so it cannot be the only way in
    const g = await P.http
      .patch('/org/settings')
      .set(auth(owner.token))
      .send({ allowedSignIn: 'google' })
      .expect(409);
    expect(g.body.code).toBe('GOOGLE_SIGN_IN_UNAVAILABLE');
    await P.http
      .patch('/org/settings')
      .set(auth(owner.token))
      .send({ allowedSignIn: 'password', sessionIdleMinutes: 30, sessionMaxHours: 8 })
      .expect(204);
    expect((await P.http.get('/org/settings').set(auth(owner.token))).body).toMatchObject({
      allowedSignIn: 'password',
      sessionIdleMinutes: 30,
      sessionMaxHours: 8,
    });
    const access = await P.http.get('/me/access').set(auth(owner.token)).expect(200);
    expect(access.body.sessionIdleMinutes).toBe(30);
    await P.http
      .patch('/org/settings')
      .set(auth(owner.token))
      .send({ sessionIdleMinutes: 2 })
      .expect(422);
  });

  it('refuses a sign-in method the business does not allow, but still explains why', async () => {
    const { biz, colleague } = await companyWithColleague('Google Only Co');
    // as if an owner who signed in with Google had required it
    await admin.query(
      `UPDATE tenant_settings SET allowed_sign_in = 'google' WHERE tenant_id = $1`,
      [biz.id],
    );
    const blocked = await P.http.get('/support/tickets').set(auth(colleague.token)).expect(403);
    expect(blocked.body.code).toBe('SIGN_IN_METHOD_NOT_ALLOWED');
    const access = await P.http.get('/me/access').set(auth(colleague.token)).expect(200);
    expect(access.body.signInMethodRequired).toBe('google');
    // a page load signs in through the bootstrap renewal, which must report the same gates
    await admin.query(`UPDATE tenant_settings SET session_idle_minutes = 15 WHERE tenant_id = $1`, [
      biz.id,
    ]);
    const boot = await P.http
      .post('/auth/refresh?bootstrap=1')
      .set('Origin', 'http://localhost:3001')
      .set('Cookie', colleague.cookie)
      .expect(200);
    expect(boot.body.access).toMatchObject({
      signInMethodRequired: 'google',
      sessionIdleMinutes: 15,
      twoFactorRequired: false,
    });
  });

  it('ends a sign-in once it is older than the business allows', async () => {
    const { biz, colleague, colleagueEmail } = await companyWithColleague('Short Day Co');
    await admin.query(`UPDATE tenant_settings SET session_max_hours = 1 WHERE tenant_id = $1`, [
      biz.id,
    ]);
    await renew(colleague.cookie)
      .expect(200)
      .then((r) => {
        colleague.cookie = ((r.headers['set-cookie'] as unknown as string[]) ?? [])
          .find((c) => c.startsWith('refresh_token='))!
          .split(';')[0]!;
      });
    await admin.query(
      `UPDATE refresh_tokens SET created_at = created_at - interval '2 hours'
        WHERE user_id = (SELECT id FROM users WHERE lower(email) = lower($1))`,
      [colleagueEmail],
    );
    const r = await renew(colleague.cookie).expect(401);
    expect(r.body.code).toBe('SESSION_EXPIRED');
  });

  it('shows where members are signed in, and an owner can sign one out', async () => {
    const { owner, colleague } = await companyWithColleague('Team Co');
    const list = await P.http.get('/org/sessions').set(auth(owner.token)).expect(200);
    const names = list.body.sessions.map((x: { name: string }) => x.name);
    expect(names).toContain('Bola Colleague');
    expect(list.body.sessions.some((x: { current: boolean }) => x.current)).toBe(true);
    const target = list.body.sessions.find((x: { name: string }) => x.name === 'Bola Colleague');

    // an accountant may not sign others out
    await P.http.post(`/org/sessions/${target.id}/end`).set(auth(colleague.token)).expect(403);
    await P.http.post(`/org/sessions/${target.id}/end`).set(auth(owner.token)).expect(200);
    await renew(colleague.cookie).expect(401);
    await P.http.post(`/org/sessions/${target.id}/end`).set(auth(owner.token)).expect(404);
  });
});
