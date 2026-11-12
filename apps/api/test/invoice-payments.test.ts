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
import { PaymentGateway } from '../src/billing/payment-gateway.js';
import { FakeGateway } from '../src/billing/fake.gateway.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
const gateway = new FakeGateway();
// The fake numbers its transactions from 1001 in every test file, and the files share one database, whose replay guard remembers provider ids.
// A real provider's ids are unique, so give this file its own range.
(gateway as unknown as { n: number }).n = 7_000_000 + Math.floor(Math.random() * 1_000_000);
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
    .overrideProvider(PaymentGateway)
    .useValue(gateway)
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

async function customer(c: Co, name: string) {
  return (await post(c, '/accounting/contacts', { name, email: 'pay@buyer.ng' }).expect(201)).body
    .id as string;
}
async function issued(c: Co, contactId: string, unitPrice = '1000000') {
  const i = (
    await post(c, '/accounting/invoices', {
      contactId,
      issueDate: TODAY,
      lines: [{ description: 'Rice', quantity: '1', unitPrice, taxRateBp: 0 }],
    }).expect(201)
  ).body;
  return (await post(c, `/accounting/invoices/${i.id}/issue`, {}).expect(200)).body as {
    id: string;
    number: string;
  };
}
async function tokenFor(c: Co, invoiceId: string) {
  const s = (await post(c, `/accounting/invoices/${invoiceId}/share`, {}).expect(201)).body;
  return s.url.split('/invoice/')[1] as string;
}
const connect = (c: Co, over: object = {}) =>
  http
    .put('/accounting/online-payments')
    .set(bearer(c.token))
    .send({ bankCode: '058', accountNumber: '0123456789', ...over });
const view = async (t: string) => (await http.get(`/public/invoices/${t}`).expect(200)).body;
const deliver = (reference: string) => {
  const w = gateway.webhookFor(reference);
  return http
    .post('/webhooks/paystack')
    .set('content-type', 'application/json')
    .set('x-paystack-signature', w.signature)
    .send(w.body.toString());
};
const attempts = (c: Co) =>
  db.forTenant(
    c.tenantId,
    async (tx) =>
      (
        await tx.query(
          `SELECT reference, status, receipt_id, provider_ref FROM invoice_payment_attempts ORDER BY created_at`,
        )
      ).rows,
  );
const receipts = (c: Co) =>
  db.forTenant(
    c.tenantId,
    async (tx) => (await tx.query(`SELECT method, amount, reference FROM receipts`)).rows,
  );

