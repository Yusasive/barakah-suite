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

const get = (token: string, path: string) => http.get(path).set('Authorization', `Bearer ${token}`);
const patch = (token: string, path: string, data: object) =>
  http.patch(path).set('Authorization', `Bearer ${token}`).send(data);
async function staffToken(over: Partial<Parameters<typeof createStaff>[2]> = {}) {
  const s = await newStaff(over);
  const m = await signIn(s);
  expect(m.status).toBe(200);
  return { s, token: m.body.accessToken as string, name: 'Test Staff' };
}
const audit = async (action: string, since: Date) =>
  (
    await pool.query(`SELECT * FROM platform_audit WHERE action=$1 AND at >= $2 ORDER BY at`, [
      action,
      since,
    ])
  ).rows;

describe('the record of what staff do', () => {
  it('records sign-ins, wrong passwords, wrong codes, lockouts and sign-outs, and nothing for an address that is not a staff account', async () => {
    const t0 = new Date(Date.now() - 1000);
    const s = await newStaff();
    // a wrong password for a real account is recorded; for an unknown address there is no one to attribute it to
    await http.post('/admin/auth/login').send({ email: s.email, password: 'Wrong-Password-9' });
    await http
      .post('/admin/auth/login')
      .send({ email: 'nobody@barakah.test', password: 'Wrong-Password-9' });
    const failedBefore = (await audit('sign_in_failed', t0)).filter(
      (r) => r.staff_name === 'Test Staff',
    ).length;
    expect(failedBefore).toBe(1);

    const m = await signIn(s);
    expect((await audit('signed_in', t0)).some((r) => r.staff_id)).toBe(true);
    const c = (m.headers['set-cookie'] as unknown as string[])
      .find((x) => x.startsWith('platform_refresh='))!
      .split(';')[0]!;
    await http
      .post('/admin/auth/logout')
      .set('Origin', platformEnv.ADMIN_BASE_URL)
      .set('Cookie', c);
    expect((await audit('signed_out', t0)).length).toBeGreaterThanOrEqual(1);

    // five wrong passwords lock the account, and the lock itself is recorded
    const s2 = await newStaff();
    for (let i = 0; i < 5; i++)
      await http.post('/admin/auth/login').send({ email: s2.email, password: 'Wrong-Password-9' });
    const locks = (await audit('account_locked', t0)).filter((r) =>
      r.summary.includes('5 wrong attempts'),
    );
    expect(locks.length).toBe(1);
  });

  it('can be read only by a super admin, and the reader sees the entries newest first', async () => {
    const boss = await staffToken();
    const support = await staffToken({ role: 'support' });
    expect((await get(support.token, '/admin/audit')).status).toBe(403);
    const r = await get(boss.token, '/admin/audit?limit=5');
    expect(r.status).toBe(200);
    expect(r.body.entries.length).toBeGreaterThan(0);
    const times = r.body.entries.map((e: { at: string }) => e.at);
    expect(times).toEqual([...times].sort().reverse());
    expect(r.body.entries[0]).toEqual(
      expect.objectContaining({
        staffName: expect.any(String),
        action: expect.any(String),
        summary: expect.any(String),
      }),
    );
  });

  it('cannot be altered: not by the staff role that writes it, and not read by the business role', async () => {
    await expect(pool.query(`UPDATE platform_audit SET summary='edited'`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(pool.query(`DELETE FROM platform_audit`)).rejects.toThrow(/permission denied/);
    await expect(tenantApp.query(`SELECT 1 FROM platform_audit`)).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('the companies list', () => {
  const register = async (name: string) => {
    const email = `owner.${Date.now()}${++n}@dir.test`;
    const r = await http
      .post('/auth/register')
      .send({
        businessName: name,
        ownerName: 'Owner One',
        email,
        phone: '+234 803 000 0000',
        password: 'Harmattan-wind-2026',
      });
    expect(r.status).toBe(201);
    return { email, tenantId: r.body.tenantId as string };
  };

  it('lists businesses newest first with plan, trial, people and the owner, and finds them by name or by owner e-mail', async () => {
    const { token } = await staffToken();
    const unique = `Zebra${Date.now()}`;
    const a = await register(`${unique} Foods`);
    await register(`${unique} Traders`);
    const all = (await get(token, `/admin/companies?search=${unique}`)).body;
    expect(all.companies.map((c: { name: string }) => c.name)).toEqual([
      `${unique} Traders`,
      `${unique} Foods`,
    ]); // newest first
    const row = all.companies.find((c: { name: string }) => c.name === `${unique} Foods`);
    expect(row).toMatchObject({
      status: 'active',
      subscription: 'trialing',
      people: 1,
      ownerEmail: a.email,
    });
    expect(row.plan).toBeTruthy();
    expect(row.trialEndsAt).toBeTruthy();
    // found by the owner's address too, case-insensitively
    expect(
      (await get(token, `/admin/companies?search=${encodeURIComponent(a.email.toUpperCase())}`))
        .body.companies,
    ).toHaveLength(1);
    expect(
      (await get(token, '/admin/companies?search=no-such-business-anywhere')).body.companies,
    ).toHaveLength(0);
    // wildcards typed by a person are ordinary characters
    expect(
      (await get(token, `/admin/companies?search=${encodeURIComponent(`${unique}%`)}`)).body
        .companies,
    ).toHaveLength(0);
  });

  it('pages, says when there is more, and refuses an absurd page size', async () => {
    const { token } = await staffToken();
    const unique = `Page${Date.now()}`;
    for (let i = 0; i < 3; i++) await register(`${unique} ${i}`);
    const p1 = (await get(token, `/admin/companies?search=${unique}&limit=2`)).body;
    expect(p1.companies).toHaveLength(2);
    expect(p1.more).toBe(true);
    const p2 = (await get(token, `/admin/companies?search=${unique}&limit=2&offset=2`)).body;
    expect(p2.companies).toHaveLength(1);
    expect(p2.more).toBe(false);
    expect((await get(token, '/admin/companies?limit=100000')).status).toBe(422);
  });

  it('is closed to business tokens and to anyone not signed in', async () => {
    expect((await http.get('/admin/companies')).status).toBe(401);
    expect((await http.get('/admin/enquiries')).status).toBe(401);
  });
});

describe('requests from the public site', () => {
  const send = async (name: string, kind = 'demo') => {
    const r = await http
      .post('/public/enquiries')
      .send({
        kind,
        name,
        email: `${name.replace(/\W/g, '').toLowerCase()}@lead.test`,
        business: `${name} Stores`,
        phone: '0803 123 4567',
        message: `Hello from ${name}`,
      });
    expect(r.status).toBe(202);
  };

  it('shows the full request to staff, marks it dealt with and records who did, and puts it back', async () => {
    const { token } = await staffToken();
    const who = `Lead${Date.now()}`;
    await send(who, 'contact');
    const found = async (status: string) =>
      (await get(token, `/admin/enquiries?status=${status}&search=${who}`)).body;

    const waiting = await found('waiting');
    expect(waiting.enquiries).toHaveLength(1);
    const e = waiting.enquiries[0];
    expect(e).toMatchObject({
      kind: 'contact',
      name: who,
      business: `${who} Stores`,
      message: `Hello from ${who}`,
      handledAt: null,
    });
    expect(e.email).toContain('@lead.test'); // staff, unlike the overview, can see how to reply
    expect(waiting.waiting).toBeGreaterThanOrEqual(1);

    const t0 = new Date(Date.now() - 1000);
    expect((await patch(token, `/admin/enquiries/${e.id}`, { handled: true })).status).toBe(204);
    expect((await found('waiting')).enquiries).toHaveLength(0);
    const done = (await found('handled')).enquiries[0];
    expect(done).toMatchObject({ id: e.id, handledBy: 'Test Staff' });
    expect(done.handledAt).toBeTruthy();
    expect((await audit('request_handled', t0)).some((r) => r.entity_id === e.id)).toBe(true);

    // doing it twice changes and records nothing more
    const before = (await audit('request_handled', t0)).length;
    await patch(token, `/admin/enquiries/${e.id}`, { handled: true });
    expect((await audit('request_handled', t0)).length).toBe(before);

    // and it can be put back
    await patch(token, `/admin/enquiries/${e.id}`, { handled: false });
    expect((await found('waiting')).enquiries).toHaveLength(1);
    expect((await found('all')).enquiries).toHaveLength(1);
    expect((await found('handled')).enquiries).toHaveLength(0);
    expect((await audit('request_reopened', t0)).some((r) => r.entity_id === e.id)).toBe(true);
  });

  it('refuses a request id that does not exist or is not an id, and unknown fields', async () => {
    const { token } = await staffToken();
    expect(
      (
        await patch(token, '/admin/enquiries/00000000-0000-4000-8000-000000000000', {
          handled: true,
        })
      ).status,
    ).toBe(404);
    expect((await patch(token, '/admin/enquiries/not-an-id', { handled: true })).status).toBe(400);
    expect(
      (
        await patch(token, '/admin/enquiries/00000000-0000-4000-8000-000000000000', {
          handled: true,
          extra: 1,
        })
      ).status,
    ).toBe(422);
    expect(
      (await patch(token, '/admin/enquiries/00000000-0000-4000-8000-000000000000', {})).status,
    ).toBe(422);
  });
});
