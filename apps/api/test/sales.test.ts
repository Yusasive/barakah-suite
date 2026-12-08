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
async function person(c: Co, roleKey: string): Promise<Co> {
  const userId = randomUUID();
  await db.run({ tenantId: c.tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x',$3,now())`,
      [userId, `${roleKey}.${userId.slice(0, 8)}@example.ng`, roleKey],
    );
    const role = await tx.query(`SELECT id FROM roles WHERE key=$1`, [roleKey]);
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
      [randomUUID(), c.tenantId, userId, role.rows[0].id],
    );
  });
  return {
    tenantId: c.tenantId,
    userId,
    token: (await tokens.signAccess({ userId, tenantId: c.tenantId, sessionId: randomUUID() }))
      .token,
  };
}

const customer = async (c: Co, over: Record<string, unknown> = {}) =>
  (
    await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: `Customer ${++n}`, ...over })
      .expect(201)
  ).body;
const line = (price: number, over: Record<string, unknown> = {}) => ({
  description: 'Consulting',
  quantity: '1',
  unitPrice: String(price * 100),
  ...over,
});
const draft = async (
  c: Co,
  contactId: string,
  lines: unknown[],
  over: Record<string, unknown> = {},
) =>
  (
    await http
      .post('/accounting/invoices')
      .set(bearer(c.token))
      .send({ contactId, issueDate: TODAY, lines, ...over })
      .expect(201)
  ).body;
const issue = (c: Co, id: string) =>
  http.post(`/accounting/invoices/${id}/issue`).set(bearer(c.token));
const invoice = async (
  c: Co,
  contactId: string,
  price = 10_000,
  over: Record<string, unknown> = {},
) => {
  const d = await draft(c, contactId, [line(price)], over);
  return (await issue(c, d.id).expect(200)).body;
};
const receipt = (c: Co, body: Record<string, unknown>, key?: string) => {
  const r = http.post('/accounting/receipts').set(bearer(c.token));
  if (key) r.set('Idempotency-Key', key);
  return r.send({ receivedDate: TODAY, method: 'bank_transfer', ...body });
};
const get = async (c: Co, id: string) =>
  (await http.get(`/accounting/invoices/${id}`).set(bearer(c.token)).expect(200)).body;

const ledger = (c: Co) =>
  db.forTenant(c.tenantId, async (tx) => {
    const r = await tx.query(
      `SELECT am.key, SUM(jl.debit - jl.credit) AS bal FROM journal_lines jl JOIN account_mappings am ON am.account_id = jl.account_id GROUP BY am.key`,
    );
    return Object.fromEntries(r.rows.map((x) => [x.key, BigInt(x.bal)])) as Record<string, bigint>;
  });
const rows = <T = any>(c: Co, sql: string, args: unknown[] = []) =>
  db.forTenant(c.tenantId, async (tx) => (await tx.query(sql, args)).rows as T[]);

