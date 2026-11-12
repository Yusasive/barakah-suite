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
  if (issue)
    return (await post(c, `/accounting/invoices/${i.id}/issue`, {}).expect(200)).body as typeof i;
  return i as { id: string; number: string | null };
}

describe('searching the main lists', () => {
  it("finds invoices by number or by customer, ignoring case, and only the company's own", async () => {
    const a = await company();
    const b = await company();
    const ikeja = await customer(a, 'Ikeja Foods');
    const yaba = await customer(a, 'Yaba Traders');
    const first = await invoice(a, ikeja, true);
    await invoice(a, yaba, true);
    await invoice(a, yaba, false); // a draft has no number yet: it is found by its customer
    await invoice(b, await customer(b, 'Ikeja Foods'), true); // another company with the same customer name

    const by = async (q: string) =>
      (await get(a, `/accounting/invoices?search=${encodeURIComponent(q)}`).expect(200)).body
        .invoices as Array<{
        id: string;
        contact: { name: string };
      }>;
    expect((await by('ikeja')).map((x) => x.contact.name)).toEqual(['Ikeja Foods']); // not the other company's
    expect((await by('YABA')).length).toBe(2); // the issued one and the draft
    expect((await by(first.number!)).map((x) => x.id)).toEqual([first.id]);
    expect((await by('INV-0000')).length).toBeGreaterThanOrEqual(1); // part of a number
    expect(await by('no such name')).toHaveLength(0);
    expect((await by('   ')).length).toBe(3); // blank means no search
  });

  it('treats percent, underscore and backslash as ordinary characters, not wildcards', async () => {
    const c = await company();
    await invoice(c, await customer(c, 'Plain Name'), true);
    await invoice(c, await customer(c, '100% Pure_Rice'), true);
    const by = async (q: string) =>
      (await get(c, `/accounting/invoices?search=${encodeURIComponent(q)}`).expect(200)).body
        .invoices.length as number;
    expect(await by('%')).toBe(1); // only the name that really contains a percent sign
    expect(await by('_')).toBe(1); // only the one with a real underscore
    expect(await by('Pure_R')).toBe(1);
    expect(await by('Pure%R')).toBe(0); // % does not stand for "any characters"
    expect(await by('\\')).toBe(0);
    expect(await by("'; DROP TABLE sales_invoices; --")).toBe(0);
    expect(await by('Plain')).toBe(1); // and the table is still there
  });

  it('finds receipts, bills and payments by number or by who they were with', async () => {
    const c = await company();
    const cust = await customer(c, 'Receipt Buyer');
    const inv = await invoice(c, cust, true);
    await post(c, '/accounting/receipts', {
      contactId: cust,
      receivedDate: TODAY,
      method: 'cash',
      amount: '50000',
      allocations: [{ invoiceId: inv.id, amount: '50000' }],
    }).expect(201);
    const sup = (
      await post(c, '/accounting/contacts', {
        name: 'Dangote Supplies',
        isCustomer: false,
        isSupplier: true,
      }).expect(201)
    ).body.id as string;
    const acct = (await get(c, '/accounting/accounts?type=expense&active=true').expect(200)).body
      .accounts[0].id;
    const bill = (
      await post(c, '/accounting/bills', {
        contactId: sup,
        billDate: TODAY,
        supplierRef: 'DS-0042',
        lines: [
          {
            description: 'Cement',
            accountId: acct,
            quantity: '1',
            unitPrice: '100000',
            taxRateBp: 0,
          },
        ],
      }).expect(201)
    ).body;
    await post(c, `/accounting/bills/${bill.id}/post`, {}).expect(200);

    const n = async (path: string, key: string, q: string) =>
      (await get(c, `${path}?search=${encodeURIComponent(q)}`).expect(200)).body[key]
        .length as number;
    expect(await n('/accounting/receipts', 'receipts', 'receipt buy')).toBe(1);
    expect(await n('/accounting/receipts', 'receipts', 'nobody')).toBe(0);
    expect(await n('/accounting/bills', 'bills', 'ds-0042')).toBe(1); // the supplier's own reference
    expect(await n('/accounting/bills', 'bills', 'dangote')).toBe(1);
    expect(await n('/accounting/bills', 'bills', 'zzz')).toBe(0);
    expect(await n('/accounting/supplier-payments', 'payments', 'dangote')).toBe(0); // none made yet
  });
});
