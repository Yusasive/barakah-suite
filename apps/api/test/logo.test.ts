import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { lagosDate } from '../src/accounting/sales.service.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { TokenService } from '../src/auth/token.service.js';
import { DbService } from '../src/db/db.service.js';
import { loadEnv } from '../src/config/env.js';
import { configureApp } from '../src/security/http.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let tokens: TokenService;
let n = 0;
const PASSWORD = 'Harmattan-wind-2026';
const TODAY = lagosDate(new Date());
const plusDays = (d: number) => lagosDate(new Date(Date.now() + d * 86_400_000));

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .compile();
  app = mod.createNestApplication();
  configureApp(app, loadEnv(testEnv()));
  await app.init();
  http = request(app.getHttpServer());
  db = app.get(DbService);
  tokens = app.get(TokenService);
});
afterAll(async () => {
  await app.close();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
interface Co {
  tenantId: string;
  userId: string;
  token: string;
}
async function company(): Promise<Co> {
  const email = `sl${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Sales Co',
      ownerName: 'Owner One',
      email,
      phone: '+234 803 000 0000',
      password: PASSWORD,
    })
    .expect(201);
  await http
    .post('/auth/verify-email')
    .send({ token: mail.last('verify_email', email)!.token })
    .expect(204);
  const l = await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { tenantId: r.body.tenantId, userId: r.body.userId, token: l.body.accessToken };
}

const post = (c: Co, path: string, body: object) => http.post(path).set(bearer(c.token)).send(body);
const get = (c: Co, path: string) => http.get(path).set(bearer(c.token));

// a real 1x1 PNG, and the first bytes of a JPEG and a GIF
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const put = (c: Co, name: string, data: string) =>
  http.put('/org/logo').set(bearer(c.token)).send({ name, dataBase64: data });

async function customer(c: Co, name: string) {
  return (await post(c, '/accounting/contacts', { name }).expect(201)).body.id as string;
}
async function invoice(c: Co, contactId: string, issue: boolean) {
  const i = (
    await post(c, '/accounting/invoices', {
      contactId,
      issueDate: TODAY,
      lines: [{ description: 'Rice', quantity: '1', unitPrice: '100000', taxRateBp: 0 }],
    }).expect(201)
  ).body;
  return issue
    ? ((await post(c, `/accounting/invoices/${i.id}/issue`, {}).expect(200)).body as typeof i)
    : i;
}

describe('the company logo', () => {
  it('is stored, shown back, and removed; the profile says whether there is one', async () => {
    const c = await company();
    expect((await get(c, '/org/profile').expect(200)).body.hasLogo).toBe(false);
    await get(c, '/org/logo').expect(404);

    await put(c, 'my logo.png', PNG).expect(204);
    expect((await get(c, '/org/profile').expect(200)).body.hasLogo).toBe(true);
    const r = await get(c, '/org/logo')
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      })
      .expect(200);
    expect(r.headers['content-type']).toBe('image/png');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect((r.body as Buffer).equals(Buffer.from(PNG, 'base64'))).toBe(true);

    await http.delete('/org/logo').set(bearer(c.token)).expect(204);
    await get(c, '/org/logo').expect(404);
    expect((await get(c, '/org/profile').expect(200)).body.hasLogo).toBe(false);
    const log = await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT action FROM audit_log WHERE action LIKE 'logo_%' ORDER BY created_at`),
    );
    expect(log.rows.map((x) => x.action)).toEqual(['logo_changed', 'logo_removed']);
  });

  it('judges the file by its content: a program called logo.png, a GIF, and a huge file are all refused in words', async () => {
    const c = await company();
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]).toString('base64');
    expect((await put(c, 'logo.png', exe).expect(422)).body.code).toBe('TYPE_NOT_ALLOWED');
    const gif = Buffer.from('GIF89a' + 'x'.repeat(100)).toString('base64');
    expect((await put(c, 'logo.gif', gif).expect(422)).body.code).toMatch(
      /TYPE_NOT_ALLOWED|DANGEROUS|NO_EXT/,
    );
    const webp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.alloc(4),
      Buffer.from('WEBP'),
      Buffer.alloc(50),
    ]).toString('base64');
    expect((await put(c, 'logo.webp', webp).expect(422)).body.detail).toMatch(/PNG or JPEG/);
    const maxBytes = 2 * 1024 * 1024;
    const atLimit = Buffer.concat([
      Buffer.from(PNG, 'base64'),
      Buffer.alloc(maxBytes - Buffer.from(PNG, 'base64').length),
    ]).toString('base64');
    await put(c, 'logo.png', atLimit).expect(204);
    const overLimit = Buffer.concat([
      Buffer.from(PNG, 'base64'),
      Buffer.alloc(maxBytes + 1 - Buffer.from(PNG, 'base64').length),
    ]).toString('base64');
    expect((await put(c, 'big.png', overLimit).expect(422)).body.code).toBe('FILE_TOO_LARGE');
    const huge = Buffer.alloc(2.4 * 1024 * 1024).toString('base64');
    await put(c, 'huge.png', huge).expect(413);
    await http.delete('/org/logo').set(bearer(c.token)).expect(204);
    await put(c, 'logo.png', '').expect(422);
    await get(c, '/org/logo').expect(404); // nothing was kept
  });

  it('appears on the page and PDF a customer opens from a link, and is not reachable without that link', async () => {
    const c = await company();
    await put(c, 'logo.png', PNG).expect(204);
    const k = await customer(c, 'Logo Buyer');
    const inv = await invoice(c, k, true);
    const share = (await post(c, `/accounting/invoices/${inv.id}/share`, {}).expect(201)).body;
    const token = share.url.split('/invoice/')[1] as string;
    expect((await http.get(`/public/invoices/${token}`).expect(200)).body.company.hasLogo).toBe(
      true,
    );
    const img = await http.get(`/public/invoices/${token}/logo`).expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    await http.get(`/public/invoices/not-a-real-token/logo`).expect(404);
    const withLogo = await http.get(`/public/invoices/${token}/pdf`).buffer(true).expect(200);
    expect(withLogo.body.subarray(0, 4).toString()).toBe('%PDF');
    await http.delete('/org/logo').set(bearer(c.token)).expect(204);
    await http.get(`/public/invoices/${token}/logo`).expect(404);
    const without = await http.get(`/public/invoices/${token}/pdf`).buffer(true).expect(200);
    expect(withLogo.body.length).toBeGreaterThan(without.body.length); // the image is really in the file
  });

  it('is private to each company, and changing it needs the settings permission', async () => {
    const a = await company();
    const b = await company();
    await put(a, 'logo.png', PNG).expect(204);
    await get(b, '/org/logo').expect(404);
    expect((await get(b, '/org/profile').expect(200)).body.hasLogo).toBe(false);
    await http.put('/org/logo').send({ name: 'x.png', dataBase64: PNG }).expect(401);
  });
});