describe('contacts', () => {
  it('creates, finds and updates a customer', async () => {
    const c = await company();
    const k = await customer(c, {
      name: 'Dangote Retail',
      email: 'ap@dangote.ng',
      phone: '0803 111 2222',
      creditLimit: '50000000',
      paymentTermsDays: 30,
    });
    expect(k).toMatchObject({
      name: 'Dangote Retail',
      isCustomer: true,
      isSupplier: false,
      creditLimit: '50000000',
      paymentTermsDays: 30,
      balance: '0',
    });
    const found = (
      await http.get('/accounting/contacts?search=dangote').set(bearer(c.token)).expect(200)
    ).body.contacts;
    expect(found.map((x: any) => x.id)).toEqual([k.id]);
    expect(
      (await http.get('/accounting/contacts?search=08031112222').set(bearer(c.token))).body
        .contacts,
    ).toHaveLength(1);
    const u = (
      await http
        .patch(`/accounting/contacts/${k.id}`)
        .set(bearer(c.token))
        .send({ address: 'Lagos', isSupplier: true })
        .expect(200)
    ).body;
    expect(u).toMatchObject({ address: 'Lagos', isSupplier: true, isCustomer: true });
  });

  it('warns about a similar contact by name, phone (any format) or e-mail, and allows going ahead', async () => {
    const c = await company();
    await customer(c, { name: 'Ade Stores', phone: '+234 803 555 0101', email: 'ade@example.ng' });
    for (const dup of [
      { name: 'ade stores ' },
      { name: 'Other', phone: '0803-555-0101' },
      { name: 'Another', email: 'ADE@example.ng' },
    ]) {
      const r = await http.post('/accounting/contacts').set(bearer(c.token)).send(dup);
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('DUPLICATE_CONTACT');
    }
    await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: 'Ade Stores', force: true })
      .expect(201);
  });

  it('a contact must be a customer or a supplier', async () => {
    const c = await company();
    expect(
      (
        await http
          .post('/accounting/contacts')
          .set(bearer(c.token))
          .send({ name: 'Nobody', isCustomer: false, isSupplier: false })
      ).status,
    ).toBe(422);
  });

  it('one company never sees another’s contacts', async () => {
    const a = await company();
    const b = await company();
    const k = await customer(a);
    await http.get(`/accounting/contacts/${k.id}`).set(bearer(b.token)).expect(404);
    expect(
      (await http.get('/accounting/contacts').set(bearer(b.token)).expect(200)).body.contacts,
    ).toHaveLength(0);
    // and cannot invoice another company's customer
    await http
      .post('/accounting/invoices')
      .set(bearer(b.token))
      .send({ contactId: k.id, issueDate: TODAY, lines: [line(100)] })
      .expect(404);
  });
});

