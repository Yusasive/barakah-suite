import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { base32Decode, totp } from '../src/auth/totp.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { Clock } from '../src/common/clock.js';
import { DbService } from '../src/db/db.service.js';
import { ProvisioningService } from '../src/platform/provisioning/provisioning.service.js';
import { testEnv } from './helpers.js';

class FakeClock extends Clock {
  t = new Date('2026-11-07T10:00:00Z');
  override now() {
    return new Date(this.t);
  }
  advance(ms: number) {
    this.t = new Date(this.t.getTime() + ms);
  }
}
const MIN = 60_000;
const PASSWORD = 'Harmattan-wind-2026';

let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
const mail = new MemoryEmailSender();
const clock = new FakeClock();
let n = 0;
const fresh = () => `user${Date.now()}${++n}@example.ng`;

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .overrideProvider(Clock)
    .useValue(clock)
    .compile();
  app = mod.createNestApplication();
  await app.init();
  http = request(app.getHttpServer());
  db = app.get(DbService);
});
afterAll(async () => {
  await app.close();
});

// ------------------------------------------------------------------ helpers
const body = (email: string, over: object = {}) => ({
  businessName: 'Al-Amin Stores',
  ownerName: 'Amina Yusuf',
  email,
  phone: '+234 803 000 0000',
  password: PASSWORD,
  ...over,
});
const register = (email: string, over: object = {}, key?: string) =>
  http
    .post('/auth/register')
    .set(key ? { 'idempotency-key': key } : {})
    .send(body(email, over));
const verifyEmail = (email: string) =>
  http.post('/auth/verify-email').send({ token: mail.last('verify_email', email)!.token });
const login = (email: string, password = PASSWORD) =>
  http.post('/auth/login').send({ email, password });
const cookieOf = (res: request.Response): string | undefined =>
  (res.headers['set-cookie'] as unknown as string[] | undefined)
    ?.find((c) => c.startsWith('refresh_token='))
    ?.split(';')[0];
const refresh = (cookie: string, origin?: string) =>
  http
    .post('/auth/refresh')
    .set('cookie', cookie)
    .set(origin ? { origin } : {});
const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString());
const authed = (token: string) => ({ authorization: `Bearer ${token}` });

async function session() {
  const email = fresh();
  const r = await register(email).expect(201);
  await verifyEmail(email).expect(204);
  const l = await login(email).expect(200);
  return {
    email,
    userId: r.body.userId as string,
    tenantId: r.body.tenantId as string,
    token: l.body.accessToken as string,
    cookie: cookieOf(l)!,
  };
}

// ------------------------------------------------------------------- tests
describe('registration', () => {
  it('creates the account and company, and sends a verification e-mail', async () => {
    const email = fresh();
    const r = await register(email).expect(201);
    expect(r.body.userId).toBeTruthy();
    expect(r.body.tenantId).toBeTruthy();
    const m = mail.last('verify_email', email)!;
    expect(m.text).toContain('/verify-email?token=');
    expect(JSON.stringify(r.body)).not.toContain(PASSWORD);
  });

  it('refuses weak passwords with the reasons', async () => {
    const r = await register(fresh(), { password: 'password123' }).expect(422);
    expect(r.body.code).toBe('WEAK_PASSWORD');
    expect(r.body.errors.map((e: { code: string }) => e.code)).toContain('TOO_COMMON');
  });

  it('validates fields', async () => {
    const r = await register('not-an-email', { phone: 'abc', businessName: 'x' }).expect(422);
    expect(r.body.errors.map((e: { path: string }) => e.path).sort()).toEqual([
      'businessName',
      'email',
      'phone',
    ]);
  });

  it('refuses a second account for the same e-mail, ignoring case', async () => {
    const email = fresh();
    await register(email).expect(201);
    const r = await register(email.toUpperCase()).expect(409);
    expect(r.body.code).toBe('EMAIL_ALREADY_REGISTERED');
  });

  it('is safe to retry: the same idempotency key creates nothing twice', async () => {
    const email = fresh();
    const key = randomUUID();
    const first = await register(email, {}, key).expect(201);
    const again = await register(email, {}, key).expect(200);
    expect(again.body.userId).toBe(first.body.userId);
    expect(again.body.tenantId).toBe(first.body.tenantId);
    expect(mail.sent.filter((m) => m.to === email)).toHaveLength(1);
  });

  it('five simultaneous sign-ups for one e-mail create exactly one account', async () => {
    const email = fresh();
    const results = await Promise.all(Array.from({ length: 5 }, () => register(email)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => [201, 409].includes(r.status))).toBe(true);
  });
});

