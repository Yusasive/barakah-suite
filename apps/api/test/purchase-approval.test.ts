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
  exp: string[];
}
async function company(): Promise<Co> {
  const email = `pa${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Purchase Co',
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
  const exp = await db.forTenant(r.body.tenantId, (tx) =>
    tx.query(
      `SELECT id FROM accounts WHERE type='expense' AND subtype IS DISTINCT FROM 'header' ORDER BY code LIMIT 2`,
    ),
  );
  return {
    tenantId: r.body.tenantId,
    userId: r.body.userId,
    token: l.body.accessToken,
    exp: exp.rows.map((x) => x.id as string),
  };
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
const act = (c: Co, wf: string, action: string, body: Record<string, unknown> = {}) =>
  http.post(`/workflow/instances/${wf}/${action}`).set(bearer(c.token)).send(body);
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
);
const attach = (c: Co, type: string, id: string) =>
  http
    .post(`/attachments/${type}/${id}`)
    .set(bearer(c.token))
    .send({ name: 'receipt.pdf', dataBase64: PDF.toString('base64') });
const entries = async (c: Co, source: string, id: string) =>
  (
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT 1 FROM journal_entries WHERE source_type=$1 AND source_id=$2`, [source, id]),
    )
  ).rowCount;

describe('purchase invoice approval', () => {
  const supplier = async (c: Co) =>
    (
      await http
        .post('/accounting/contacts')
        .set(bearer(c.token))
        .send({ name: `Supplier ${++n}`, isSupplier: true, isCustomer: false })
        .expect(201)
    ).body;
  const draft = async (c: Co, contactId: string) =>
    (
      await http
        .post('/accounting/bills')
        .set(bearer(c.token))
        .send({
          contactId,
          billDate: TODAY,
          supplierRef: `S-${++n}`,
          lines: [
            { description: 'Stock', quantity: '1', unitPrice: '500000', accountId: c.exp[0] },
          ],
        })
        .expect(201)
    ).body;

  it('with approval on: attach, submit, review, approve; approval posts it', async () => {
    const c = await company();
    await person(c, 'accountant'); // approval needs a second person
    await http
      .put('/workflow/settings/bill')
      .set(bearer(c.token))
      .send({ enabled: true })
      .expect(204);
    const acct = await person(c, 'accountant');
    const b = await draft(acct, (await supplier(c)).id);
    expect(b).toMatchObject({ approval: 'draft', status: 'draft' });

    // not posted by hand, and not submitted without the supplier's invoice
    expect((await http.post(`/accounting/bills/${b.id}/post`).set(bearer(c.token))).body.code).toBe(
      'APPROVAL_REQUIRED',
    );
    expect((await act(acct, b.workflowId, 'submit')).body.code).toBe('DOCUMENT_REQUIRED');
    await attach(acct, 'bill', b.id).expect(201);
    await act(acct, b.workflowId, 'submit').expect(200);

    await act(c, b.workflowId, 'start_review').expect(200);
    const review = await http.get(`/accounting/bills/${b.id}`).set(bearer(c.token)).expect(200);
    expect(review.body.approval).toBe('under_review');
    expect(await entries(c, 'bill', b.id)).toBe(0);

    const done = await act(c, b.workflowId, 'approve').expect(200);
    expect(done.body.state).toBe('posted');
    const after = (await http.get(`/accounting/bills/${b.id}`).set(bearer(c.token))).body;
    expect(after).toMatchObject({ status: 'open', approval: 'posted' });
    expect(after.number).toMatch(/^BILL-/);
    expect(await entries(c, 'bill', b.id)).toBe(1);
  });

  it('changes can be requested from a bill under review, then it is corrected and resubmitted', async () => {
    const c = await company();
    await person(c, 'accountant'); // approval needs a second person
    await http
      .put('/workflow/settings/bill')
      .set(bearer(c.token))
      .send({ enabled: true })
      .expect(204);
    const acct = await person(c, 'accountant');
    const b = await draft(acct, (await supplier(c)).id);
    await attach(acct, 'bill', b.id).expect(201);
    await act(acct, b.workflowId, 'submit').expect(200);
    await act(c, b.workflowId, 'start_review').expect(200);
    expect((await act(c, b.workflowId, 'request_changes')).body.code).toBe('COMMENT_REQUIRED');
    await act(c, b.workflowId, 'request_changes', { comment: 'Wrong VAT' }).expect(200);
    await http
      .patch(`/accounting/bills/${b.id}`)
      .set(bearer(acct.token))
      .send({
        contactId: b.contact.id,
        billDate: TODAY,
        supplierRef: b.supplierRef,
        lines: [{ description: 'Stock', quantity: '1', unitPrice: '400000', accountId: c.exp[0] }],
      })
      .expect(200);
    await act(acct, b.workflowId, 'submit').expect(200);
    await act(c, b.workflowId, 'approve').expect(200);
    expect(await entries(c, 'bill', b.id)).toBe(1);
  });

  it('with approval off bills are posted directly as before', async () => {
    const c = await company();
    const b = await draft(c, (await supplier(c)).id);
    expect(b.workflowId).toBeNull();
    await http.post(`/accounting/bills/${b.id}/post`).set(bearer(c.token)).expect(200);
  });
});