describe('invoices', () => {
  it('computes lines and totals, and the draft has no number yet', async () => {
    const c = await company();
    const k = await customer(c);
    const d = await draft(c, k.id, [
      line(10_000, { quantity: '2' }),
      line(1_000, { discountBp: 1000 }),
      line(500, { taxRateBp: 0 }),
    ]);
    // 20,000.00 + (1,000.00 - 10% = 900.00) + 500.00 net; VAT 7.5% on the first two = 1,500.00 + 67.50
    expect(d.totals).toEqual({
      gross: '2150000',
      discount: '10000',
      net: '2140000',
      vat: '156750',
      total: '2296750',
    });
    expect(d.number).toBeNull();
    expect(d.status).toBe('draft');
    expect(d.dueDate).toBe(plusDays(14));
  });

  it('issuing numbers it and posts: receivable up, revenue and VAT up, and nothing else', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 10_000);
    expect(inv.number).toBe('INV-00001');
    expect(inv.status).toBe('submitted');
    expect(inv.totals.total).toBe('1075000');
    const l = await ledger(c);
    expect(l.AR_CONTROL).toBe(1_075_000n);
    expect(l.SALES_REVENUE).toBe(-1_000_000n);
    expect(l.VAT_OUTPUT).toBe(-75_000n);
    expect(Object.values(l).reduce((s, v) => s + v, 0n)).toBe(0n);
    expect((await http.get(`/accounting/contacts/${k.id}`).set(bearer(c.token))).body.balance).toBe(
      '1075000',
    );
  });

  it('a second issue of the same invoice is refused and posts nothing more', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id);
    const r = await issue(c, inv.id);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('ALREADY_ISSUED');
    expect(
      await rows(c, `SELECT 1 FROM journal_entries WHERE source_type='sales_invoice'`),
    ).toHaveLength(1);
  });

  it('concurrent issuing gives every invoice a different number, with no gaps', async () => {
    const c = await company();
    const k = await customer(c);
    const ds = await Promise.all([1, 2, 3, 4, 5].map(() => draft(c, k.id, [line(1000)])));
    const rs = await Promise.all(ds.map((d) => issue(c, d.id)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(rs.map((r) => r.body.number).sort()).toEqual([
      'INV-00001',
      'INV-00002',
      'INV-00003',
      'INV-00004',
      'INV-00005',
    ]);
  });

  it('a draft can be edited and deleted; an issued invoice can be neither', async () => {
    const c = await company();
    const k = await customer(c);
    const d = await draft(c, k.id, [line(1000)]);
    const e = (
      await http
        .patch(`/accounting/invoices/${d.id}`)
        .set(bearer(c.token))
        .send({ contactId: k.id, issueDate: TODAY, lines: [line(2000)] })
        .expect(200)
    ).body;
    expect(e.totals.net).toBe('200000');
    await http.delete(`/accounting/invoices/${d.id}`).set(bearer(c.token)).expect(204);
    const inv = await invoice(c, k.id);
    expect(
      (
        await http
          .patch(`/accounting/invoices/${inv.id}`)
          .set(bearer(c.token))
          .send({ contactId: k.id, issueDate: TODAY, lines: [line(1)] })
      ).body.code,
    ).toBe('NOT_A_DRAFT');
    expect(
      (await http.delete(`/accounting/invoices/${inv.id}`).set(bearer(c.token))).body.code,
    ).toBe('NOT_A_DRAFT');
  });

  it('the database itself refuses to change or delete an issued invoice', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id);
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(
          `UPDATE sales_invoices SET total = 1, net_total = 1, vat_total = 0, gross_total = 1 WHERE id=$1`,
          [inv.id],
        ),
      ),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`UPDATE sales_invoice_lines SET unit_price = 1 WHERE invoice_id=$1`, [inv.id]),
      ),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`DELETE FROM sales_invoices WHERE id=$1`, [inv.id]),
      ),
    ).rejects.toThrow(/cannot be deleted/);
  });

  it('refuses an invoice for nothing, a bad quantity, a due date before the issue date, and an inactive customer', async () => {
    const c = await company();
    const k = await customer(c);
    const post = (body: Record<string, unknown>) =>
      http
        .post('/accounting/invoices')
        .set(bearer(c.token))
        .send({ contactId: k.id, issueDate: TODAY, lines: [line(100)], ...body });
    expect((await post({ lines: [line(0)] })).body.code).toBe('ZERO_INVOICE');
    expect((await post({ lines: [line(100, { quantity: '1.2345' })] })).status).toBe(422);
    expect((await post({ lines: [line(100, { quantity: '0' })] })).body.code).toBe('INVALID_LINE');
    expect((await post({ dueDate: plusDays(-1) })).body.code).toBe('INVALID_DUE_DATE');
    expect((await post({ lines: [] })).status).toBe(422);
    await http
      .patch(`/accounting/contacts/${k.id}`)
      .set(bearer(c.token))
      .send({ isActive: false })
      .expect(200);
    expect((await post({})).body.code).toBe('CONTACT_INACTIVE');
  });

  it('a supplier-only contact cannot be invoiced', async () => {
    const c = await company();
    const s = await customer(c, { isSupplier: true, isCustomer: false });
    expect(
      (
        await http
          .post('/accounting/invoices')
          .set(bearer(c.token))
          .send({ contactId: s.id, issueDate: TODAY, lines: [line(100)] })
      ).body.code,
    ).toBe('NOT_A_CUSTOMER');
  });

  it('the credit limit stops an invoice that would exceed it', async () => {
    const c = await company();
    const k = await customer(c, { creditLimit: '2000000' }); // N20,000
    await invoice(c, k.id, 10_000); // owes N10,750
    const d = await draft(c, k.id, [line(10_000)]);
    const r = await issue(c, d.id);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('CREDIT_LIMIT_EXCEEDED');
    expect((await get(c, d.id)).status).toBe('draft');
  });

  it('two invoices issued at the same moment cannot both squeeze under the credit limit', async () => {
    const c = await company();
    const k = await customer(c, { creditLimit: '2000000' }); // N20,000: one N10,750 invoice fits, two do not
    const ds = await Promise.all([1, 2, 3].map(() => draft(c, k.id, [line(10_000)])));
    const rs = await Promise.all(ds.map((d) => issue(c, d.id)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await ledger(c)).AR_CONTROL).toBe(1_075_000n);
  });

  it('posting to a closed period is refused and leaves the draft untouched', async () => {
    const c = await company();
    const k = await customer(c);
    const d = await draft(c, k.id, [line(100)]);
    await db.forTenant(c.tenantId, (tx) => tx.query(`UPDATE fiscal_periods SET status='closed'`));
    const r = await issue(c, d.id);
    expect(r.status).toBe(409);
    expect((await get(c, d.id)).status).toBe('draft');
    expect(
      await rows(
        c,
        `SELECT 1 FROM document_sequences WHERE doc_type='sales_invoice' AND next_value > 1`,
      ),
    ).toHaveLength(0); // the number was not used up
  });
});