describe('verification and login', () => {
  it('cannot log in before verifying the e-mail', async () => {
    const email = fresh();
    await register(email).expect(201);
    const r = await login(email).expect(403);
    expect(r.body.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('a verification link works once', async () => {
    const email = fresh();
    await register(email).expect(201);
    const token = mail.last('verify_email', email)!.token;
    await http.post('/auth/verify-email').send({ token }).expect(204);
    const again = await http.post('/auth/verify-email').send({ token }).expect(400);
    expect(again.body.code).toBe('TOKEN_INVALID');
  });

  it('a verification link expires after 24 hours', async () => {
    const email = fresh();
    await register(email).expect(201);
    const token = mail.last('verify_email', email)!.token;
    clock.advance(25 * 60 * MIN);
    await http.post('/auth/verify-email').send({ token }).expect(400);
  });

  it('an unknown token is refused', async () => {
    await http
      .post('/auth/verify-email')
      .send({ token: 'x'.repeat(43) })
      .expect(400);
  });

  it('logs in, returns the company and role, and sets a hardened session cookie', async () => {
    const s = await session();
    const l = await login(s.email).expect(200);
    expect(l.body.tenant).toMatchObject({ id: s.tenantId, name: 'Al-Amin Stores', role: 'owner' });
    expect(l.body.accessToken).toBeTruthy();
    expect(l.body.refreshToken).toBeUndefined();
    const raw = (l.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('refresh_token='),
    )!;
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    expect(raw).toMatch(/Path=\/auth/);
    expect(claims(l.body.accessToken)).toMatchObject({ sub: s.userId, tid: s.tenantId });
  });

  it('wrong password and unknown e-mail look identical', async () => {
    const s = await session();
    const wrong = await login(s.email, 'Wrong-password-1').expect(401);
    const unknown = await login(fresh(), 'Wrong-password-1').expect(401);
    expect(wrong.body.code).toBe('INVALID_CREDENTIALS');
    expect({ code: unknown.body.code, title: unknown.body.title }).toEqual({
      code: wrong.body.code,
      title: wrong.body.title,
    });
  });

  it('locks the account for 15 minutes after five wrong passwords', async () => {
    const s = await session();
    for (let i = 0; i < 5; i++) await login(s.email, 'Wrong-password-1').expect(401);
    const locked = await login(s.email).expect(429); // even the right password
    expect(locked.body.code).toBe('ACCOUNT_LOCKED');
    clock.advance(16 * MIN);
    await login(s.email).expect(200);
  });

  it('a successful login resets the failure count', async () => {
    const s = await session();
    for (let i = 0; i < 4; i++) await login(s.email, 'Wrong-password-1').expect(401);
    await login(s.email).expect(200);
    for (let i = 0; i < 4; i++) await login(s.email, 'Wrong-password-1').expect(401);
    await login(s.email).expect(200); // still not locked
  });
});

describe('access control basics', () => {
  it('deny by default: protected routes need a valid token', async () => {
    const s = await session();
    expect((await http.get('/me').expect(401)).body.code).toBe('UNAUTHENTICATED');
    await http.get('/me').set(authed('garbage')).expect(401);
    const ok = await http.get('/me').set(authed(s.token)).expect(200);
    expect(ok.body).toMatchObject({ email: s.email, twoFactorEnabled: false });
    expect(JSON.stringify(ok.body)).not.toMatch(/password|hash|secret/i);
  });

  it('access tokens expire after 15 minutes', async () => {
    const s = await session();
    clock.advance(14 * MIN);
    await http.get('/me').set(authed(s.token)).expect(200);
    clock.advance(2 * MIN);
    await http.get('/me').set(authed(s.token)).expect(401);
  });

  it('health stays open', async () => {
    await http.get('/health/live').expect(200);
  });
});

describe('refresh tokens and sessions', () => {
  it('rotates the refresh token and keeps working', async () => {
    const s = await session();
    const r = await refresh(s.cookie).expect(200);
    const next = cookieOf(r)!;
    expect(next).toBeTruthy();
    expect(next).not.toBe(s.cookie);
    await http.get('/me').set(authed(r.body.accessToken)).expect(200);
    await refresh(next).expect(200);
  });

  it('reusing an old refresh token ends the whole session (theft detection)', async () => {
    const s = await session();
    const first = await refresh(s.cookie).expect(200);
    const current = cookieOf(first)!;
    clock.advance(60_000);
    const replay = await refresh(s.cookie).expect(401); // the stolen, already-rotated token
    expect(replay.body.code).toBe('TOKEN_REUSED');
    await refresh(current).expect(401); // the legitimate holder is signed out too
  });

  it('a reload that lost the renewed cookie keeps the person signed in [SEC-03]', async () => {
    const s = await session();
    await refresh(s.cookie).expect(200); // the page reloaded before the browser stored this answer
    const again = await refresh(s.cookie).expect(200); // so it sends the spent token again
    await http.get('/me').set(authed(again.body.accessToken)).expect(200);
    await refresh(cookieOf(again)!).expect(200);
  });

  it('simultaneous refreshes (several tabs) all keep working [SEC-03]', async () => {
    const s = await session();
    const rs = await Promise.all([refresh(s.cookie), refresh(s.cookie), refresh(s.cookie)]);
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    for (const r of rs) await refresh(cookieOf(r)!).expect(200);
  });

  it('refuses requests with no cookie, and browser requests from another origin', async () => {
    const s = await session();
    await http.post('/auth/refresh').expect(401);
    const bad = await refresh(s.cookie, 'https://evil.example').expect(403);
    expect(bad.body.code).toBe('FORBIDDEN');
    await refresh(s.cookie, 'http://localhost:3001').expect(200);
  });

  it('an expired refresh token cannot be used', async () => {
    const s = await session();
    clock.advance(31 * 24 * 60 * MIN);
    await refresh(s.cookie).expect(401);
  });

  it('logout ends the session', async () => {
    const s = await session();
    await http.post('/auth/logout').set('cookie', s.cookie).expect(204);
    await refresh(s.cookie).expect(401);
  });

  it('lists sessions and ends another one', async () => {
    const s = await session();
    const second = await login(s.email).expect(200);
    const list = await http.get('/me/sessions').set(authed(s.token)).expect(200);
    expect(list.body.sessions).toHaveLength(2);
    const other = list.body.sessions.find((x: { current: boolean }) => !x.current);
    expect(list.body.sessions.filter((x: { current: boolean }) => x.current)).toHaveLength(1);
    await http.delete(`/me/sessions/${other.id}`).set(authed(s.token)).expect(204);
    await refresh(cookieOf(second)!).expect(401);
    await refresh(s.cookie).expect(200);
  });
});

describe('password reset', () => {
  it('looks the same whether or not the e-mail exists, and only sends to real accounts', async () => {
    const s = await session();
    const ghost = fresh();
    const a = await http.post('/auth/forgot-password').send({ email: s.email }).expect(202);
    const b = await http.post('/auth/forgot-password').send({ email: ghost }).expect(202);
    expect(a.body).toEqual(b.body);
    expect(mail.last('reset_password', s.email)).toBeTruthy();
    expect(mail.last('reset_password', ghost)).toBeUndefined();
  });

  it('resets the password, signs out every device, and works only once', async () => {
    const s = await session();
    await http.post('/auth/forgot-password').send({ email: s.email }).expect(202);
    const token = mail.last('reset_password', s.email)!.token;
    await http
      .post('/auth/reset-password')
      .send({ token, password: 'Savannah-dusk-2027' })
      .expect(204);
    await refresh(s.cookie).expect(401);
    await login(s.email, PASSWORD).expect(401);
    await login(s.email, 'Savannah-dusk-2027').expect(200);
    expect(
      (
        await http
          .post('/auth/reset-password')
          .send({ token, password: 'Another-pass-2028' })
          .expect(400)
      ).body.code,
    ).toBe('TOKEN_INVALID');
  });

  it('a reset link expires after 30 minutes', async () => {
    const s = await session();
    await http.post('/auth/forgot-password').send({ email: s.email }).expect(202);
    const token = mail.last('reset_password', s.email)!.token;
    clock.advance(31 * MIN);
    await http
      .post('/auth/reset-password')
      .send({ token, password: 'Savannah-dusk-2027' })
      .expect(400);
  });

  it('applies the password rules, and using one link cancels the others', async () => {
    const s = await session();
    await http.post('/auth/forgot-password').send({ email: s.email }).expect(202);
    const t1 = mail.last('reset_password', s.email)!.token;
    await http.post('/auth/forgot-password').send({ email: s.email }).expect(202);
    const t2 = mail.last('reset_password', s.email)!.token;
    expect(
      (await http.post('/auth/reset-password').send({ token: t2, password: 'short' }).expect(422))
        .body.code,
    ).toBe('WEAK_PASSWORD');
    await http
      .post('/auth/reset-password')
      .send({ token: t2, password: 'Savannah-dusk-2027' })
      .expect(204);
    await http
      .post('/auth/reset-password')
      .send({ token: t1, password: 'Savannah-dusk-2028' })
      .expect(400);
  });

  it('resetting clears a lockout', async () => {
    const s = await session();
    for (let i = 0; i < 5; i++) await login(s.email, 'Wrong-password-1').expect(401);
    await login(s.email).expect(429);
    await http.post('/auth/forgot-password').send({ email: s.email }).expect(202);
    await http
      .post('/auth/reset-password')
      .send({ token: mail.last('reset_password', s.email)!.token, password: 'Savannah-dusk-2027' })
      .expect(204);
    await login(s.email, 'Savannah-dusk-2027').expect(200);
  });
});

describe('two-factor authentication', () => {
  const codeFor = (secret: string, offsetSeconds = 0) =>
    totp(base32Decode(secret), clock.now().getTime() / 1000 + offsetSeconds);

  async function enabled() {
    const s = await session();
    const setup = await http.post('/me/2fa/enable').set(authed(s.token)).expect(200);
    const secret = setup.body.secret as string;
    expect(setup.body.otpauthUrl).toContain('otpauth://totp/');
    const confirm = await http
      .post('/me/2fa/confirm')
      .set(authed(s.token))
      .send({ code: codeFor(secret) })
      .expect(200);
    clock.advance(31_000); // the confirming code's step is spent; move on like a real person would
    return { ...s, secret, recovery: confirm.body.recoveryCodes as string[] };
  }

  it('refuses a wrong code when enabling, then enables and gives ten recovery codes', async () => {
    const s = await session();
    const setup = await http.post('/me/2fa/enable').set(authed(s.token)).expect(200);
    expect(
      (await http.post('/me/2fa/confirm').set(authed(s.token)).send({ code: '000000' }).expect(401))
        .body.code,
    ).toBe('INVALID_MFA_CODE');
    const ok = await http
      .post('/me/2fa/confirm')
      .set(authed(s.token))
      .send({ code: codeFor(setup.body.secret) })
      .expect(200);
    expect(ok.body.recoveryCodes).toHaveLength(10);
    expect(new Set(ok.body.recoveryCodes).size).toBe(10);
    expect((await http.get('/me').set(authed(s.token)).expect(200)).body.twoFactorEnabled).toBe(
      true,
    );
  });

  it('the secret is stored encrypted, never in plain text', async () => {
    const s = await enabled();
    const row = await db.forUser(s.userId, (tx) =>
      tx.query('SELECT totp_secret_enc, recovery_codes FROM users WHERE id=$1', [s.userId]),
    );
    expect(row.rows[0].totp_secret_enc).toMatch(/^v1\./);
    expect(row.rows[0].totp_secret_enc).not.toContain(s.secret);
    expect(JSON.stringify(row.rows[0].recovery_codes)).not.toContain(
      s.recovery[0]!.replace('-', ''),
    );
  });

  it('login then asks for a code, and gives no session until it is right', async () => {
    const s = await enabled();
    const l = await login(s.email).expect(200);
    expect(l.body.mfaRequired).toBe(true);
    expect(l.body.accessToken).toBeUndefined();
    expect(cookieOf(l)).toBeUndefined();
    const bad = await http
      .post('/auth/2fa/verify')
      .send({ mfaToken: l.body.mfaToken, code: '123456' })
      .expect(401);
    expect(bad.body.code).toBe('INVALID_MFA_CODE');
    const good = await http
      .post('/auth/2fa/verify')
      .send({ mfaToken: l.body.mfaToken, code: codeFor(s.secret) })
      .expect(200);
    expect(good.body.accessToken).toBeTruthy();
    expect(cookieOf(good)).toBeTruthy();
  });

  it('a code cannot be used twice (replay protection)', async () => {
    const s = await enabled();
    const code = codeFor(s.secret);
    const l1 = await login(s.email).expect(200);
    await http.post('/auth/2fa/verify').send({ mfaToken: l1.body.mfaToken, code }).expect(200);
    const l2 = await login(s.email).expect(200);
    await http.post('/auth/2fa/verify').send({ mfaToken: l2.body.mfaToken, code }).expect(401);
  });

  it('the same code submitted twice at once is accepted only once', async () => {
    const s = await enabled();
    const code = codeFor(s.secret);
    const [a, b] = await Promise.all([login(s.email), login(s.email)]);
    const rs = await Promise.all(
      [a, b].map((l) => http.post('/auth/2fa/verify').send({ mfaToken: l.body.mfaToken, code })),
    );
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it('accepts a recovery code once', async () => {
    const s = await enabled();
    const l1 = await login(s.email).expect(200);
    await http
      .post('/auth/2fa/verify')
      .send({ mfaToken: l1.body.mfaToken, recoveryCode: s.recovery[0] })
      .expect(200);
    const l2 = await login(s.email).expect(200);
    await http
      .post('/auth/2fa/verify')
      .send({ mfaToken: l2.body.mfaToken, recoveryCode: s.recovery[0] })
      .expect(401);
    await http
      .post('/auth/2fa/verify')
      .send({ mfaToken: l2.body.mfaToken, recoveryCode: s.recovery[1] })
      .expect(200);
  });

  it('five wrong codes lock the account', async () => {
    const s = await enabled();
    const l = await login(s.email).expect(200);
    for (let i = 0; i < 5; i++)
      await http
        .post('/auth/2fa/verify')
        .send({ mfaToken: l.body.mfaToken, code: '000000' })
        .expect(401);
    const locked = await http
      .post('/auth/2fa/verify')
      .send({ mfaToken: l.body.mfaToken, code: codeFor(s.secret) })
      .expect(429);
    expect(locked.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('the pending-login token expires after five minutes, and an access token cannot stand in for it', async () => {
    const s = await enabled();
    const l = await login(s.email).expect(200);
    await http
      .post('/auth/2fa/verify')
      .send({ mfaToken: s.token, code: codeFor(s.secret) })
      .expect(401);
    clock.advance(6 * MIN);
    await http
      .post('/auth/2fa/verify')
      .send({ mfaToken: l.body.mfaToken, code: codeFor(s.secret) })
      .expect(401);
  });

  it('turning it off needs the password and a current code', async () => {
    const s = await enabled();
    const t = (
      await (async () => {
        const l = await login(s.email);
        return http
          .post('/auth/2fa/verify')
          .send({ mfaToken: l.body.mfaToken, code: codeFor(s.secret) });
      })()
    ).body.accessToken;
    await http
      .post('/me/2fa/disable')
      .set(authed(t))
      .send({ password: 'Wrong-password-1', code: codeFor(s.secret, 30) })
      .expect(401);
    clock.advance(31_000);
    await http
      .post('/me/2fa/disable')
      .set(authed(t))
      .send({ password: PASSWORD, code: codeFor(s.secret) })
      .expect(204);
    expect((await login(s.email).expect(200)).body.mfaRequired).toBe(false);
  });
});

describe('several companies', () => {
  it('lists memberships and switches the active company, which persists through refresh', async () => {
    const s = await session();
    const second = randomUUID();
    await db.run({ tenantId: second, userId: s.userId }, (tx) =>
      app.get(ProvisioningService).provision(tx, {
        tenantId: second,
        ownerUserId: s.userId,
        businessName: 'Second Co',
        planKey: 'growth-standard',
        email: s.email,
        today: clock.now(),
      }),
    );
    const list = await http.get('/me/tenants').set(authed(s.token)).expect(200);
    expect(list.body.tenants.map((t: { name: string }) => t.name).sort()).toEqual([
      'Al-Amin Stores',
      'Second Co',
    ]);

    // signing in counts as using the first company, so switch a moment later
    clock.advance(60_000);
    const sw = await http
      .post('/me/switch-tenant')
      .set(authed(s.token))
      .send({ tenantId: second })
      .expect(200);
    expect(sw.body.tenant).toMatchObject({ id: second, name: 'Second Co', role: 'owner' });
    expect(claims(sw.body.accessToken).tid).toBe(second);

    const r = await refresh(s.cookie).expect(200);
    expect(claims(r.body.accessToken).tid).toBe(second);
    const again = await login(s.email).expect(200);
    expect(again.body.tenant.id).toBe(second); // the most recently used company comes first
  });

  it('refuses switching to a company the person does not belong to', async () => {
    const a = await session();
    const b = await session();
    const r = await http
      .post('/me/switch-tenant')
      .set(authed(a.token))
      .send({ tenantId: b.tenantId })
      .expect(403);
    expect(r.body.code).toBe('FORBIDDEN');
  });

  it("one person cannot see another person's companies or sessions", async () => {
    const a = await session();
    const b = await session();
    const lb = await http.get('/me/tenants').set(authed(b.token)).expect(200);
    expect(lb.body.tenants.map((t: { id: string }) => t.id)).toEqual([b.tenantId]);
    const sessions = await http.get('/me/sessions').set(authed(a.token)).expect(200);
    const bSess = await http.get('/me/sessions').set(authed(b.token)).expect(200);
    expect(sessions.body.sessions.map((x: { id: string }) => x.id)).not.toContain(
      bSess.body.sessions[0].id,
    );
    // ending someone else's session id does nothing to it
    await http.delete(`/me/sessions/${bSess.body.sessions[0].id}`).set(authed(a.token)).expect(204);
    await refresh(b.cookie).expect(200);
  });
});

describe('profile', () => {
  it('updates name and phone', async () => {
    const s = await session();
    await http
      .patch('/me')
      .set(authed(s.token))
      .send({ name: 'Amina Y. Yusuf', phone: '+234 802 111 2222' })
      .expect(204);
    const me = await http.get('/me').set(authed(s.token)).expect(200);
    expect(me.body).toMatchObject({ name: 'Amina Y. Yusuf', phone: '+234 802 111 2222' });
    await http.patch('/me').set(authed(s.token)).send({ phone: 'abc' }).expect(422);
  });
});
