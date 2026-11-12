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

const csvOf = (...lines: string[]) => lines.join('\n');
const run = (c: Co, csv: string, commit: boolean, kind = 'customer') =>
  post(c, '/accounting/contacts/import', { csv, kind, commit });
const names = async (c: Co, kind = 'customer') =>
  (
    (await get(c, `/accounting/contacts?kind=${kind}&limit=200`).expect(200)).body
      .contacts as Array<{ name: string }>
  ).map((x) => x.name);

describe('importing customers from a spreadsheet', () => {
  it('shows what would happen without saving, then saves only the good rows', async () => {
    const c = await company();
    const csv = csvOf(
      'Customer Name,Mobile Number,E-mail,Address,Extra',
      'Ade Stores,0803 111 2222,ade@stores.ng,"12, Market Rd, Ibadan",x',
      'Bola Traders,0805 333 4444,,,y',
      'X,0801 000 0000,,,',
      'Chi Foods,0802 555 6666,not-an-email,,',
      'Ade Stores,0809 999 9999,other@stores.ng,,',
    );
    const preview = (await run(c, csv, false).expect(200)).body;
    expect(preview).toMatchObject({
      committed: false,
      willAdd: 2,
      skipped: 3,
      ignoredColumns: ['Extra'],
    });
    expect(preview.rows.map((r: { status: string }) => r.status)).toEqual([
      'ok',
      'ok',
      'invalid',
      'invalid',
      'duplicate',
    ]);
    expect(preview.rows[2].line).toBe(4); // the line number in the spreadsheet, header being line 1
    expect(await names(c)).not.toContain('Ade Stores'); // a preview saves nothing

    const done = (await run(c, csv, true).expect(200)).body;
    expect(done).toMatchObject({ committed: true, willAdd: 2 });
    const list = await names(c);
    expect(list).toEqual(expect.arrayContaining(['Ade Stores', 'Bola Traders']));
    expect(list).not.toContain('Chi Foods');
    const ade = (await get(c, '/accounting/contacts?search=Ade').expect(200)).body.contacts[0];
    expect(ade).toMatchObject({
      email: 'ade@stores.ng',
      address: '12, Market Rd, Ibadan',
      isCustomer: true,
      isSupplier: false,
    });
  });

  it('does not double up people already in the book, so importing the same file twice adds nothing', async () => {
    const c = await company();
    await post(c, '/accounting/contacts', { name: 'Existing Ltd', phone: '0803 123 4567' }).expect(
      201,
    );
    const csv = csvOf(
      'Name,Phone',
      'Someone New,0807 000 1111',
      'Different Name,+234 803 123 4567',
    );
    const first = (await run(c, csv, true).expect(200)).body;
    expect(first.willAdd).toBe(1); // the second row has the phone number of Existing Ltd
    expect(first.rows[1]).toMatchObject({
      status: 'duplicate',
      reason: 'Existing Ltd is already in your customers',
    });
    const again = (await run(c, csv, true).expect(200)).body;
    expect(again.willAdd).toBe(0);
  });

  it('imports suppliers as suppliers, and refuses files it cannot read, in words', async () => {
    const c = await company();
    await run(c, csvOf('Name', 'Mama Put Supplies'), true, 'supplier').expect(200);
    expect(await names(c, 'supplier')).toContain('Mama Put Supplies');
    expect(await names(c, 'customer')).not.toContain('Mama Put Supplies');

    const noName = await run(c, csvOf('Phone', '0803'), false).expect(422);
    expect(noName.body.code).toBe('BAD_CSV');
    expect(noName.body.detail).toMatch(/Name/);
    await run(c, 'Name', false).expect(422); // a header and nobody under it
    await run(c, csvOf('Name', ...Array.from({ length: 501 }, (_, i) => `P${i}`)), false).expect(
      422,
    );
    await post(c, '/accounting/contacts/import', { csv: 'Name\nA', kind: 'customer' }).expect(422); // commit must be said outright
  });

  it('needs permission to create contacts, and one company cannot see into another', async () => {
    const a = await company();
    const b = await company();
    await run(a, csvOf('Name', 'Only For A'), true).expect(200);
    expect(await names(b)).not.toContain('Only For A');
    await http
      .post('/accounting/contacts/import')
      .send({ csv: 'Name\nA', kind: 'customer', commit: false })
      .expect(401);
  });
});