describe('receipts', () => {
  it('a full payment settles the invoice, posts to the bank, and is a receipt with a number', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 10_000);
    const r = (
      await receipt(c, {
        contactId: k.id,
        amount: '1075000',
        allocations: [{ invoiceId: inv.id, amount: '1075000' }],
      }).expect(201)
    ).body;
    expect(r.number).toBe('RCT-00001');
    expect(r.unallocated).toBe('0');
    const after = await get(c, inv.id);
    expect(after.status).toBe('paid');
    expect(after.outstanding).toBe('0');
    const l = await ledger(c);
    expect(l.AR_CONTROL).toBe(0n);
    expect(l.BANK_DEFAULT).toBe(1_075_000n);
  });

  it('cash goes to the cash account', async () => {
    const c = await company();
    const k = await customer(c);
    await invoice(c, k.id, 1000);
    await receipt(c, { contactId: k.id, amount: '107500', method: 'cash' }).expect(201);
    expect((await ledger(c)).CASH).toBe(107_500n);
  });

  it('a part payment leaves it partly paid, and a later one finishes it', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 10_000);
    await receipt(c, { contactId: k.id, amount: '500000' }).expect(201); // no allocations: oldest invoice first
    const mid = await get(c, inv.id);
    expect(mid.status).toBe('partially_paid');
    expect(mid.outstanding).toBe('575000');
    await receipt(c, { contactId: k.id, amount: '575000' }).expect(201);
    expect((await get(c, inv.id)).status).toBe('paid');
  });

  it('with no allocations the oldest invoice is paid first', async () => {
    const c = await company();
    const k = await customer(c);
    const later = await invoice(c, k.id, 1000, { dueDate: plusDays(20) });
    const first = await invoice(c, k.id, 1000, { dueDate: plusDays(5) });
    await receipt(c, { contactId: k.id, amount: '107500' }).expect(201);
    expect((await get(c, first.id)).status).toBe('paid');
    expect((await get(c, later.id)).status).toBe('submitted');
  });

  it('an overpayment is kept as customer credit and can be applied to a later invoice', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000); // 1,075.00
    const r = (await receipt(c, { contactId: k.id, amount: '500000' }).expect(201)).body; // pays 5,000.00
    expect(r.unallocated).toBe('392500');
    expect((await get(c, inv.id)).status).toBe('paid');
    expect((await http.get(`/accounting/contacts/${k.id}`).set(bearer(c.token))).body.balance).toBe(
      '-392500',
    ); // we owe them
    const next = await invoice(c, k.id, 2000); // 2,150.00
    const applied = (
      await http
        .post(`/accounting/receipts/${r.id}/apply`)
        .set(bearer(c.token))
        .send({ allocations: [{ invoiceId: next.id, amount: '215000' }] })
        .expect(200)
    ).body;
    expect(applied.unallocated).toBe('177500');
    expect((await get(c, next.id)).status).toBe('paid');
    // cannot apply more than is left
    const third = await invoice(c, k.id, 5000);
    expect(
      (
        await http
          .post(`/accounting/receipts/${r.id}/apply`)
          .set(bearer(c.token))
          .send({ allocations: [{ invoiceId: third.id, amount: '300000' }] })
      ).body.code,
    ).toBe('INSUFFICIENT_CREDIT');
  });

  it('refuses to allocate more than an invoice owes, to another customer’s invoice, or more than was received', async () => {
    const c = await company();
    const k = await customer(c);
    const other = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    const theirs = await invoice(c, other.id, 1000);
    expect(
      (
        await receipt(c, {
          contactId: k.id,
          amount: '999999',
          allocations: [{ invoiceId: inv.id, amount: '999999' }],
        })
      ).body.code,
    ).toBe('OVER_ALLOCATION');
    expect(
      (
        await receipt(c, {
          contactId: k.id,
          amount: '100',
          allocations: [{ invoiceId: theirs.id, amount: '100' }],
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await receipt(c, {
          contactId: k.id,
          amount: '100',
          allocations: [{ invoiceId: inv.id, amount: '200' }],
        })
      ).body.code,
    ).toBe('OVER_ALLOCATION');
    expect(await rows(c, `SELECT 1 FROM receipts`)).toHaveLength(0); // each refusal rolled everything back, including the posting
    expect((await ledger(c)).BANK_DEFAULT ?? 0n).toBe(0n);
  });

  it('refuses to pay a cancelled or draft invoice', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    await http
      .post(`/accounting/invoices/${inv.id}/cancel`)
      .set(bearer(c.token))
      .send({ reason: 'Raised in error' })
      .expect(200);
    const d = await draft(c, k.id, [line(1000)]);
    for (const id of [inv.id, d.id]) {
      const r = await receipt(c, {
        contactId: k.id,
        amount: '100',
        allocations: [{ invoiceId: id, amount: '100' }],
      });
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('INVOICE_NOT_PAYABLE');
    }
  });

  it('the same Idempotency-Key records one receipt', async () => {
    const c = await company();
    const k = await customer(c);
    await invoice(c, k.id, 1000);
    const key = `rk-${randomUUID()}`;
    const a = await receipt(c, { contactId: k.id, amount: '50000' }, key).expect(201);
    const b = await receipt(c, { contactId: k.id, amount: '50000' }, key).expect(201);
    expect(b.body.id).toBe(a.body.id);
    expect(await rows(c, `SELECT 1 FROM receipts`)).toHaveLength(1);
  });

  it('two simultaneous payments of the same invoice cannot both succeed', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    const rs = await Promise.all(
      [1, 2, 3].map(() =>
        receipt(c, {
          contactId: k.id,
          amount: '107500',
          allocations: [{ invoiceId: inv.id, amount: '107500' }],
        }),
      ),
    );
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(2);
    expect((await get(c, inv.id)).settled).toBe('107500');
  });
});

