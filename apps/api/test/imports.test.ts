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
const PDF = Buffer.from('%PDF-1.4\n% a tiny CV\n%%EOF\n').toString('base64');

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

interface Co {
  tenantId: string;
  userId: string;
  token: string;
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const get = (c: Co, p: string) => http.get(p).set(bearer(c.token));
const post = (c: Co, p: string, b: object) => http.post(p).set(bearer(c.token)).send(b);
const patch = (c: Co, p: string, b: object) => http.patch(p).set(bearer(c.token)).send(b);
const put = (c: Co, p: string, b: object) => http.put(p).set(bearer(c.token)).send(b);

async function company(): Promise<Co> {
  const email = `talent${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Talent Co',
      ownerName: 'Amina Owner',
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

async function member(tenantId: string, roleKey: string, name = `Staff ${roleKey}`): Promise<Co> {
  const userId = randomUUID();
  await db.run({ tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x',$3,now())`,
      [userId, `${userId}@example.ng`, name],
    );
    const role = await tx.query(`SELECT id FROM roles WHERE key=$1`, [roleKey]);
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
      [randomUUID(), tenantId, userId, role.rows[0].id],
    );
  });
  return {
    tenantId,
    userId,
    token: (await tokens.signAccess({ userId, tenantId, sessionId: randomUUID() })).token,
  };
}

const csv = (rows: string[][]) => rows.map((r) => r.join(',')).join('\n');

