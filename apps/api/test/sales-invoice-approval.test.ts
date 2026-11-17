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
}
async function company(): Promise<Co> {
  const email = `sia${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Approval Co',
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

const customer = async (c: Co) =>
  (
    await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: `Customer ${++n}` })
      .expect(201)
  ).body;
const draft = async (c: Co, contactId: string, price = 10_000) =>
  (
    await http
      .post('/accounting/invoices')
      .set(bearer(c.token))
      .send({
        contactId,
        issueDate: TODAY,
        lines: [{ description: 'Consulting', quantity: '1', unitPrice: String(price * 100) }],
      })
      .expect(201)
  ).body;
const act = (c: Co, workflowId: string, action: string, body: Record<string, unknown> = {}) =>
  http.post(`/workflow/instances/${workflowId}/${action}`).set(bearer(c.token)).send(body);
const get = async (c: Co, id: string) =>
  (await http.get(`/accounting/invoices/${id}`).set(bearer(c.token)).expect(200)).body;
/** Approval needs a second person, so a colleague joins first. */
const turnOn = async (c: Co) => {
  await person(c, 'accountant');
  await http
    .put('/workflow/settings/sales_invoice')
    .set(bearer(c.token))
    .send({ enabled: true })
    .expect(204);
};

describe('sales invoice approval', () => {
  it('is off until the company turns it on: invoices are issued directly as before', async () => {
    const c = await company();
    const d = await draft(c, (await customer(c)).id);
    expect(d).toMatchObject({ workflowId: null, approval: null });
    const s = await http.get('/workflow/settings').set(bearer(c.token)).expect(200);
    expect(
      s.body.settings.find((x: { docType: string }) => x.docType === 'sales_invoice'),
    ).toMatchObject({
      enabled: false,
    });
    const done = await http
      .post(`/accounting/invoices/${d.id}/issue`)
      .set(bearer(c.token))
      .expect(200);
    expect(done.body.number).toMatch(/^INV-/);
  });

  it('cannot be switched on in a company of one: nobody else could approve', async () => {
    const c = await company();
    const r = await http
      .put('/workflow/settings/sales_invoice')
      .set(bearer(c.token))
      .send({ enabled: true });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('NEEDS_SECOND_PERSON');
  });

  it('draft, submit, approve: the approval issues the invoice and it is open for payment', async () => {
    const c = await company();
    await turnOn(c);
    const sales = await person(c, 'sales');
    const customerId = (await customer(c)).id;
    const d = await draft(sales, customerId);
    expect(d).toMatchObject({ status: 'draft', approval: 'draft' });
    expect(d.workflowId).toBeTruthy();

    // not issued by hand while unapproved
    const early = await http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(sales.token));
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('APPROVAL_REQUIRED');

    await act(sales, d.workflowId, 'submit').expect(200);
    expect(await get(sales, d.id)).toMatchObject({ approval: 'pending_approval', status: 'draft' });

    // waiting for approval: it cannot be edited under the reviewer's feet
    const edit = await http
      .patch(`/accounting/invoices/${d.id}`)
      .set(bearer(sales.token))
      .send({
        contactId: customerId,
        issueDate: TODAY,
        lines: [{ description: 'Changed', quantity: '1', unitPrice: '100' }],
      });
    expect(edit.body.code).toBe('IN_APPROVAL');

    // the author cannot approve their own, a sales person cannot approve at all
    expect((await act(sales, d.workflowId, 'approve')).status).toBe(403);

    const ok = await act(c, d.workflowId, 'approve', { comment: 'Fine' }).expect(200);
    expect(ok.body.state).toBe('issued');
    const inv = await get(c, d.id);
    expect(inv).toMatchObject({ approval: 'issued', status: 'submitted' });
    expect(inv.number).toMatch(/^INV-/);
    expect(inv.outstanding).toBe('1075000'); // 10,000 plus 7.5% VAT
  });

  it('a reviewer can request corrections; the author edits, resubmits, and it is approved', async () => {
    const c = await company();
    await turnOn(c);
    const sales = await person(c, 'sales');
    const customerId = (await customer(c)).id;
    const d = await draft(sales, customerId);
    await act(sales, d.workflowId, 'submit').expect(200);

    // a reason is required
    expect((await act(c, d.workflowId, 'request_changes')).body.code).toBe('COMMENT_REQUIRED');
    await act(c, d.workflowId, 'request_changes', { comment: 'Wrong quantity' }).expect(200);
    expect(await get(sales, d.id)).toMatchObject({ approval: 'changes_requested' });

    await http
      .patch(`/accounting/invoices/${d.id}`)
      .set(bearer(sales.token))
      .send({
        contactId: customerId,
        issueDate: TODAY,
        lines: [{ description: 'Consulting', quantity: '2', unitPrice: '1000000' }],
      })
      .expect(200);
    await act(sales, d.workflowId, 'submit').expect(200);
    await act(c, d.workflowId, 'approve').expect(200);
    expect((await get(c, d.id)).totals.total).toBe('2150000');
    expect((await get(c, d.id)).number).toMatch(/^INV-/);
  });

  it('a rejection needs a reason, nothing is issued, and the author can reopen it', async () => {
    const c = await company();
    await turnOn(c);
    const sales = await person(c, 'sales');
    const d = await draft(sales, (await customer(c)).id);
    await act(sales, d.workflowId, 'submit').expect(200);
    expect((await act(c, d.workflowId, 'reject')).body.code).toBe('COMMENT_REQUIRED');
    await act(c, d.workflowId, 'reject', { comment: 'Customer cancelled the order' }).expect(200);
    const after = await get(c, d.id);
    expect(after).toMatchObject({ approval: 'rejected', number: null, status: 'draft' });
    expect(
      (await http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(c.token))).status,
    ).toBe(409);
    await act(sales, d.workflowId, 'reopen').expect(200);
    expect(await get(sales, d.id)).toMatchObject({ approval: 'draft' });
  });

  it('nothing reaches the books until the approval: no journal entry for a draft or pending invoice', async () => {
    const c = await company();
    await turnOn(c);
    const d = await draft(c, (await customer(c)).id);
    const owner = await person(c, 'accountant');
    await act(c, d.workflowId, 'submit').expect(200);
    const rows = await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT 1 FROM journal_entries WHERE source_type='sales_invoice' AND source_id=$1`, [
        d.id,
      ]),
    );
    expect(rows.rowCount).toBe(0);
    await act(owner, d.workflowId, 'approve').expect(200); // a different person, so separation of duties holds
    expect((await get(c, d.id)).status).toBe('submitted');
  });

  it('a draft that is deleted takes its approval request with it; an issued invoice cancelled is voided', async () => {
    const c = await company();
    await turnOn(c);
    const sales = await person(c, 'sales');
    const customerId = (await customer(c)).id;
    const d = await draft(sales, customerId);
    await http.delete(`/accounting/invoices/${d.id}`).set(bearer(c.token)).expect(204);
    const inst = await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT state FROM workflow_instances WHERE id=$1`, [d.workflowId]),
    );
    expect(inst.rows[0].state).toBe('cancelled');

    const e = await draft(sales, customerId);
    await act(sales, e.workflowId, 'submit').expect(200);
    await act(c, e.workflowId, 'approve').expect(200);
    await http
      .post(`/accounting/invoices/${e.id}/cancel`)
      .set(bearer(c.token))
      .send({ reason: 'Raised in error' })
      .expect(200);
    expect(await get(c, e.id)).toMatchObject({ status: 'cancelled', approval: 'cancelled' });
  });

  it('only an Owner can turn approval off again', async () => {
    const c = await company();
    await turnOn(c);
    const acct = await person(c, 'accountant');
    const r = await http
      .put('/workflow/settings/sales_invoice')
      .set(bearer(acct.token))
      .send({ enabled: false });
    expect([403]).toContain(r.status);
    await http
      .put('/workflow/settings/sales_invoice')
      .set(bearer(c.token))
      .send({ enabled: false })
      .expect(204);
    // and it is not offered for a workflow where approval is always required
    expect(
      (await http.put('/workflow/settings/journal').set(bearer(c.token)).send({ enabled: false }))
        .body.code,
    ).toBe('NOT_OPTIONAL');
  });
});