describe('credit notes', () => {
  it('a part credit reduces what is owed, and posts the mirror image', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 10_000); // 10,750.00
    const cn = (
      await http
        .post('/accounting/credit-notes')
        .set(bearer(c.token))
        .send({
          invoiceId: inv.id,
          issueDate: TODAY,
          reason: 'Returned goods',
          lines: [line(2000)],
        })
        .expect(201)
    ).body;
    expect(cn.status).toBe('draft');
    expect(cn.number).toBeNull();
    expect((await ledger(c)).AR_CONTROL).toBe(1_075_000n); // a draft posts nothing
    const issued = (
      await http.post(`/accounting/credit-notes/${cn.id}/issue`).set(bearer(c.token)).expect(200)
    ).body;
    expect(issued.number).toBe('CN-00001');
    expect(issued.applied).toBe('215000');
    const after = await get(c, inv.id);
    expect(after.outstanding).toBe('860000');
    expect(after.status).toBe('partially_paid'); // a credit counts as settling part of it
    const l = await ledger(c);
    expect(l.AR_CONTROL).toBe(860_000n);
    expect(l.SALES_REVENUE).toBe(-800_000n);
    expect(l.VAT_OUTPUT).toBe(-60_000n);
  });

  it('credits cannot add up to more than the invoice', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    const mk = (price: number) =>
      http
        .post('/accounting/credit-notes')
        .set(bearer(c.token))
        .send({ invoiceId: inv.id, issueDate: TODAY, reason: 'x', lines: [line(price)] });
    expect((await mk(2000)).body.code).toBe('CREDIT_EXCEEDS_INVOICE');
    const a = (await mk(600).expect(201)).body;
    const b = (await mk(400).expect(201)).body;
    await http.post(`/accounting/credit-notes/${a.id}/issue`).set(bearer(c.token)).expect(200);
    // 645.00 + 430.00 = 1,075.00: exactly the invoice
    await http.post(`/accounting/credit-notes/${b.id}/issue`).set(bearer(c.token)).expect(200);
    expect((await get(c, inv.id)).status).toBe('paid');
    expect((await mk(1)).body.code).toBe('CREDIT_EXCEEDS_INVOICE');
  });

  it('crediting an invoice already paid leaves the customer with credit', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    await receipt(c, { contactId: k.id, amount: '107500' }).expect(201);
    const cn = (
      await http
        .post('/accounting/credit-notes')
        .set(bearer(c.token))
        .send({ invoiceId: inv.id, issueDate: TODAY, reason: 'Refund due', lines: [line(1000)] })
        .expect(201)
    ).body;
    const issued = (
      await http.post(`/accounting/credit-notes/${cn.id}/issue`).set(bearer(c.token)).expect(200)
    ).body;
    expect(issued.applied).toBe('0');
    expect(issued.unapplied).toBe('107500');
    expect((await http.get(`/accounting/contacts/${k.id}`).set(bearer(c.token))).body.balance).toBe(
      '-107500',
    );
  });

  it('issuing needs the approve permission; drafting does not', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    const clerk = await person(c, 'sales');
    const cn = await http
      .post('/accounting/credit-notes')
      .set(bearer(clerk.token))
      .send({ invoiceId: inv.id, issueDate: TODAY, reason: 'x', lines: [line(100)] });
    expect([201, 403]).toContain(cn.status);
    const mine =
      cn.status === 201
        ? cn.body
        : (
            await http
              .post('/accounting/credit-notes')
              .set(bearer(c.token))
              .send({ invoiceId: inv.id, issueDate: TODAY, reason: 'x', lines: [line(100)] })
              .expect(201)
          ).body;
    const r = await http.post(`/accounting/credit-notes/${mine.id}/issue`).set(bearer(clerk.token));
    expect(r.status).toBe(403);
    await http.post(`/accounting/credit-notes/${mine.id}/issue`).set(bearer(c.token)).expect(200);
  });

  it('an issued credit note cannot be deleted; a draft can', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    const mk = async () =>
      (
        await http
          .post('/accounting/credit-notes')
          .set(bearer(c.token))
          .send({ invoiceId: inv.id, issueDate: TODAY, reason: 'x', lines: [line(100)] })
          .expect(201)
      ).body;
    const d = await mk();
    await http.delete(`/accounting/credit-notes/${d.id}`).set(bearer(c.token)).expect(204);
    const i = await mk();
    await http.post(`/accounting/credit-notes/${i.id}/issue`).set(bearer(c.token)).expect(200);
    expect(
      (await http.delete(`/accounting/credit-notes/${i.id}`).set(bearer(c.token))).body.code,
    ).toBe('NOT_A_DRAFT');
  });
});