describe('accounting imports', () => {
  it('imports the price list, skipping what is already there', async () => {
    const c = await company();
    const file = csv([
      ['Name', 'SKU', 'Sales Price', 'Cost Price', 'VAT Rate'],
      ['Rice 50kg', 'RICE-50', '"90,000"', '72000', '0'],
      ['Rice 50kg', 'RICE-50', '90000', '', ''],
      ['X', '', 'abc', '', ''],
    ]);
    const pre = (
      await post(c, '/accounting/imports/items', { csv: file, commit: false }).expect(200)
    ).body;
    expect(pre.summary).toMatchObject({ ok: 1, duplicate: 1, invalid: 1 });
    expect(pre.rows.find((r: { line: number }) => r.line === 4).reason).toMatch(
      /2 to 200|not an amount/,
    );
    const done = (
      await post(c, '/accounting/imports/items', { csv: file, commit: true }).expect(200)
    ).body;
    expect(done.summary.created).toBe(1);
    const again = (
      await post(c, '/accounting/imports/items', { csv: file, commit: false }).expect(200)
    ).body;
    expect(again.summary.ok).toBe(0);
  });

  it('imports invoices grouped by ref, as drafts or issued, and never twice', async () => {
    const c = await company();
    await post(c, '/accounting/contacts', { name: 'Ade Stores', isCustomer: true }).expect(201);
    const file = csv([
      [
        'Invoice Ref',
        'Customer',
        'Invoice Date',
        'Due Date',
        'Description',
        'Quantity',
        'Unit Price',
        'VAT %',
      ],
      ['OLD-1', 'Ade Stores', '2026-10-01', '2026-10-31', 'Rice', '2', '1000', '0'],
      ['OLD-1', 'Ade Stores', '2026-10-01', '2026-10-31', 'Delivery', '', '500', '7.5'],
      ['OLD-2', 'Nobody Ltd', '2026-10-02', '', 'Consulting', '1', '100', ''],
    ]);
    const pre = (
      await post(c, '/accounting/imports/invoices', { csv: file, commit: false }).expect(200)
    ).body;
    expect(
      pre.documents.map((d: { ref: string; status: string; lines: number }) => [
        d.ref,
        d.status,
        d.lines,
      ]),
    ).toEqual([
      ['OLD-1', 'ok', 2],
      ['OLD-2', 'invalid', 1],
    ]);
    expect(pre.rows.find((r: { line: number }) => r.line === 4).reason).toMatch(
      /No active customer/,
    );
    const done = (
      await post(c, '/accounting/imports/invoices', {
        csv: file,
        commit: true,
        finalise: true,
      }).expect(200)
    ).body;
    expect(done.results).toHaveLength(1);
    expect(done.results[0].number).toMatch(/^INV-/);
    const inv = (await get(c, `/accounting/invoices/${done.results[0].id}`).expect(200)).body;
    // 2 x 1000 + 500 + 7.5% VAT on 500 = 2537.50
    expect(inv.totals.total).toBe('253750');
    expect(inv.status).not.toBe('draft');
    const again = (
      await post(c, '/accounting/imports/invoices', { csv: file, commit: false }).expect(200)
    ).body;
    expect(again.documents[0].status).toBe('duplicate');
    // someone without approval rights may import drafts, not issue them
    const sales = await member(c.tenantId, 'sales');
    await post(sales, '/accounting/imports/invoices', {
      csv: file,
      commit: false,
      finalise: true,
    }).expect(403);
  });

  it('imports receipts after a preview, applies a named invoice, and never twice', async () => {
    const c = await company();
    await post(c, '/accounting/contacts', { name: 'Ade Stores', isCustomer: true }).expect(201);
    const issued = (
      await post(c, '/accounting/imports/invoices', {
        csv: csv([
          ['Invoice Ref', 'Customer', 'Invoice Date', 'Description', 'Unit Price'],
          ['OLD-9', 'Ade Stores', '2026-10-01', 'Rice', '1000'],
        ]),
        commit: true,
        finalise: true,
      }).expect(200)
    ).body.results[0];
    const file = csv([
      ['Receipt Ref', 'Customer', 'Date', 'Amount', 'Method', 'Invoice', 'Notes'],
      ['R-1', 'Ade Stores', '2026-10-05', '600', 'cash', issued.number, 'part payment'],
      ['R-2', 'Ade Stores', '2026-10-06', '0', '', '', ''],
      ['R-3', 'Nobody Ltd', '2026-10-06', '100', 'barter', '', ''],
    ]);
    const pre = (
      await post(c, '/accounting/imports/receipts', { csv: file, commit: false }).expect(200)
    ).body;
    expect(pre.documents.map((d: { status: string }) => d.status)).toEqual([
      'ok',
      'invalid',
      'invalid',
    ]);
    expect(pre.rows[2].reason).toMatch(/No active customer/);
    expect(pre.rows[2].reason).toMatch(/Method "barter"/);
    // the preview records nothing
    expect((await get(c, '/accounting/receipts').expect(200)).body.receipts).toHaveLength(0);
    const done = (
      await post(c, '/accounting/imports/receipts', { csv: file, commit: true }).expect(200)
    ).body;
    expect(done.results).toHaveLength(1);
    const inv = (await get(c, `/accounting/invoices/${issued.id}`).expect(200)).body;
    expect(inv.outstanding).toBe('40000'); // ₦1,000 less ₦600
    const again = (
      await post(c, '/accounting/imports/receipts', { csv: file, commit: false }).expect(200)
    ).body;
    expect(again.documents[0].status).toBe('duplicate');
  });

  it('imports bills against chart codes, and balanced opening journals as drafts', async () => {
    const c = await company();
    await post(c, '/accounting/contacts', { name: 'Adeola Properties', isSupplier: true }).expect(
      201,
    );
    const bills = csv([
      ['Bill Ref', 'Supplier', 'Bill Date', 'Account Code', 'Description', 'Unit Price'],
      ['RNT-1', 'Adeola Properties', '2026-10-01', '6200', 'Rent', '350000'],
      ['RNT-2', 'Adeola Properties', '2026-10-01', '9999', 'Rent', '350000'],
    ]);
    const b = (
      await post(c, '/accounting/imports/bills', {
        csv: bills,
        commit: true,
        finalise: true,
      }).expect(200)
    ).body;
    expect(b.summary).toMatchObject({ created: 1, invalid: 1 });
    expect(b.rows.find((r: { line: number }) => r.line === 3).reason).toMatch(
      /No account has the code "9999"/,
    );

    const journals = csv([
      ['Reference', 'Date', 'Account Code', 'Debit', 'Credit', 'Memo'],
      ['OB', '2026-01-01', '1100', '250000', '', 'Opening balances'],
      ['OB', '2026-01-01', '3100', '', '250000', ''],
      ['BAD', '2026-01-01', '1100', '10', '', ''],
      ['BAD', '2026-01-01', '3100', '', '9', ''],
    ]);
    const j = (
      await post(c, '/accounting/imports/journals', { csv: journals, commit: true }).expect(200)
    ).body;
    expect(j.summary.created).toBe(1);
    expect(j.documents.find((d: { ref: string }) => d.ref === 'BAD').status).toBe('invalid');
    expect(j.rows.find((r: { line: number }) => r.line === 4).reason).toMatch(/do not balance/);
  });
});
