import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { base32Decode, totp } from '../src/auth/totp.js';
import { loadEnv } from '../src/config/env.js';
import { createStaff } from '../src/platform/admin/create-staff.js';
import { configureApp } from '../src/security/http.js';
import { appPool, asTenant, platformPool, testEnv, url } from './helpers.js';

const PLATFORM_SECRET = 'platform-secret-platform-secret-9876543';
const platformEnv = {
  DATABASE_PLATFORM_URL: url('barakah_platform', 'platform_dev'),
  PLATFORM_JWT_SECRET: PLATFORM_SECRET,
  ADMIN_BASE_URL: 'http://localhost:3003',
};
const TOTP_KEY = Buffer.alloc(32, 7);

async function boot(over: Record<string, string>) {
  const e = testEnv(over);
  Object.assign(process.env, e);
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const a = mod.createNestApplication();
  configureApp(a, loadEnv(e));
  await a.init();
  return a;
}

let app: INestApplication;
let http: ReturnType<typeof request>;
const pool = platformPool();
const tenantApp = appPool();
let n = 0;
const code = (secret: string, at = Date.now()) => totp(base32Decode(secret), Math.floor(at / 1000));

async function newStaff(over: Partial<Parameters<typeof createStaff>[2]> = {}) {
  const email = `staff${Date.now()}${++n}@barakah.test`;
  const r = await createStaff(pool, TOTP_KEY, {
    email,
    name: 'Test Staff',
    role: 'super_admin',
    ...over,
  });
  return { email, password: r.password!, secret: r.secret! };
}
async function signIn(s: { email: string; password: string; secret: string }, at = Date.now()) {
  const l = await http.post('/admin/auth/login').send({ email: s.email, password: s.password });
  expect(l.status).toBe(200);
  const m = await http
    .post('/admin/auth/mfa')
    .set('Origin', platformEnv.ADMIN_BASE_URL)
    .send({ mfaToken: l.body.mfaToken, code: code(s.secret, at) });
  return m;
}
const cookieOf = (res: request.Response) =>
  ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).find((c) =>
    c.startsWith('platform_refresh='),
  );

beforeAll(async () => {
  app = await boot(platformEnv);
  http = request(app.getHttpServer());
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await tenantApp.end();
});