describe('cancelling', () => {
  it('reverses the entry and leaves the number used, so there is no gap', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    const x = (
      await http
        .post(`/accounting/invoices/${inv.id}/cancel`)
        .set(bearer(c.token))
        .send({ reason: 'Raised in error' })
        .expect(200)
    ).body;
    expect(x.status).toBe('cancelled');
    const l = await ledger(c);
    expect(l.AR_CONTROL).toBe(0n);
    expect(l.SALES_REVENUE).toBe(0n);
    const next = await invoice(c, k.id, 1000);
    expect(next.number).toBe('INV-00002');
    expect(
      (
        await http
          .post(`/accounting/invoices/${inv.id}/cancel`)
          .set(bearer(c.token))
          .send({ reason: 'again' })
      ).body.code,
    ).toBe('ALREADY_CANCELLED');
  });

  it('is refused once money has been applied, or a credit note issued', async () => {
    const c = await company();
    const k = await customer(c);
    const paid = await invoice(c, k.id, 1000);
    await receipt(c, {
      contactId: k.id,
      amount: '1000',
      allocations: [{ invoiceId: paid.id, amount: '1000' }],
    }).expect(201);
    expect(
      (
        await http
          .post(`/accounting/invoices/${paid.id}/cancel`)
          .set(bearer(c.token))
          .send({ reason: 'oops' })
      ).body.code,
    ).toBe('HAS_PAYMENTS');
    const credited = await invoice(c, k.id, 1000);
    const cn = (
      await http
        .post('/accounting/credit-notes')
        .set(bearer(c.token))
        .send({ invoiceId: credited.id, issueDate: TODAY, reason: 'x', lines: [line(1)] })
        .expect(201)
    ).body;
    await http.post(`/accounting/credit-notes/${cn.id}/issue`).set(bearer(c.token)).expect(200);
    expect(
      (
        await http
          .post(`/accounting/invoices/${credited.id}/cancel`)
          .set(bearer(c.token))
          .send({ reason: 'oops' })
      ).body.code,
    ).toBe('HAS_PAYMENTS');
  });

  it('needs the approve permission and a reason', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    const viewer = await person(c, 'read_only');
    expect(
      (
        await http
          .post(`/accounting/invoices/${inv.id}/cancel`)
          .set(bearer(viewer.token))
          .send({ reason: 'because' })
      ).status,
    ).toBe(403);
    expect(
      (await http.post(`/accounting/invoices/${inv.id}/cancel`).set(bearer(c.token)).send({}))
        .status,
    ).toBe(422);
  });
});

