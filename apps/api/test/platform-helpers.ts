import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { base32Decode, totp } from '../src/auth/totp.js';
import { loadEnv } from '../src/config/env.js';
import { createStaff } from '../src/platform/admin/create-staff.js';
import { configureApp } from '../src/security/http.js';
import { appPool, asTenant, platformPool, testEnv, url } from './helpers.js';

/** Shared set-up for the tests of the staff console: the app with the platform realm on, staff of any role, and businesses to look at. */
export const PASSWORD = 'Harmattan-wind-2026';
const TOTP_KEY = Buffer.alloc(32, 7);
const ADMIN_ORIGIN = 'http://localhost:3003';

export interface Staff {
  email: string;
  password: string;
  secret: string;
  id: string;
  name: string;
}

export async function bootPlatform() {
  const env = testEnv({
    DATABASE_PLATFORM_URL: url('barakah_platform', 'platform_dev'),
    PLATFORM_JWT_SECRET: 'platform-secret-platform-secret-9876543',
    ADMIN_BASE_URL: ADMIN_ORIGIN,
  });
  Object.assign(process.env, env);
  const mail = new MemoryEmailSender();
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .compile();
  const app: INestApplication = mod.createNestApplication();
  configureApp(app as never, loadEnv(env));
  await app.init();
  const http = request(app.getHttpServer());
  const pool = platformPool();
  const tenantApp = appPool();
  let n = 0;
  const stamp = `${Date.now()}`;

  async function newStaff(role = 'super_admin', name = 'Test Staff'): Promise<Staff> {
    const email = `staff${stamp}${++n}@barakah.test`;
    const r = await createStaff(pool, TOTP_KEY, { email, name, role: role as never });
    const id = (
      await pool.query(`SELECT id FROM platform_users WHERE lower(email)=lower($1)`, [email])
    ).rows[0].id as string;
    return { email, password: r.password!, secret: r.secret!, id, name };
  }
  async function signIn(s: Staff): Promise<string> {
    const l = await http.post('/admin/auth/login').send({ email: s.email, password: s.password });
    const m = await http
      .post('/admin/auth/mfa')
      .set('Origin', ADMIN_ORIGIN)
      .send({
        mfaToken: l.body.mfaToken,
        code: totp(base32Decode(s.secret), Math.floor(Date.now() / 1000)),
      });
    if (m.status !== 200) throw new Error(`staff sign-in failed (${m.status})`);
    return m.body.accessToken as string;
  }
  /** A staff member of a role, signed in. */
  async function staff(role = 'super_admin', name = 'Test Staff') {
    const s = await newStaff(role, name);
    return { s, token: await signIn(s) };
  }

  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const get = (t: string, p: string) => http.get(p).set(bearer(t));
  const post = (t: string, p: string, body: object = {}) => http.post(p).set(bearer(t)).send(body);
  const put = (t: string, p: string, body: object = {}) => http.put(p).set(bearer(t)).send(body);
  const del = (t: string, p: string) => http.delete(p).set(bearer(t));

  /** A business made through the real sign-up. Its owner can be confirmed (like clicking the e-mailed link). */
  async function business(name: string, opts: { confirm?: boolean } = {}) {
    const email = `owner.${stamp}${++n}@dir.test`;
    const r = await http
      .post('/auth/register')
      .send({
        businessName: name,
        ownerName: 'Owner One',
        email,
        phone: '+234 803 000 0000',
        password: PASSWORD,
      })
      .expect(201);
    if (opts.confirm)
      await http
        .post('/auth/verify-email')
        .send({ token: mail.last('verify_email', email)!.token })
        .expect(204);
    return { id: r.body.tenantId as string, userId: r.body.userId as string, email, name };
  }
  /** Changes a business's own rows the way the business's own session could. For setting up states a test needs. */
  const asBusiness = <T>(tenantId: string, fn: Parameters<typeof asTenant<T>>[2]) =>
    asTenant(tenantApp, tenantId, fn);

  async function close() {
    await app.close();
    await pool.end();
    await tenantApp.end();
  }
  return {
    app,
    http,
    pool,
    tenantApp,
    mail,
    stamp,
    staff,
    newStaff,
    signIn,
    get,
    post,
    put,
    del,
    business,
    asBusiness,
    close,
  };
}
export type Platform = Awaited<ReturnType<typeof bootPlatform>>;