describe('platform staff sign-in', () => {
  it('needs the password and then a code from the authenticator app, and issues a session only after both', async () => {
    const s = await newStaff();
    const l = await http.post('/admin/auth/login').send({ email: s.email, password: s.password });
    expect(l.status).toBe(200);
    expect(l.body.accessToken).toBeUndefined(); // the first step alone is never a session
    expect(cookieOf(l)).toBeUndefined();
    const m = await signIn(s);
    expect(m.status).toBe(200);
    expect(m.body.accessToken).toBeTruthy();
    expect(m.body.staff).toMatchObject({ email: s.email, role: 'super_admin' });
    const ck = cookieOf(m)!;
    expect(ck).toMatch(/HttpOnly/i);
    expect(ck).toMatch(/SameSite=Strict/i);
    expect(ck).toMatch(/Path=\/admin\/auth/);
    const me = await http.get('/admin/me').set('Authorization', `Bearer ${m.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(s.email);
  });

  it('answers a wrong password and an unknown e-mail identically', async () => {
    const s = await newStaff();
    const wrong = await http
      .post('/admin/auth/login')
      .send({ email: s.email, password: 'Not-The-Password-1' });
    const unknown = await http
      .post('/admin/auth/login')
      .send({ email: 'nobody@barakah.test', password: 'Not-The-Password-1' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.code ?? wrong.body.type).toEqual(unknown.body.code ?? unknown.body.type);
    expect(wrong.body.detail ?? wrong.body.message).toEqual(
      unknown.body.detail ?? unknown.body.message,
    );
  });

  it('refuses a wrong code, and a right code only once', async () => {
    const s = await newStaff();
    const l = await http.post('/admin/auth/login').send({ email: s.email, password: s.password });
    const bad = await http
      .post('/admin/auth/mfa')
      .send({ mfaToken: l.body.mfaToken, code: '000000' });
    expect(bad.status).toBe(401);
    const good = code(s.secret);
    const ok = await http.post('/admin/auth/mfa').send({ mfaToken: l.body.mfaToken, code: good });
    expect(ok.status).toBe(200);
    // the same code, even with a fresh first step, is a replay
    const l2 = await http.post('/admin/auth/login').send({ email: s.email, password: s.password });
    const again = await http
      .post('/admin/auth/mfa')
      .send({ mfaToken: l2.body.mfaToken, code: good });
    expect(again.status).toBe(401);
  });

  it('locks the account after five wrong passwords, even for the right one afterwards', async () => {
    const s = await newStaff();
    for (let i = 0; i < 5; i++)
      expect(
        (
          await http
            .post('/admin/auth/login')
            .send({ email: s.email, password: 'Wrong-Password-9' })
        ).status,
      ).toBe(401);
    const locked = await http
      .post('/admin/auth/login')
      .send({ email: s.email, password: s.password });
    expect(locked.status).toBe(423);
  });

  it('renews quietly, spends each refresh token once, and ends the whole sign-in if a spent one is replayed', async () => {
    const s = await newStaff();
    const first = await signIn(s);
    const c1 = cookieOf(first)!.split(';')[0]!;
    const r1 = await http
      .post('/admin/auth/refresh')
      .set('Origin', platformEnv.ADMIN_BASE_URL)
      .set('Cookie', c1);
    expect(r1.status).toBe(200);
    const c2 = cookieOf(r1)!.split(';')[0]!;
    expect(c2).not.toBe(c1);
    // a while later, replaying the first (already spent) token is theft: it fails, and the newest token dies with it
    await pool.query(
      `UPDATE platform_sessions SET used_at = used_at - interval '5 minutes' WHERE used_at IS NOT NULL
         AND user_id = (SELECT id FROM platform_users WHERE lower(email) = lower($1))`,
      [s.email],
    );
    const replay = await http
      .post('/admin/auth/refresh')
      .set('Origin', platformEnv.ADMIN_BASE_URL)
      .set('Cookie', c1);
    expect(replay.status).toBe(401);
    const newest = await http
      .post('/admin/auth/refresh')
      .set('Origin', platformEnv.ADMIN_BASE_URL)
      .set('Cookie', c2);
    expect(newest.status).toBe(401);
  });

  it('a reload that races an in-flight renewal keeps the person signed in', async () => {
    const s = await newStaff();
    const first = await signIn(s);
    const c1 = cookieOf(first)!.split(';')[0]!;
    const r1 = await http
      .post('/admin/auth/refresh')
      .set('Origin', platformEnv.ADMIN_BASE_URL)
      .set('Cookie', c1);
    expect(r1.status).toBe(200);
    // the browser never saw r1's new cookie (the page reloaded), so it sends the spent one again straight away
    const again = await http
      .post('/admin/auth/refresh')
      .set('Origin', platformEnv.ADMIN_BASE_URL)
      .set('Cookie', c1);
    expect(again.status).toBe(200);
    const c3 = cookieOf(again)!.split(';')[0]!;
    const next = await http
      .post('/admin/auth/refresh')
      .set('Origin', platformEnv.ADMIN_BASE_URL)
      .set('Cookie', c3);
    expect(next.status).toBe(200);
  });

  it('follows COOKIE_SAMESITE so a console on another site keeps its renewal cookie', async () => {
    const other = await boot({ ...platformEnv, COOKIE_SAMESITE: 'none' });
    try {
      const s = await newStaff();
      const l = await request(other.getHttpServer())
        .post('/admin/auth/login')
        .send({ email: s.email, password: s.password });
      const m = await request(other.getHttpServer())
        .post('/admin/auth/mfa')
        .set('Origin', platformEnv.ADMIN_BASE_URL)
        .send({ mfaToken: l.body.mfaToken, code: code(s.secret) });
      const ck = cookieOf(m)!;
      expect(ck).toMatch(/SameSite=None/i);
      expect(ck).toMatch(/Secure/i);
    } finally {
      await other.close();
      delete process.env.COOKIE_SAMESITE;
    }
  });

  it('logging out ends the sign-in', async () => {
    const s = await newStaff();
    const first = await signIn(s);
    const c = cookieOf(first)!.split(';')[0]!;
    expect(
      (
        await http
          .post('/admin/auth/logout')
          .set('Origin', platformEnv.ADMIN_BASE_URL)
          .set('Cookie', c)
      ).status,
    ).toBe(204);
    expect(
      (
        await http
          .post('/admin/auth/refresh')
          .set('Origin', platformEnv.ADMIN_BASE_URL)
          .set('Cookie', c)
      ).status,
    ).toBe(401);
  });

  it('refuses cookie requests from any other origin', async () => {
    const s = await newStaff();
    const first = await signIn(s);
    const c = cookieOf(first)!.split(';')[0]!;
    const r = await http
      .post('/admin/auth/refresh')
      .set('Origin', 'https://evil.example')
      .set('Cookie', c);
    expect(r.status).toBe(403);
  });

  it('a disabled account loses access at once, not when its token expires', async () => {
    const s = await newStaff();
    const m = await signIn(s);
    await pool.query(`UPDATE platform_users SET status='disabled' WHERE lower(email)=lower($1)`, [
      s.email,
    ]);
    const me = await http.get('/admin/me').set('Authorization', `Bearer ${m.body.accessToken}`);
    expect(me.status).toBe(401);
  });
});

// a 40x40 PNG: big enough for the picture checks, made by hand so the test needs no image library
function tinyPng(): string {
  const { deflateSync, crc32 } = require('node:zlib') as typeof import('node:zlib');
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(40, 0);
  ihdr.writeUInt32BE(40, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc(40 * (1 + 40 * 3), 0x7f);
  for (let y = 0; y < 40; y++) raw[y * (1 + 40 * 3)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

describe('a staff member’s own profile', () => {
  it('keeps work and contact details, and shows open sign-ins and recent activity', async () => {
    const s = await newStaff();
    const token = (await signIn(s)).body.accessToken as string;
    const auth = { Authorization: `Bearer ${token}` };
    const save = await http.patch('/admin/auth/profile').set(auth).send({
      name: 'Amina Bello',
      email: s.email,
      phone: '+234 801 234 5678',
      jobTitle: 'Head of Operations',
      department: 'Operations',
      location: 'Lagos',
      timezone: 'Africa/Lagos',
      bio: 'Keeps the platform running.',
    });
    expect(save.status).toBe(200);
    const p = await http.get('/admin/auth/profile').set(auth);
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({
      name: 'Amina Bello',
      phone: '+234 801 234 5678',
      jobTitle: 'Head of Operations',
      department: 'Operations',
      location: 'Lagos',
      timezone: 'Africa/Lagos',
      avatarVersion: null,
    });
    expect(p.body.sessions.length).toBe(1);
    expect(p.body.activity.map((a: { action: string }) => a.action)).toContain(
      'staff.profile_updated',
    );
    // an empty field clears it; a field left out is kept
    await http
      .patch('/admin/auth/profile')
      .set(auth)
      .send({ name: 'Amina Bello', email: s.email, phone: '' });
    const after = await http.get('/admin/auth/profile').set(auth);
    expect(after.body.phone).toBeNull();
    expect(after.body.jobTitle).toBe('Head of Operations');
    const bad = await http
      .patch('/admin/auth/profile')
      .set(auth)
      .send({ name: 'Amina Bello', email: s.email, phone: '<script>' });
    expect(bad.status).toBe(422);
  });

  it('sets, serves and removes a profile picture, and the session carries its version', async () => {
    const s = await newStaff();
    const first = await signIn(s);
    const auth = { Authorization: `Bearer ${first.body.accessToken}` };
    expect((await http.get('/admin/auth/avatar').set(auth)).status).toBe(404);
    const put = await http.put('/admin/auth/avatar').set(auth).send({ dataBase64: tinyPng() });
    expect(put.status).toBe(200);
    expect(typeof put.body.avatarVersion).toBe('number');
    const img = await http.get('/admin/auth/avatar').set(auth);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    const renewed = await http
      .post('/admin/auth/refresh')
      .set('Origin', platformEnv.ADMIN_BASE_URL)
      .set('Cookie', cookieOf(first)!.split(';')[0]!);
    expect(renewed.body.staff.avatarVersion).toBe(put.body.avatarVersion);
    const notImage = await http
      .put('/admin/auth/avatar')
      .set(auth)
      .send({ dataBase64: Buffer.from('hello').toString('base64') });
    expect(notImage.status).toBe(422);
    expect((await http.delete('/admin/auth/avatar').set(auth)).status).toBe(204);
    expect((await http.get('/admin/auth/avatar').set(auth)).status).toBe(404);
  });

  it('can sign out of every device at once', async () => {
    const s = await newStaff();
    const first = await signIn(s);
    const auth = { Authorization: `Bearer ${first.body.accessToken}` };
    expect((await http.post('/admin/auth/sessions/end-all').set(auth)).status).toBe(204);
    const r = await http
      .post('/admin/auth/refresh')
      .set('Origin', platformEnv.ADMIN_BASE_URL)
      .set('Cookie', cookieOf(first)!.split(';')[0]!);
    expect(r.status).toBe(401);
  });
});

describe('staff permissions on KYC and vendor governance [SEC-01]', () => {
  const routes: Array<[string, string, object?]> = [
    ['get', '/admin/kyc'],
    ['post', `/admin/kyc/${randomUUID()}/cac/review`, { decision: 'approved' }],
    ['get', '/admin/vendors'],
    ['post', `/admin/vendors/${randomUUID()}/review`, { decision: 'approved' }],
    ['get', '/admin/vendors/complaints'],
    ['post', `/admin/vendors/complaints/${randomUUID()}/resolve`, {}],
    ['get', '/admin/vendors/reviews'],
    ['post', `/admin/vendors/reviews/${randomUUID()}/moderate`, {}],
    ['get', '/admin/vendors/ranking-config'],
    ['patch', '/admin/vendors/ranking-config', {}],
    ['get', '/admin/vendors/analytics'],
  ];
  const call = (token: string, [method, path, body]: (typeof routes)[number]) => {
    const r = (http as unknown as Record<string, (p: string) => request.Test>)[method]!(path).set(
      'Authorization',
      `Bearer ${token}`,
    );
    return body ? r.send(body) : r;
  };

  it('refuses every KYC and vendor route to a support role', async () => {
    const s = await newStaff({ role: 'support' });
    const token = (await signIn(s)).body.accessToken as string;
    for (const r of routes) expect((await call(token, r)).status, `${r[0]} ${r[1]}`).toBe(403);
  });

  it('still lets a super admin and a KYC reviewer read the queues', async () => {
    for (const role of ['super_admin', 'kyc_reviewer'] as const) {
      const s = await newStaff({ role });
      const token = (await signIn(s)).body.accessToken as string;
      expect((await call(token, routes[0]!)).status).toBe(200);
      expect((await call(token, routes[2]!)).status).toBe(200);
    }
  });
});

describe('sidebar queue counts [ADM-01]', () => {
  it('counts only the queues the role can open', async () => {
    const get = async (role?: 'kyc_reviewer') => {
      const t = (await signIn(await newStaff(role ? { role } : {}))).body.accessToken;
      return (await http.get('/admin/queue-counts').set('Authorization', `Bearer ${t}`).expect(200))
        .body.counts as Record<string, number>;
    };
    expect(Object.keys(await get('kyc_reviewer')).sort()).toEqual([
      'funding',
      'kyc',
      'vendors',
      'zakah-remittances',
    ]);
    const all = await get();
    expect(Object.keys(all).sort()).toEqual([
      'approvals',
      'funding',
      'kyc',
      'requests',
      'support',
      'vendors',
      'zakah-remittances',
    ]);
    expect(Object.values(all).every((n) => Number.isInteger(n))).toBe(true);
  });
});

describe('revenue on the overview is finance information [SEC-14]', () => {
  it('only roles with finance:read see it', async () => {
    const kyc = (await signIn(await newStaff({ role: 'kyc_reviewer' }))).body.accessToken;
    const su = (await signIn(await newStaff())).body.accessToken;
    const as = (t: string) => http.get('/admin/overview').set('Authorization', `Bearer ${t}`);
    expect((await as(kyc).expect(200)).body.revenue).toBeNull();
    expect((await as(su).expect(200)).body.revenue).toMatchObject({
      thisMonth: expect.any(String),
    });
  });
});

describe('one idle limit for the staff console [SEC-12]', () => {
  it('sends ADMIN_IDLE_SECONDS with each session, so the console timer and its wording agree', async () => {
    const m = await signIn(await newStaff());
    expect(m.body.idleSeconds).toBe(900);
  });
});

describe('the session tells the console what the role may open [SEC-08]', () => {
  it('carries the role permissions after sign-in and after renewal', async () => {
    const s = await newStaff({ role: 'kyc_reviewer' });
    const m = await signIn(s);
    expect(m.body.staff.permissions).toContain('kyc:review');
    expect(m.body.staff.permissions).not.toContain('finance:read');
    const r = await http
      .post('/admin/auth/refresh')
      .set('Origin', platformEnv.ADMIN_BASE_URL)
      .set('Cookie', cookieOf(m)!.split(';')[0]!);
    expect(r.body.staff.permissions).toContain('vendors:manage');
  });
});

describe('who may read site requests and the staff audit trail [SEC-07]', () => {
  it('site requests need support:tickets, the audit trail needs audit:read', async () => {
    const as = async (role: 'support' | 'kyc_reviewer' | 'super_admin') =>
      (await signIn(await newStaff({ role }))).body.accessToken as string;
    const get = (t: string, p: string) => http.get(p).set('Authorization', `Bearer ${t}`);
    const kyc = await as('kyc_reviewer');
    const sup = await as('support');
    const su = await as('super_admin');
    expect((await get(kyc, '/admin/enquiries')).status).toBe(403);
    expect((await get(sup, '/admin/enquiries')).status).toBe(200);
    expect((await get(sup, '/admin/audit')).status).toBe(403);
    expect((await get(su, '/admin/audit')).status).toBe(200);
  });
});

describe('the two realms stay apart', () => {
  it('a business token is not a staff token, and a staff token is not a business token', async () => {
    const tenantKey = new TextEncoder().encode(testEnv().JWT_SECRET!);
    const now = Math.floor(Date.now() / 1000);
    const tenantToken = await new SignJWT({ tid: randomUUID(), sid: randomUUID() })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(randomUUID())
      .setIssuer('barakah-suite')
      .setAudience('barakah-app')
      .setIssuedAt(now)
      .setExpirationTime(now + 600)
      .sign(tenantKey);
    expect((await http.get('/admin/me').set('Authorization', `Bearer ${tenantToken}`)).status).toBe(
      401,
    );
    expect(
      (await http.get('/admin/overview').set('Authorization', `Bearer ${tenantToken}`)).status,
    ).toBe(401);

    const s = await newStaff();
    const m = await signIn(s);
    expect(
      (await http.get('/org/users').set('Authorization', `Bearer ${m.body.accessToken}`)).status,
    ).toBe(401);
    expect((await http.get('/admin/me')).status).toBe(401);
  });

  it('the role every business request runs as cannot read or write the staff tables', async () => {
    await expect(tenantApp.query('SELECT 1 FROM platform_users')).rejects.toThrow(
      /permission denied/,
    );
    await expect(tenantApp.query('SELECT 1 FROM platform_sessions')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('the staff role cannot write business data', async () => {
    await expect(pool.query(`UPDATE tenants SET name='x'`)).rejects.toThrow(/permission denied/);
  });

  it('the overview counts businesses and people across the platform', async () => {
    const s = await newStaff();
    const m = await signIn(s);
    const o = await http
      .get('/admin/overview')
      .set('Authorization', `Bearer ${m.body.accessToken}`);
    expect(o.status).toBe(200);
    expect(o.body).toEqual(
      expect.objectContaining({
        tenants: expect.any(Number),
        users: expect.any(Number),
        subscriptions: expect.any(Object),
        enquiriesWaiting: expect.any(Number),
      }),
    );
  });
});

describe('the overview figures', () => {
  const get = async (token: string) => {
    const r = await http.get('/admin/overview').set('Authorization', `Bearer ${token}`);
    expect(r.status).toBe(200);
    return r.body as Record<string, any>;
  };

  it('counts a new business, its trial, its payment and a site request exactly, and shows no contact details', async () => {
    const s = await newStaff();
    const token = (await signIn(s)).body.accessToken as string;
    const before = await get(token);

    const tid = randomUUID();
    const sub = randomUUID();
    const inv = randomUUID();
    const name = `Overview Test ${Date.now()}`;
    await asTenant(tenantApp, tid, async (c) => {
      await c.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [tid, name]);
      const pv = (await c.query(`SELECT id FROM plan_versions WHERE is_current LIMIT 1`)).rows[0]
        .id;
      await c.query(
        `INSERT INTO subscriptions (id, tenant_id, plan_version_id, status, trial_ends_at) VALUES ($1,$2,$3,'trialing', now() + interval '3 days')`,
        [sub, tid, pv],
      );
      await c.query(
        `INSERT INTO billing_invoices (id, tenant_id, number, subscription_id, plan_version_id, kind, billing_period, amount, total, status, reference, due_at, paid_at)
         VALUES ($1,$2,$3,$4,$5,'initial','monthly',2500000,2500000,'paid',$6, now(), now())`,
        [inv, tid, `T-${inv.slice(0, 8)}`, sub, pv, `ref-${inv}`],
      );
      await c.query(
        `INSERT INTO billing_payments (id, tenant_id, invoice_id, provider, provider_ref, amount, currency, paid_at) VALUES ($1,$2,$3,'test',$4,2500000,'NGN', now())`,
        [randomUUID(), tid, inv, `pay-${inv}`],
      );
    });
    const enq = await http.post('/public/enquiries').send({
      kind: 'demo',
      name: 'Ada Overview',
      email: `ada.${Date.now()}@example.ng`,
      business: 'Overview Stores',
      phone: '0803 000 1111',
    });
    expect(enq.status).toBe(202);

    const after = await get(token);
    expect(after.tenants).toBe(before.tenants + 1);
    expect(after.newThisWeek).toBe(before.newThisWeek + 1);
    expect(after.subscriptions.trialing).toBe((before.subscriptions.trialing ?? 0) + 1);
    expect(after.trialsEndingSoon).toBe(before.trialsEndingSoon + 1);
    // money is exact: this month's revenue grew by exactly the one payment
    expect(BigInt(after.revenue.thisMonth) - BigInt(before.revenue.thisMonth)).toBe(2_500_000n);
    expect(after.revenue.lastMonth).toBe(before.revenue.lastMonth);
    // six months, oldest first, ending with the current month, which gained the new business
    expect(after.signupsByMonth).toHaveLength(6);
    const last = after.signupsByMonth.at(-1);
    expect(last.count).toBe(before.signupsByMonth.at(-1).count + 1);
    expect(after.signupsByMonth.map((m: { month: string }) => m.month)).toEqual(
      [...after.signupsByMonth.map((m: { month: string }) => m.month)].sort(),
    );
    expect(after.recentTenants[0]).toMatchObject({ name, subscription: 'trialing' });
    expect(after.recentTenants[0].plan).toBeTruthy();
    expect(after.plans.length).toBeGreaterThan(0);
    expect(after.enquiriesWaiting).toBe(before.enquiriesWaiting + 1);
    expect(after.recentEnquiries[0]).toMatchObject({
      kind: 'demo',
      name: 'Ada Overview',
      business: 'Overview Stores',
      handled: false,
    });
    // no e-mail address or phone number leaves through the overview
    expect(JSON.stringify(after.recentEnquiries)).not.toMatch(/@|0803/);
  });
});

describe('when the platform realm is not configured', () => {
  it('the admin routes do not exist, and the rest of the API is unaffected', async () => {
    // the first app left its settings in process.env; a truly unconfigured API has none
    for (const k of Object.keys(platformEnv)) delete process.env[k];
    const plain = await boot({});
    const h = request(plain.getHttpServer());
    expect(
      (await h.post('/admin/auth/login').send({ email: 'a@b.co', password: 'x' })).status,
    ).toBe(404);
    expect((await h.get('/health/ready')).status).toBeLessThan(500);
    await plain.close();
  });
});