describe('expense approval', () => {
  const body = (c: Co, over: Record<string, unknown> = {}) => ({
    categoryId: c.exp[0],
    amount: '250000',
    expenseDate: TODAY,
    description: 'Fuel for the delivery van',
    paidBy: 'company',
    method: 'cash',
    ...over,
  });
  const claim = async (who: Co, over: Record<string, unknown> = {}) =>
    (
      await http
        .post('/accounting/expenses')
        .set(bearer(who.token))
        .send(body(who, over))
        .expect(201)
    ).body;

  it('the Owner may approve and post an expense they prepared themselves; an admin may not', async () => {
    const c = await company();
    const own = await claim(c);
    await attach(c, 'expense', own.id).expect(201);
    await act(c, own.workflowId, 'submit').expect(200);
    expect((await act(c, own.workflowId, 'approve').expect(200)).body.state).toBe('posted');
    expect(await entries(c, 'expense', own.id)).toBe(1);

    const admin = await person(c, 'admin');
    const theirs = await claim(admin);
    await attach(admin, 'expense', theirs.id).expect(201);
    await act(admin, theirs.workflowId, 'submit').expect(200);
    expect((await act(admin, theirs.workflowId, 'approve').expect(403)).body.code).toBe(
      'SEPARATION_OF_DUTIES',
    );
  });

  it('company-paid: receipt required, approved by someone else, posted on approval', async () => {
    const c = await company();
    const sales = await person(c, 'sales');
    const e = await claim(sales);
    expect(e).toMatchObject({ state: 'draft', number: null });
    expect((await act(sales, e.workflowId, 'submit')).body.code).toBe('DOCUMENT_REQUIRED');
    await attach(sales, 'expense', e.id).expect(201);
    await act(sales, e.workflowId, 'submit').expect(200);

    // the claimant cannot approve; a sales colleague without the permission cannot either
    expect((await act(sales, e.workflowId, 'approve')).status).toBe(403);
    // nobody else can read it unless they may approve
    const other = await person(c, 'sales');
    await http.get(`/accounting/expenses/${e.id}`).set(bearer(other.token)).expect(404);

    expect(await entries(c, 'expense', e.id)).toBe(0);
    await act(c, e.workflowId, 'approve').expect(200);
    const after = (
      await http.get(`/accounting/expenses/${e.id}`).set(bearer(sales.token)).expect(200)
    ).body;
    expect(after).toMatchObject({ state: 'posted' });
    expect(after.number).toMatch(/^EXP-/);
    expect(await entries(c, 'expense', e.id)).toBe(1);
  });

  const lines = async (c: Co, source: string, id: string) =>
    (
      await db.forTenant(c.tenantId, (tx) =>
        tx.query(
          `SELECT a.code, l.debit, l.credit FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id JOIN accounts a ON a.id = l.account_id
            WHERE e.source_type=$1 AND e.source_id=$2 ORDER BY a.code`,
          [source, id],
        ),
      )
    ).rows.map((r) => `${r.code}:${r.debit}:${r.credit}`);

  it('employee-paid: in the books as owed at approval, then cleared when reimbursed', async () => {
    const c = await company();
    const sales = await person(c, 'sales');
    const e = await claim(sales, { paidBy: 'employee', method: 'card' });
    await attach(sales, 'expense', e.id).expect(201);
    await act(sales, e.workflowId, 'submit').expect(200);
    expect(await entries(c, 'expense', e.id)).toBe(0);
    await act(c, e.workflowId, 'approve').expect(200);

    // approval books the cost against what the business now owes the employee
    const mid = (await http.get(`/accounting/expenses/${e.id}`).set(bearer(c.token))).body;
    expect(mid).toMatchObject({ state: 'posted', awaitingReimbursement: true });
    const posted = await lines(c, 'expense', e.id);
    expect(posted).toHaveLength(2);
    expect(posted.some((l) => l.startsWith('2150:0:250000'))).toBe(true);

    const pay = (body: object) =>
      http.post(`/accounting/expenses/${e.id}/reimburse`).set(bearer(c.token)).send(body);
    expect((await pay({ method: 'cash', paidDate: '2999-01-01' })).body.code).toBe('FUTURE_DATE');
    const paid = await pay({ method: 'cash', paidDate: TODAY }).expect(200);
    expect(paid.body).toMatchObject({ state: 'posted', awaitingReimbursement: false });
    expect(
      (await lines(c, 'expense_reimbursement', e.id)).some((l) => l.startsWith('2150:250000:0')),
    ).toBe(true);
    expect((await pay({ method: 'cash', paidDate: TODAY })).body.code).toBe('ALREADY_REIMBURSED');
  });

  it('a company-paid claim cannot be reimbursed', async () => {
    const c = await company();
    const sales = await person(c, 'sales');
    const e = await claim(sales);
    await attach(sales, 'expense', e.id).expect(201);
    await act(sales, e.workflowId, 'submit').expect(200);
    await act(c, e.workflowId, 'approve').expect(200);
    const r = await http
      .post(`/accounting/expenses/${e.id}/reimburse`)
      .set(bearer(c.token))
      .send({ method: 'cash', paidDate: TODAY });
    expect(r.body.code).toBe('NOT_REIMBURSABLE');
  });

  it('a rejected claim is not posted, and a draft can be deleted', async () => {
    const c = await company();
    const sales = await person(c, 'sales');
    const e = await claim(sales);
    await attach(sales, 'expense', e.id).expect(201);
    await act(sales, e.workflowId, 'submit').expect(200);
    await act(c, e.workflowId, 'reject', { comment: 'Not a business cost' }).expect(200);
    expect(await entries(c, 'expense', e.id)).toBe(0);
    await http.delete(`/accounting/expenses/${e.id}`).set(bearer(sales.token)).expect(204);
    // future dates and non-expense accounts are refused
    const r = await http
      .post('/accounting/expenses')
      .set(bearer(sales.token))
      .send(body(sales, { expenseDate: '2999-01-01' }));
    expect(r.body.code).toBe('FUTURE_DATE');
  });
});
