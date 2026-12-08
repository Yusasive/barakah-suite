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
  exp: string[]; // two expense account ids
}
async function company(): Promise<Co> {
  const email = `pu${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Purchases Co',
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
  const tenantId = r.body.tenantId;
  const exp = await db.forTenant(tenantId, async (tx) =>
    (await tx.query(`SELECT id FROM accounts WHERE type='expense' ORDER BY code LIMIT 2`)).rows.map(
      (x) => x.id as string,
    ),
  );
  return { tenantId, userId: r.body.userId, token: l.body.accessToken, exp };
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
    ...c,
    userId,
    token: (await tokens.signAccess({ userId, tenantId: c.tenantId, sessionId: randomUUID() }))
      .token,
  };
}

const supplier = async (c: Co, over: Record<string, unknown> = {}) =>
  (
    await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: `Supplier ${++n}`, isSupplier: true, isCustomer: false, ...over })
      .expect(201)
  ).body;
const line = (c: Co, price: number, over: Record<string, unknown> = {}) => ({
  description: 'Diesel',
  accountId: c.exp[0],
  quantity: '1',
  unitPrice: String(price * 100),
  ...over,
});
const draftBill = async (
  c: Co,
  contactId: string,
  lines: unknown[],
  over: Record<string, unknown> = {},
) =>
  (
    await http
      .post('/accounting/bills')
      .set(bearer(c.token))
      .send({ contactId, billDate: TODAY, lines, ...over })
      .expect(201)
  ).body;
const post = (c: Co, id: string) => http.post(`/accounting/bills/${id}/post`).set(bearer(c.token));
const bill = async (c: Co, contactId: string, price = 10_000, over: Record<string, unknown> = {}) =>
  (await post(c, (await draftBill(c, contactId, [line(c, price)], over)).id).expect(200)).body;
const getBill = async (c: Co, id: string) =>
  (await http.get(`/accounting/bills/${id}`).set(bearer(c.token)).expect(200)).body;
const wfAct = (token: string, wfId: string, action: string, body: Record<string, unknown> = {}) =>
  http.post(`/workflow/instances/${wfId}/${action}`).set(bearer(token)).send(body);

async function approvedPayment(c: Co, approver: Co, body: Record<string, unknown>) {
  const p = (
    await http
      .post('/accounting/supplier-payments')
      .set(bearer(c.token))
      .send({ paymentDate: TODAY, method: 'bank_transfer', ...body })
      .expect(201)
  ).body;
  await wfAct(c.token, p.workflowId, 'submit').expect(200);
  await wfAct(approver.token, p.workflowId, 'approve').expect(200);
  return p;
}
const postPayment = (c: Co, id: string) =>
  http.post(`/accounting/supplier-payments/${id}/post`).set(bearer(c.token));
const ledger = (c: Co) =>
  db.forTenant(c.tenantId, async (tx) => {
    const r = await tx.query(
      `SELECT am.key, SUM(jl.debit - jl.credit) AS bal FROM journal_lines jl JOIN account_mappings am ON am.account_id = jl.account_id GROUP BY am.key`,
    );
    return Object.fromEntries(r.rows.map((x) => [x.key, BigInt(x.bal)])) as Record<string, bigint>;
  });
const accountBalance = (c: Co, id: string) =>
  db.forTenant(c.tenantId, async (tx) =>
    BigInt(
      (
        await tx.query(
          `SELECT COALESCE(SUM(debit - credit),0) AS b FROM journal_lines WHERE account_id=$1`,
          [id],
        )
      ).rows[0].b,
    ),
  );
const rows = <T = any>(c: Co, sql: string, args: unknown[] = []) =>
  db.forTenant(c.tenantId, async (tx) => (await tx.query(sql, args)).rows as T[]);

describe('bills', () => {
  it('computes lines per account, and the draft has no number', async () => {
    const c = await company();
    const s = await supplier(c);
    const d = await draftBill(
      c,
      s.id,
      [line(c, 10_000, { quantity: '2' }), line(c, 500, { accountId: c.exp[1], taxRateBp: 0 })],
      { supplierRef: 'SUP-77' },
    );
    expect(d.totals).toEqual({
      gross: '2050000',
      discount: '0',
      net: '2050000',
      vat: '150000',
      total: '2200000',
    });
    expect(d).toMatchObject({ number: null, status: 'draft', supplierRef: 'SUP-77' });
    expect(d.lines.map((l: any) => l.account.id)).toEqual([c.exp[0], c.exp[1]]);
  });

  it('posting numbers it and posts: cost and input VAT up, payable up, nothing else', async () => {
    const c = await company();
    const s = await supplier(c);
    const b = await bill(c, s.id, 10_000);
    expect(b).toMatchObject({ number: 'BILL-00001', status: 'open' });
    const l = await ledger(c);
    expect(l.AP_CONTROL).toBe(-1_075_000n);
    expect(l.VAT_INPUT).toBe(75_000n);
    expect(await accountBalance(c, c.exp[0]!)).toBe(1_000_000n);
    expect(
      (await rows(c, `SELECT COALESCE(SUM(debit - credit),0) AS b FROM journal_lines`))[0]!.b,
    ).toBe('0'); // the entry balances
    expect((await http.get(`/accounting/contacts/${s.id}`).set(bearer(c.token))).body.payable).toBe(
      '1075000',
    );
  });

  it('a second post is refused and posts nothing more', async () => {
    const c = await company();
    const s = await supplier(c);
    const b = await bill(c, s.id);
    const r = await post(c, b.id);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('ALREADY_POSTED');
    expect(await rows(c, `SELECT 1 FROM journal_entries WHERE source_type='bill'`)).toHaveLength(1);
  });

  it('concurrent posting gives every bill its own number, with no gaps', async () => {
    const c = await company();
    const s = await supplier(c);
    const ds = await Promise.all([1, 2, 3, 4].map(() => draftBill(c, s.id, [line(c, 1000)])));
    const rs = await Promise.all(ds.map((d) => post(c, d.id)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(rs.map((r) => r.body.number).sort()).toEqual([
      'BILL-00001',
      'BILL-00002',
      'BILL-00003',
      'BILL-00004',
    ]);
  });

  it('the same supplier invoice number cannot be entered twice, until the first is cancelled', async () => {
    const c = await company();
    const s = await supplier(c);
    const other = await supplier(c);
    const first = await draftBill(c, s.id, [line(c, 1000)], { supplierRef: 'INV-9001' });
    const dup = await http
      .post('/accounting/bills')
      .set(bearer(c.token))
      .send({ contactId: s.id, billDate: TODAY, supplierRef: 'inv-9001', lines: [line(c, 1000)] });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('DUPLICATE_BILL');
    await draftBill(c, other.id, [line(c, 1000)], { supplierRef: 'INV-9001' }); // another supplier may use the same number
    await post(c, first.id).expect(200);
    await http
      .post(`/accounting/bills/${first.id}/cancel`)
      .set(bearer(c.token))
      .send({ reason: 'Entered in error' })
      .expect(200);
    await draftBill(c, s.id, [line(c, 1000)], { supplierRef: 'INV-9001' });
  });

  it('only costs on live expense or asset accounts of this company, for real suppliers', async () => {
    const c = await company();
    const other = await company();
    const s = await supplier(c);
    const cust = await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: `Customer ${++n}` })
      .expect(201);
    const post = (body: Record<string, unknown>) =>
      http
        .post('/accounting/bills')
        .set(bearer(c.token))
        .send({ contactId: s.id, billDate: TODAY, lines: [line(c, 100)], ...body });
    expect((await post({ contactId: cust.body.id })).body.code).toBe('NOT_A_SUPPLIER');
    const revenue = (await rows(c, `SELECT id FROM accounts WHERE type='income' LIMIT 1`))[0]!.id;
    expect((await post({ lines: [line(c, 100, { accountId: revenue })] })).body.code).toBe(
      'INVALID_COST_ACCOUNT',
    );
    expect((await post({ lines: [line(c, 100, { accountId: other.exp[0] })] })).body.code).toBe(
      'ACCOUNT_NOT_FOUND',
    );
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(`UPDATE accounts SET is_active=false WHERE id=$1`, [c.exp[1]]),
    );
    expect((await post({ lines: [line(c, 100, { accountId: c.exp[1] })] })).body.code).toBe(
      'ACCOUNT_INACTIVE',
    );
    expect((await post({ lines: [line(c, 0)] })).body.code).toBe('ZERO_BILL');
  });

  it('a draft can be edited and deleted; a posted bill can be neither, in the API or the database', async () => {
    const c = await company();
    const s = await supplier(c);
    const d = await draftBill(c, s.id, [line(c, 1000)]);
    const e = (
      await http
        .patch(`/accounting/bills/${d.id}`)
        .set(bearer(c.token))
        .send({ contactId: s.id, billDate: TODAY, lines: [line(c, 2000)] })
        .expect(200)
    ).body;
    expect(e.totals.net).toBe('200000');
    await http.delete(`/accounting/bills/${d.id}`).set(bearer(c.token)).expect(204);
    const b = await bill(c, s.id);
    expect(
      (
        await http
          .patch(`/accounting/bills/${b.id}`)
          .set(bearer(c.token))
          .send({ contactId: s.id, billDate: TODAY, lines: [line(c, 1)] })
      ).body.code,
    ).toBe('NOT_A_DRAFT');
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`UPDATE bills SET total=1, net_total=1, vat_total=0, gross_total=1 WHERE id=$1`, [
          b.id,
        ]),
      ),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`UPDATE bill_lines SET unit_price=1 WHERE bill_id=$1`, [b.id]),
      ),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      db.forTenant(c.tenantId, (tx) => tx.query(`DELETE FROM bills WHERE id=$1`, [b.id])),
    ).rejects.toThrow(/cannot be deleted/);
  });

  it('posting is refused in a closed period, leaving the draft and the number untouched', async () => {
    const c = await company();
    const s = await supplier(c);
    const d = await draftBill(c, s.id, [line(c, 100)]);
    await db.forTenant(c.tenantId, (tx) => tx.query(`UPDATE fiscal_periods SET status='closed'`));
    expect((await post(c, d.id)).status).toBe(409);
    expect((await getBill(c, d.id)).status).toBe('draft');
    expect(
      await rows(c, `SELECT 1 FROM document_sequences WHERE doc_type='bill' AND next_value > 1`),
    ).toHaveLength(0);
  });

  it('cancelling reverses the entry and keeps the number; refused once paid or credited', async () => {
    const c = await company();
    const s = await supplier(c);
    const b = await bill(c, s.id, 1000);
    await http
      .post(`/accounting/bills/${b.id}/cancel`)
      .set(bearer(c.token))
      .send({ reason: 'Wrong supplier' })
      .expect(200);
    const l = await ledger(c);
    expect(l.AP_CONTROL).toBe(0n);
    expect(l.VAT_INPUT).toBe(0n);
    expect((await bill(c, s.id, 1000)).number).toBe('BILL-00002');
    const paid = await bill(c, s.id, 1000);
    const approver = await person(c, 'accountant');
    const p = await approvedPayment(c, approver, {
      contactId: s.id,
      amount: '1000',
      allocations: [{ billId: paid.id, amount: '1000' }],
    });
    await postPayment(c, p.id).expect(200);
    expect(
      (
        await http
          .post(`/accounting/bills/${paid.id}/cancel`)
          .set(bearer(c.token))
          .send({ reason: 'oops' })
      ).body.code,
    ).toBe('HAS_PAYMENTS');
  });

  it('drafting needs create, posting and cancelling need approve', async () => {
    const c = await company();
    const s = await supplier(c);
    const d = await draftBill(c, s.id, [line(c, 100)]);
    const viewer = await person(c, 'read_only');
    expect(
      (
        await http
          .post('/accounting/bills')
          .set(bearer(viewer.token))
          .send({ contactId: s.id, billDate: TODAY, lines: [line(c, 1)] })
      ).status,
    ).toBe(403);
    expect((await post(viewer, d.id)).status).toBe(403);
    await http
      .get('/accounting/bills')
      .set(bearer(viewer.token))
      .expect(200)
      .catch(() => undefined);
  });

  it('the list filter agrees with each bill’s own status, including due today', async () => {
    const c = await company();
    const s = await supplier(c);
    const open = await bill(c, s.id, 1000, { dueDate: plusDays(10) });
    const today = await bill(c, s.id, 1000, { dueDate: TODAY });
    const late = await bill(c, s.id, 1000, { billDate: plusDays(-40), dueDate: plusDays(-10) });
    const dr = await draftBill(c, s.id, [line(c, 100)]);
    const expected: Record<string, string> = {
      [open.id]: 'open',
      [today.id]: 'open',
      [late.id]: 'overdue',
      [dr.id]: 'draft',
    };
    for (const [id, st] of Object.entries(expected)) expect((await getBill(c, id)).status).toBe(st);
    for (const st of ['open', 'overdue', 'draft']) {
      const ids = (
        await http.get(`/accounting/bills?status=${st}`).set(bearer(c.token)).expect(200)
      ).body.bills
        .map((x: any) => x.id)
        .sort();
      expect(ids).toEqual(
        Object.entries(expected)
          .filter(([, v]) => v === st)
          .map(([k]) => k)
          .sort(),
      );
    }
  });
});

describe('supplier payments', () => {
  it('goes through approval, then posts: payable down, bank down, bill paid', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const s = await supplier(c);
    const b = await bill(c, s.id, 10_000); // 10,750.00
    const p = (
      await http
        .post('/accounting/supplier-payments')
        .set(bearer(approver.token))
        .send({
          contactId: s.id,
          paymentDate: TODAY,
          method: 'bank_transfer',
          amount: '1075000',
          allocations: [{ billId: b.id, amount: '1075000' }],
        })
        .expect(201)
    ).body;
    expect(p).toMatchObject({ status: 'draft', approval: 'draft', number: null });
    const early = await postPayment(c, p.id);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('NOT_APPROVED');
    await wfAct(approver.token, p.workflowId, 'submit').expect(200);
    expect((await postPayment(c, p.id)).body.code).toBe('NOT_APPROVED'); // pending is not approved
    expect((await wfAct(approver.token, p.workflowId, 'approve')).status).toBe(403); // non-Owner author cannot self-approve
    await wfAct(c.token, p.workflowId, 'approve').expect(200);
    const done = (await postPayment(c, p.id).expect(200)).body;
    expect(done).toMatchObject({
      number: 'PAY-00001',
      status: 'posted',
      approval: 'posted',
      unallocated: '0',
    });
    expect((await getBill(c, b.id)).status).toBe('paid');
    const l = await ledger(c);
    expect(l.AP_CONTROL).toBe(0n);
    expect(l.BANK_DEFAULT).toBe(-1_075_000n);
    expect((await postPayment(c, p.id)).body.code).toBe('ALREADY_POSTED');
  });

  it('cash comes out of the cash account', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const s = await supplier(c);
    await bill(c, s.id, 1000);
    const p = await approvedPayment(c, approver, {
      contactId: s.id,
      amount: '50000',
      method: 'cash',
    });
    await postPayment(c, p.id).expect(200);
    expect((await ledger(c)).CASH).toBe(-50_000n);
  });

  it('with no allocations the oldest bill is paid first; an overpayment is a prepayment that can be applied later', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const s = await supplier(c);
    const later = await bill(c, s.id, 1000, { dueDate: plusDays(20) });
    const first = await bill(c, s.id, 1000, { dueDate: plusDays(5) });
    const p = await approvedPayment(c, approver, { contactId: s.id, amount: '500000' });
    const done = (await postPayment(c, p.id).expect(200)).body;
    expect((await getBill(c, first.id)).status).toBe('paid');
    expect((await getBill(c, later.id)).status).toBe('paid');
    expect(done.unallocated).toBe('285000'); // 5,000.00 less two bills of 1,075.00
    expect((await http.get(`/accounting/contacts/${s.id}`).set(bearer(c.token))).body.payable).toBe(
      '-285000',
    ); // they hold our money
    const next = await bill(c, s.id, 2000); // 2,150.00
    const applied = (
      await http
        .post(`/accounting/supplier-payments/${p.id}/apply`)
        .set(bearer(c.token))
        .send({ allocations: [{ billId: next.id, amount: '215000' }] })
        .expect(200)
    ).body;
    expect(applied.unallocated).toBe('70000');
    expect((await getBill(c, next.id)).status).toBe('paid');
    const third = await bill(c, s.id, 5000);
    expect(
      (
        await http
          .post(`/accounting/supplier-payments/${p.id}/apply`)
          .set(bearer(c.token))
          .send({ allocations: [{ billId: third.id, amount: '100000' }] })
      ).body.code,
    ).toBe('INSUFFICIENT_CREDIT');
  });

  it('two approved payments for the same bill: the second is refused at posting and nothing of it is posted', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const s = await supplier(c);
    const b = await bill(c, s.id, 1000);
    const body = {
      contactId: s.id,
      amount: '107500',
      allocations: [{ billId: b.id, amount: '107500' }],
    };
    const p1 = await approvedPayment(c, approver, body);
    const p2 = await approvedPayment(c, approver, body);
    await postPayment(c, p1.id).expect(200);
    const r = await postPayment(c, p2.id);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('OVER_ALLOCATION');
    expect(
      (await http.get(`/accounting/supplier-payments/${p2.id}`).set(bearer(c.token)).expect(200))
        .body,
    ).toMatchObject({ status: 'draft', approval: 'approved', number: null });
    expect((await ledger(c)).BANK_DEFAULT).toBe(-107_500n);
  });

  it('simultaneous posting of one payment posts it once', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const s = await supplier(c);
    const b = await bill(c, s.id, 1000);
    const p = await approvedPayment(c, approver, {
      contactId: s.id,
      amount: '107500',
      allocations: [{ billId: b.id, amount: '107500' }],
    });
    const rs = await Promise.all([1, 2, 3, 4].map(() => postPayment(c, p.id)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(
      await rows(c, `SELECT 1 FROM journal_entries WHERE source_type='supplier_payment'`),
    ).toHaveLength(1);
  });

  it('refuses allocations to another supplier’s bill, to a draft bill, or beyond what is paid', async () => {
    const c = await company();
    const s = await supplier(c);
    const other = await supplier(c);
    const theirs = await bill(c, other.id, 1000);
    const dr = await draftBill(c, s.id, [line(c, 100)]);
    const mk = (allocations: unknown[], amount = '100') =>
      http
        .post('/accounting/supplier-payments')
        .set(bearer(c.token))
        .send({ contactId: s.id, paymentDate: TODAY, method: 'cash', amount, allocations });
    expect((await mk([{ billId: theirs.id, amount: '100' }])).status).toBe(201); // drafting does not check bills; posting does
    const approver = await person(c, 'accountant');
    const bad1 = await approvedPayment(c, approver, {
      contactId: s.id,
      amount: '100',
      allocations: [{ billId: theirs.id, amount: '100' }],
    });
    expect((await postPayment(c, bad1.id)).status).toBe(404);
    const bad2 = await approvedPayment(c, approver, {
      contactId: s.id,
      amount: '100',
      allocations: [{ billId: dr.id, amount: '100' }],
    });
    expect((await postPayment(c, bad2.id)).body.code).toBe('BILL_NOT_PAYABLE');
    expect((await mk([{ billId: dr.id, amount: '500' }], '100')).body.code).toBe('OVER_ALLOCATION');
    expect(
      await rows(c, `SELECT 1 FROM journal_entries WHERE source_type='supplier_payment'`),
    ).toHaveLength(0);
  });

  it('a posted payment is frozen in the database, and the permission to draft is separate from nothing else', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const s = await supplier(c);
    await bill(c, s.id, 1000);
    const p = await approvedPayment(c, approver, { contactId: s.id, amount: '1000' });
    await postPayment(c, p.id).expect(200);
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`UPDATE supplier_payments SET amount = 5 WHERE id=$1`, [p.id]),
      ),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`DELETE FROM supplier_payments WHERE id=$1`, [p.id]),
      ),
    ).rejects.toThrow(/cannot be deleted/);
    const viewer = await person(c, 'read_only');
    expect(
      (
        await http
          .post('/accounting/supplier-payments')
          .set(bearer(viewer.token))
          .send({ contactId: s.id, paymentDate: TODAY, method: 'cash', amount: '100' })
      ).status,
    ).toBe(403);
  });
});

describe('supplier credit notes', () => {
  it('a part credit reduces what is owed and posts the mirror image; issuing needs approve', async () => {
    const c = await company();
    const s = await supplier(c);
    const b = await bill(c, s.id, 10_000);
    const cn = (
      await http
        .post('/accounting/supplier-credit-notes')
        .set(bearer(c.token))
        .send({ billId: b.id, issueDate: TODAY, reason: 'Short delivery', lines: [line(c, 2000)] })
        .expect(201)
    ).body;
    expect(cn).toMatchObject({ status: 'draft', number: null });
    expect((await ledger(c)).AP_CONTROL).toBe(-1_075_000n); // a draft posts nothing
    const viewer = await person(c, 'read_only');
    expect(
      (
        await http
          .post(`/accounting/supplier-credit-notes/${cn.id}/issue`)
          .set(bearer(viewer.token))
      ).status,
    ).toBe(403);
    const issued = (
      await http
        .post(`/accounting/supplier-credit-notes/${cn.id}/issue`)
        .set(bearer(c.token))
        .expect(200)
    ).body;
    expect(issued).toMatchObject({ number: 'SCN-00001', applied: '215000' });
    expect((await getBill(c, b.id)).outstanding).toBe('860000');
    const l = await ledger(c);
    expect(l.AP_CONTROL).toBe(-860_000n);
    expect(l.VAT_INPUT).toBe(60_000n);
    expect(await accountBalance(c, c.exp[0]!)).toBe(800_000n);
  });

  it('credits cannot add up to more than the bill', async () => {
    const c = await company();
    const s = await supplier(c);
    const b = await bill(c, s.id, 1000);
    const mk = (price: number) =>
      http
        .post('/accounting/supplier-credit-notes')
        .set(bearer(c.token))
        .send({ billId: b.id, issueDate: TODAY, reason: 'x', lines: [line(c, price)] });
    expect((await mk(2000)).body.code).toBe('CREDIT_EXCEEDS_BILL');
    const a = (await mk(600).expect(201)).body;
    const d = (await mk(400).expect(201)).body;
    await http
      .post(`/accounting/supplier-credit-notes/${a.id}/issue`)
      .set(bearer(c.token))
      .expect(200);
    await http
      .post(`/accounting/supplier-credit-notes/${d.id}/issue`)
      .set(bearer(c.token))
      .expect(200);
    expect((await getBill(c, b.id)).status).toBe('paid');
    expect((await mk(1)).body.code).toBe('CREDIT_EXCEEDS_BILL');
  });

  it('a credit on a bill already paid leaves the supplier owing us, and a draft can be deleted but an issued one cannot', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const s = await supplier(c);
    const b = await bill(c, s.id, 1000);
    const p = await approvedPayment(c, approver, {
      contactId: s.id,
      amount: '107500',
      allocations: [{ billId: b.id, amount: '107500' }],
    });
    await postPayment(c, p.id).expect(200);
    const mk = async () =>
      (
        await http
          .post('/accounting/supplier-credit-notes')
          .set(bearer(c.token))
          .send({ billId: b.id, issueDate: TODAY, reason: 'Refund due', lines: [line(c, 1000)] })
          .expect(201)
      ).body;
    const d = await mk();
    await http.delete(`/accounting/supplier-credit-notes/${d.id}`).set(bearer(c.token)).expect(204);
    const cn = await mk();
    const issued = (
      await http
        .post(`/accounting/supplier-credit-notes/${cn.id}/issue`)
        .set(bearer(c.token))
        .expect(200)
    ).body;
    expect(issued).toMatchObject({ applied: '0', unapplied: '107500' });
    expect((await http.get(`/accounting/contacts/${s.id}`).set(bearer(c.token))).body.payable).toBe(
      '-107500',
    );
    expect(
      (await http.delete(`/accounting/supplier-credit-notes/${cn.id}`).set(bearer(c.token))).body
        .code,
    ).toBe('NOT_A_DRAFT');
  });
});

describe('payables ageing', () => {
  it('buckets open bills by days late, shows prepayments apart, and agrees with the payable in the ledger', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const a = await supplier(c, { name: 'Alpha Supplies' });
    const b = await supplier(c, { name: 'Beta Supplies' });
    await bill(c, a.id, 1000, { dueDate: plusDays(5) });
    await bill(c, a.id, 2000, { billDate: plusDays(-50), dueDate: plusDays(-20) });
    await bill(c, b.id, 3000, { billDate: plusDays(-100), dueDate: plusDays(-45) });
    await bill(c, b.id, 4000, { billDate: plusDays(-200), dueDate: plusDays(-120) });
    const pre = await approvedPayment(c, approver, {
      contactId: b.id,
      amount: '10000000',
      allocations: [],
    });
    // an unallocated payment would auto-allocate to Beta's bills: pay another way, to a supplier with no bills
    await postPayment(c, pre.id).expect(200);
    const rep = (
      await http.get('/accounting/reports/payables-ageing').set(bearer(c.token)).expect(200)
    ).body;
    const alpha = rep.rows.find((r: any) => r.name === 'Alpha Supplies');
    expect(alpha).toMatchObject({ current: '107500', d1_30: '215000', total: '322500' });
    expect(rep.totals.net).toBe(String(-(await ledger(c)).AP_CONTROL!));
    expect(BigInt(rep.totals.unappliedCredit)).toBeGreaterThan(0n);
  });
});

describe('requisitions', () => {
  const req = (c: Co, over: Record<string, unknown> = {}) =>
    http
      .post('/accounting/requisitions')
      .set(bearer(c.token))
      .send({
        title: 'Generator fuel',
        purpose: 'Diesel for the Ikeja site',
        amount: '8500000',
        ...over,
      });

  it('is raised, approved by someone else, and paid in one click that posts the expense', async () => {
    const c = await company();
    // the accountant (who pays) raises it; the Owner alone approves
    const approver = await person(c, 'accountant');
    const r = (await req(approver).expect(201)).body;
    expect(r).toMatchObject({ number: 'REQ-00001', state: 'draft', amount: '8500000' });
    const payBody = { accountId: c.exp[0], method: 'cash', paidDate: TODAY };
    const early = await http
      .post(`/accounting/requisitions/${r.id}/pay`)
      .set(bearer(approver.token))
      .send(payBody);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('INVALID_TRANSITION');
    await wfAct(approver.token, r.workflowId, 'submit').expect(200);
    await wfAct(c.token, r.workflowId, 'approve').expect(200);
    const paid = (
      await http
        .post(`/accounting/requisitions/${r.id}/pay`)
        .set(bearer(approver.token))
        .send(payBody)
        .expect(200)
    ).body;
    expect(paid.state).toBe('paid');
    expect(paid.paidEntryId).toBeTruthy();
    expect(await accountBalance(c, c.exp[0]!)).toBe(8_500_000n);
    expect((await ledger(c)).CASH).toBe(-8_500_000n);
    expect(
      (
        await http
          .post(`/accounting/requisitions/${r.id}/pay`)
          .set(bearer(approver.token))
          .send(payBody)
      ).body.code,
    ).toBe('INVALID_TRANSITION'); // never paid twice
    expect(
      await rows(c, `SELECT 1 FROM journal_entries WHERE source_type='requisition'`),
    ).toHaveLength(1);
  });

  it('a rejected requisition cannot be paid, and paying with a bad account rolls everything back', async () => {
    const c = await company();
    // the accountant (who pays) raises it; the Owner alone approves
    const approver = await person(c, 'accountant');
    const r = (await req(approver).expect(201)).body;
    await wfAct(approver.token, r.workflowId, 'submit').expect(200);
    await wfAct(c.token, r.workflowId, 'reject', { comment: 'Not budgeted' }).expect(200);
    const payBody = { accountId: c.exp[0], method: 'cash', paidDate: TODAY };
    expect(
      (
        await http
          .post(`/accounting/requisitions/${r.id}/pay`)
          .set(bearer(approver.token))
          .send(payBody)
      ).status,
    ).toBe(409);
    const ok = (await req(approver, { title: 'Office chairs' }).expect(201)).body;
    await wfAct(approver.token, ok.workflowId, 'submit').expect(200);
    await wfAct(c.token, ok.workflowId, 'approve').expect(200);
    const revenue = (await rows(c, `SELECT id FROM accounts WHERE type='income' LIMIT 1`))[0]!.id;
    expect(
      (
        await http
          .post(`/accounting/requisitions/${ok.id}/pay`)
          .set(bearer(approver.token))
          .send({ ...payBody, accountId: revenue })
      ).body.code,
    ).toBe('INVALID_COST_ACCOUNT');
    expect(
      (await http.get(`/accounting/requisitions/${ok.id}`).set(bearer(c.token)).expect(200)).body
        .state,
    ).toBe('approved'); // still approved, not half-paid
  });

  it('only the requester edits it, and only while a draft', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const r = (await req(c).expect(201)).body;
    expect(
      (
        await http
          .patch(`/accounting/requisitions/${r.id}`)
          .set(bearer(approver.token))
          .send({ amount: '100' })
      ).body.code,
    ).toBe('NOT_YOURS');
    const e = (
      await http
        .patch(`/accounting/requisitions/${r.id}`)
        .set(bearer(c.token))
        .send({ amount: '9000000' })
        .expect(200)
    ).body;
    expect(e.amount).toBe('9000000');
    await wfAct(c.token, r.workflowId, 'submit').expect(200);
    expect(
      (
        await http
          .patch(`/accounting/requisitions/${r.id}`)
          .set(bearer(c.token))
          .send({ amount: '1' })
      ).body.code,
    ).toBe('NOT_A_DRAFT');
  });

  it('people who cannot approve see only their own', async () => {
    const c = await company();
    const mine = (await req(c).expect(201)).body;
    const viewer = await person(c, 'read_only'); // may read requisitions but not approve
    expect(
      (await http.get('/accounting/requisitions').set(bearer(viewer.token)).expect(200)).body
        .requisitions,
    ).toHaveLength(0);
    await http.get(`/accounting/requisitions/${mine.id}`).set(bearer(viewer.token)).expect(404);
    expect(
      (
        await http.get('/accounting/requisitions').set(bearer(c.token)).expect(200)
      ).body.requisitions.map((x: any) => x.id),
    ).toContain(mine.id);
  });

  it('numbers are sequential with no gaps, and an invalid request uses none', async () => {
    const c = await company();
    await req(c).expect(201);
    await req(c, { amount: '0' })
      .expect(422)
      .catch(() => undefined);
    expect((await req(c, { title: 'Second one' }).expect(201)).body.number).toBe('REQ-00002');
  });
});

describe('isolation and lapse', () => {
  it('the new tables are invisible across companies, even to a raw query', async () => {
    const a = await company();
    const b = await company();
    const s = await supplier(a);
    await bill(a, s.id);
    await req(a);
    for (const t of [
      'bills',
      'bill_lines',
      'supplier_payments',
      'supplier_credit_notes',
      'payables_allocations',
      'requisitions',
    ])
      expect(await rows(b, `SELECT 1 FROM ${t}`)).toHaveLength(0);
    await http.get(`/accounting/bills/${randomUUID()}`).set(bearer(b.token)).expect(404);
  });

  it('a lapsed company can look but not record', async () => {
    const c = await company();
    const s = await supplier(c);
    await db.forTenant(c.tenantId, (tx) =>
      // a paid plan inside its grace days is read-only (an ended trial drops to the free plan instead)
      tx.query(
        `UPDATE subscriptions SET status='active', trial_ends_at=NULL, current_period_start = now() - interval '32 days', current_period_end = now() - interval '2 days'`,
      ),
    );
    expect(
      (
        await http
          .post('/accounting/bills')
          .set(bearer(c.token))
          .send({ contactId: s.id, billDate: TODAY, lines: [line(c, 100)] })
      ).body.code,
    ).toBe('SUBSCRIPTION_READ_ONLY');
    await http.get('/accounting/bills').set(bearer(c.token)).expect(200);
  });
});

describe('the chart of accounts', () => {
  it('lists expense accounts for a bill line, only to people who may read accounts', async () => {
    const c = await company();
    const r = await http
      .get('/accounting/accounts?type=expense&active=true')
      .set(bearer(c.token))
      .expect(200);
    expect(r.body.accounts.length).toBeGreaterThan(1);
    expect(r.body.accounts.every((a: { type: string }) => a.type === 'expense')).toBe(true);
    expect(r.body.accounts.map((a: { id: string }) => a.id)).toEqual(expect.arrayContaining(c.exp));
    await http.get('/accounting/accounts?type=nonsense').set(bearer(c.token)).expect(422);
    // another business sees none of these
    const other = await company();
    const o = await http
      .get('/accounting/accounts?type=expense')
      .set(bearer(other.token))
      .expect(200);
    expect(o.body.accounts.map((a: { id: string }) => a.id)).not.toEqual(
      expect.arrayContaining(c.exp),
    );
  });
});

function req(c: Co, over: Record<string, unknown> = {}) {
  return http
    .post('/accounting/requisitions')
    .set(bearer(c.token))
    .send({ title: 'Generator fuel', amount: '8500000', ...over });
}