describe('setting up where online payments are settled', () => {
  it('lists banks, checks the account name with the bank, connects it, and records who changed it and when', async () => {
    const c = await company();
    expect((await get(c, '/accounting/online-payments').expect(200)).body).toMatchObject({
      connected: false,
      enabled: false,
    });
    const banks = (await get(c, '/accounting/online-payments/banks').expect(200)).body.banks;
    expect(banks.map((b: { code: string }) => b.code)).toContain('058');

    const look = await post(c, '/accounting/online-payments/lookup', {
      bankCode: '058',
      accountNumber: '0123456789',
    }).expect(200);
    expect(look.body.accountName).toBe('TEST ACCOUNT HOLDER');
    const bad = await post(c, '/accounting/online-payments/lookup', {
      bankCode: '058',
      accountNumber: '0123450000',
    }).expect(422);
    expect(bad.body.code).toBe('ACCOUNT_NOT_FOUND');
    await post(c, '/accounting/online-payments/lookup', {
      bankCode: '058',
      accountNumber: '123',
    }).expect(422); // not 10 digits
    expect((await connect(c, { bankCode: '999' }).expect(422)).body.code).toBe('UNKNOWN_BANK');

    const ok = (await connect(c).expect(200)).body;
    expect(ok).toMatchObject({
      connected: true,
      enabled: true,
      bankName: 'GTBank',
      accountLast4: '6789',
      accountName: 'TEST ACCOUNT HOLDER',
    });
    expect(JSON.stringify(ok)).not.toContain('0123456789'); // the full number is never kept or shown
    const row = await db.forTenant(c.tenantId, (tx) => tx.query(`SELECT * FROM payment_accounts`));
    expect(JSON.stringify(row.rows)).not.toContain('0123456789');
    const log = await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT action, category FROM audit_log WHERE action LIKE 'payment_account%'`),
    );
    expect(log.rows).toEqual([{ action: 'payment_account_connected', category: 'financial' }]);

    expect(
      (
        await http
          .patch('/accounting/online-payments')
          .set(bearer(c.token))
          .send({ enabled: false })
          .expect(200)
      ).body.enabled,
    ).toBe(false);
    await http.get('/accounting/online-payments').expect(401);
  });
});

describe('a customer paying an invoice online', () => {
  it('cannot pay until the business has set up where the money goes', async () => {
    const c = await company();
    const t = await tokenFor(c, (await issued(c, await customer(c, 'Early Buyer'))).id);
    expect((await view(t)).payOnline).toBe(false);
    expect(
      (await http.post(`/public/invoices/${t}/pay`).send({ email: 'a@b.ng' }).expect(409)).body
        .code,
    ).toBe('ONLINE_PAYMENT_OFF');
  });

  it('pays the full balance into the business account, becomes one receipt on the invoice, and is safe to repeat', async () => {
    const c = await company();
    await connect(c).expect(200);
    const inv = await issued(c, await customer(c, 'Buyer One'));
    const t = await tokenFor(c, inv.id);
    expect(await view(t)).toMatchObject({ payOnline: true, balanceDue: '1000000' });

    const started = (
      await http.post(`/public/invoices/${t}/pay`).send({ email: 'Pay@Buyer.NG' }).expect(200)
    ).body;
    expect(started.authorizationUrl).toContain('fake-pay');
    const txn = gateway.transactions.get(started.reference)!;
    expect(txn.amountKobo).toBe(1_000_000n);
    expect(txn.input.subaccount).toMatch(/^ACCT_fake/); // settled to the business, not the platform
    expect(txn.input.email).toBe('pay@buyer.ng');
    expect((await view(t)).balanceDue).toBe('1000000'); // starting to pay changes nothing yet

    // the customer returns before the provider's message: nothing is believed until the provider says so
    expect(
      (
        await http
          .post(`/public/invoices/${t}/confirm`)
          .send({ reference: started.reference })
          .expect(200)
      ).body.outcome,
    ).toBe('pending');

    gateway.succeed(started.reference);
    expect((await deliver(started.reference).expect(200)).body.status).toBe('applied');
    expect(await view(t)).toMatchObject({ balanceDue: '0', status: 'paid', payOnline: false });
    expect(await receipts(c)).toEqual([
      { method: 'card', amount: '1000000', reference: txn.providerId },
    ]);
    expect((await attempts(c))[0]).toMatchObject({ status: 'paid', provider_ref: txn.providerId });

    // the provider repeating itself, the customer refreshing, and a second confirm all change nothing
    expect((await deliver(started.reference).expect(200)).body.status).toBe('duplicate');
    expect(
      (
        await http
          .post(`/public/invoices/${t}/confirm`)
          .send({ reference: started.reference })
          .expect(200)
      ).body.outcome,
    ).toBe('already_paid');
    expect(await receipts(c)).toHaveLength(1);
    expect(
      (await http.post(`/public/invoices/${t}/pay`).send({ email: 'a@b.ng' }).expect(409)).body
        .code,
    ).toBe('NOTHING_TO_PAY');
  });

  it('settles from the customer returning alone, when the provider message is late, and two at once make one receipt', async () => {
    const c = await company();
    await connect(c).expect(200);
    const t = await tokenFor(c, (await issued(c, await customer(c, 'Buyer Two'))).id);
    const { reference } = (
      await http.post(`/public/invoices/${t}/pay`).send({ email: 'a@b.ng' }).expect(200)
    ).body;
    gateway.succeed(reference);
    const both = await Promise.all(
      [1, 2].map(() => http.post(`/public/invoices/${t}/confirm`).send({ reference })),
    );
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(await receipts(c)).toHaveLength(1);
    expect((await view(t)).balanceDue).toBe('0');
  });

  it('asks only for what is still owed after a part payment, and refuses a payment that is not the amount asked for', async () => {
    const c = await company();
    await connect(c).expect(200);
    const k = await customer(c, 'Buyer Three');
    const inv = await issued(c, k);
    await post(c, '/accounting/receipts', {
      contactId: k,
      receivedDate: TODAY,
      method: 'cash',
      amount: '400000',
      allocations: [{ invoiceId: inv.id, amount: '400000' }],
    }).expect(201);
    const t = await tokenFor(c, inv.id);
    const { reference } = (
      await http.post(`/public/invoices/${t}/pay`).send({ email: 'a@b.ng' }).expect(200)
    ).body;
    expect(gateway.transactions.get(reference)!.amountKobo).toBe(600_000n);

    gateway.succeed(reference, { amountKobo: 100n }); // a different amount than asked
    expect((await deliver(reference).expect(200)).body.status).toBe('rejected');
    expect((await view(t)).balanceDue).toBe('600000'); // nothing applied
    expect((await attempts(c))[0].status).toBe('rejected');
    const sec = await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT 1 FROM audit_log WHERE action='online_payment_mismatch'`),
    );
    expect(sec.rowCount).toBe(1);
  });

  it('a failed or abandoned payment applies nothing, and a payment service outage is explained', async () => {
    const c = await company();
    await connect(c).expect(200);
    const t = await tokenFor(c, (await issued(c, await customer(c, 'Buyer Four'))).id);
    const { reference } = (
      await http.post(`/public/invoices/${t}/pay`).send({ email: 'a@b.ng' }).expect(200)
    ).body;
    gateway.fail(reference, 'abandoned');
    expect(
      (await http.post(`/public/invoices/${t}/confirm`).send({ reference }).expect(200)).body
        .outcome,
    ).toBe('not_paid');
    expect((await attempts(c))[0].status).toBe('failed');
    expect((await view(t)).balanceDue).toBe('1000000');

    gateway.failInitialize = true;
    const down = await http.post(`/public/invoices/${t}/pay`).send({ email: 'a@b.ng' }).expect(503);
    gateway.failInitialize = false;
    expect(down.body.code).toBe('TEMPORARILY_UNAVAILABLE');
    expect((await attempts(c)).map((a) => a.status)).toEqual(['failed', 'failed']);
  });

  it('a link can only confirm its own invoice, a bad link or email is refused, and turning it off stops new payments', async () => {
    const c = await company();
    await connect(c).expect(200);
    const k = await customer(c, 'Buyer Five');
    const t1 = await tokenFor(c, (await issued(c, k)).id);
    const t2 = await tokenFor(c, (await issued(c, k)).id);
    const { reference } = (
      await http.post(`/public/invoices/${t1}/pay`).send({ email: 'a@b.ng' }).expect(200)
    ).body;
    gateway.succeed(reference);
    // the second invoice's link cannot be used to settle the first invoice's payment
    expect(
      (await http.post(`/public/invoices/${t2}/confirm`).send({ reference }).expect(200)).body
        .outcome,
    ).toBe('ignored');
    expect(await receipts(c)).toHaveLength(0);

    await http.post(`/public/invoices/${t1}/pay`).send({ email: 'not-an-email' }).expect(422);
    await http.post(`/public/invoices/not-a-real-token/pay`).send({ email: 'a@b.ng' }).expect(404);
    await http
      .patch('/accounting/online-payments')
      .set(bearer(c.token))
      .send({ enabled: false })
      .expect(200);
    expect((await view(t2)).payOnline).toBe(false);
    expect(
      (await http.post(`/public/invoices/${t2}/pay`).send({ email: 'a@b.ng' }).expect(409)).body
        .code,
    ).toBe('ONLINE_PAYMENT_OFF');
  });

  it('is private to each company', async () => {
    const a = await company();
    const b = await company();
    await connect(a).expect(200);
    expect((await get(b, '/accounting/online-payments').expect(200)).body.connected).toBe(false);
    const t = await tokenFor(b, (await issued(b, await customer(b, 'Other Co Buyer'))).id);
    expect((await view(t)).payOnline).toBe(false);
  });
});