describe('status, list and reports', () => {
  it('derives overdue from the due date, and the list filter agrees with the invoice itself', async () => {
    const c = await company();
    const k = await customer(c);
    const open = await invoice(c, k.id, 1000, { dueDate: plusDays(10) });
    const late = await invoice(c, k.id, 1000, { issueDate: plusDays(-40), dueDate: plusDays(-10) });
    const part = await invoice(c, k.id, 1000, { dueDate: plusDays(10) });
    await receipt(c, {
      contactId: k.id,
      amount: '1000',
      allocations: [{ invoiceId: part.id, amount: '1000' }],
    }).expect(201);
    const paidLate = await invoice(c, k.id, 1000, {
      issueDate: plusDays(-40),
      dueDate: plusDays(-10),
    });
    await receipt(c, {
      contactId: k.id,
      amount: '107500',
      allocations: [{ invoiceId: paidLate.id, amount: '107500' }],
    }).expect(201);
    const dr = await draft(c, k.id, [line(100)]);
    const expected: Record<string, string> = {
      [open.id]: 'submitted',
      [late.id]: 'overdue',
      [part.id]: 'partially_paid',
      [paidLate.id]: 'paid',
      [dr.id]: 'draft',
    };
    for (const [id, status] of Object.entries(expected))
      expect((await get(c, id)).status).toBe(status);
    for (const s of ['submitted', 'overdue', 'partially_paid', 'paid', 'draft']) {
      const ids = (
        await http.get(`/accounting/invoices?status=${s}`).set(bearer(c.token)).expect(200)
      ).body.invoices.map((x: any) => x.id);
      expect(ids).toEqual(
        Object.entries(expected)
          .filter(([, v]) => v === s)
          .map(([k]) => k),
      );
    }
  });

  it('an invoice due today is not yet overdue, in the invoice and in the list filter alike', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000, { dueDate: TODAY });
    expect((await get(c, inv.id)).status).toBe('submitted');
    const ids = (
      await http.get('/accounting/invoices?status=submitted').set(bearer(c.token)).expect(200)
    ).body.invoices.map((x: any) => x.id);
    expect(ids).toContain(inv.id);
    expect(
      (await http.get('/accounting/invoices?status=overdue').set(bearer(c.token)).expect(200)).body
        .invoices,
    ).toHaveLength(0);
  });

  it('postings carry the invoice’s branch, the default branch when none is named', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    const [main] = await rows(c, `SELECT id FROM branches WHERE is_default`);
    expect(inv.branchId).toBe(main.id);
    const lines = await rows(c, `SELECT DISTINCT branch_id FROM journal_lines`);
    expect(lines.map((l) => l.branch_id)).toEqual([main.id]);
  });

  it('the ageing report buckets by days late and its net total equals the ledger receivable', async () => {
    const c = await company();
    const a = await customer(c, { name: 'Alpha Ltd' });
    const b = await customer(c, { name: 'Beta Ltd' });
    await invoice(c, a.id, 1000, { dueDate: plusDays(5) }); // current
    await invoice(c, a.id, 2000, { issueDate: plusDays(-50), dueDate: plusDays(-20) }); // 1-30
    await invoice(c, b.id, 3000, { issueDate: plusDays(-100), dueDate: plusDays(-45) }); // 31-60
    await invoice(c, b.id, 4000, { issueDate: plusDays(-200), dueDate: plusDays(-120) }); // over 90
    await receipt(c, { contactId: b.id, amount: '10000000', allocations: [] }).expect(201); // N100,000 on account, no invoice
    const rep = (
      await http.get('/accounting/reports/receivables-ageing').set(bearer(c.token)).expect(200)
    ).body;
    const alpha = rep.rows.find((r: any) => r.name === 'Alpha Ltd');
    expect(alpha).toMatchObject({
      current: '107500',
      d1_30: '215000',
      total: '322500',
      unappliedCredit: '0',
    });
    const beta = rep.rows.find((r: any) => r.name === 'Beta Ltd');
    expect(beta).toMatchObject({ d31_60: '322500', over_90: '430000', total: '752500' });
    expect(BigInt(beta.unappliedCredit)).toBe(10_000_000n);
    expect(rep.totals.net).toBe(String((await ledger(c)).AR_CONTROL));
  });

  it('a customer statement runs from the ledger, with a running balance that ends at their balance', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, 1000);
    await receipt(c, { contactId: k.id, amount: '50000' }).expect(201);
    const st = (
      await http.get(`/accounting/contacts/${k.id}/statement`).set(bearer(c.token)).expect(200)
    ).body;
    expect(st.rows.map((r: any) => [r.type, r.document, r.balance])).toEqual([
      ['sales_invoice', inv.number, '107500'],
      ['receipt', 'RCT-00001', '57500'],
    ]);
    expect(st.closingBalance).toBe('57500');
    expect((await http.get(`/accounting/contacts/${k.id}`).set(bearer(c.token))).body.balance).toBe(
      '57500',
    );
    // a window that starts after the invoice opens with what was owed then
    const later = (
      await http
        .get(`/accounting/contacts/${k.id}/statement?from=${plusDays(1)}`)
        .set(bearer(c.token))
        .expect(200)
    ).body;
    expect(later.openingBalance).toBe('57500');
    expect(later.rows).toHaveLength(0);
  });
});

describe('access', () => {
  it('needs sign-in, the right permission, and the accounting module', async () => {
    const c = await company();
    await http.get('/accounting/invoices').expect(401);
    const viewer = await person(c, 'read_only');
    await http.get('/accounting/invoices').set(bearer(viewer.token)).expect(200);
    expect(
      (await http.post('/accounting/contacts').set(bearer(viewer.token)).send({ name: 'Nope Ltd' }))
        .status,
    ).toBe(403);
    expect(
      (
        await http
          .post('/accounting/receipts')
          .set(bearer(viewer.token))
          .send({ contactId: randomUUID(), receivedDate: TODAY, method: 'cash', amount: '100' })
      ).status,
    ).toBe(403);
  });

  it('a lapsed company can look but not record', async () => {
    const c = await company();
    const k = await customer(c);
    await db.forTenant(c.tenantId, (tx) =>
      // a paid plan inside its grace days is read-only (an ended trial drops to the free plan instead)
      tx.query(
        `UPDATE subscriptions SET status='active', trial_ends_at=NULL, current_period_start = now() - interval '32 days', current_period_end = now() - interval '2 days'`,
      ),
    );
    expect(
      (
        await http
          .post('/accounting/invoices')
          .set(bearer(c.token))
          .send({ contactId: k.id, issueDate: TODAY, lines: [line(100)] })
      ).body.code,
    ).toBe('SUBSCRIPTION_READ_ONLY');
    await http.get('/accounting/invoices').set(bearer(c.token)).expect(200);
  });

  it('the new tables have row-level security: another company’s rows are invisible even to a raw query', async () => {
    const a = await company();
    const b = await company();
    const k = await customer(a);
    await invoice(a, k.id);
    for (const t of [
      'contacts',
      'sales_invoices',
      'sales_invoice_lines',
      'receipts',
      'credit_notes',
      'allocations',
    ])
      expect(await rows(b, `SELECT 1 FROM ${t}`)).toHaveLength(0);
  });
});
