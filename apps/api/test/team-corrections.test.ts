import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { lagosDate } from '../src/accounting/shared.js';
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
const dmy = (iso: string) => iso.split('-').reverse().join('/');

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
  const email = `tc${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Team Corrections Co',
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
    ...c,
    userId,
    token: (await tokens.signAccess({ userId, tenantId: c.tenantId, sessionId: randomUUID() }))
      .token,
  };
}

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const auth = (c: Co) => bearer(c.token);

describe('opening balance on a new bank account', () => {
  it('posts debit bank, credit owner capital, and shows in the account balance', async () => {
    const c = await company();
    const b = (
      await http
        .post('/accounting/bank-accounts')
        .set(auth(c))
        .send({ name: 'GTBank current', openingBalance: '25000000' })
        .expect(201)
    ).body;
    const list = (await http.get('/accounting/bank-accounts').set(auth(c)).expect(200)).body;
    const mine = list.bankAccounts.find((x: any) => x.id === b.id);
    expect(mine.balance ?? mine.ledgerBalance).toBe('25000000');
    const tb = (await http.get('/accounting/reports/trial-balance').set(auth(c)).expect(200)).body;
    expect(tb.balanced).toBe(true);
    expect(tb.lines.find((l: any) => l.code === '3100').credit).toBe('25000000');
  });
  it('refuses a future date', async () => {
    const c = await company();
    await http
      .post('/accounting/bank-accounts')
      .set(auth(c))
      .send({ name: 'Future', openingBalance: '100', openingDate: '2999-01-01' })
      .expect(422);
  });
});

describe('documents attached to records', () => {
  it('adds, lists, downloads and removes a file on a requisition; refuses a program', async () => {
    const c = await company();
    const r = (
      await http
        .post('/accounting/requisitions')
        .set(auth(c))
        .send({ title: 'Generator fuel', amount: '5000000' })
        .expect(201)
    ).body;
    const up = (
      await http
        .post(`/attachments/requisition/${r.id}`)
        .set(auth(c))
        .send({ name: 'quote.pdf', dataBase64: PDF.toString('base64') })
        .expect(201)
    ).body;
    const list = (await http.get(`/attachments/requisition/${r.id}`).set(auth(c)).expect(200)).body;
    expect(list.attachments.map((a: any) => a.fileName)).toEqual(['quote.pdf']);
    const dl = await http.get(`/attachments/requisition/${r.id}/${up.id}`).set(auth(c)).expect(200);
    expect(dl.headers['content-type']).toContain('application/pdf');
    await http
      .post(`/attachments/requisition/${r.id}`)
      .set(auth(c))
      .send({ name: 'run.exe', dataBase64: Buffer.from('MZ....').toString('base64') })
      .expect(422);
    await http.delete(`/attachments/requisition/${r.id}/${up.id}`).set(auth(c)).expect(204);
    expect(
      (await http.get(`/attachments/requisition/${r.id}`).set(auth(c)).expect(200)).body
        .attachments,
    ).toEqual([]);
  });
  it('is closed to other companies and to unknown record types', async () => {
    const a = await company();
    const b = await company();
    const r = (
      await http
        .post('/accounting/requisitions')
        .set(auth(a))
        .send({ title: 'Private one', amount: '100000' })
        .expect(201)
    ).body;
    await http
      .post(`/attachments/requisition/${r.id}`)
      .set(auth(b))
      .send({ name: 'x.pdf', dataBase64: PDF.toString('base64') })
      .expect(404);
    await http.get(`/attachments/payroll_run/${r.id}`).set(auth(a)).expect(404);
  });
});

describe('requisition for an employee', () => {
  it('records who the money is for, and refuses someone from another company', async () => {
    const c = await company();
    const other = await company();
    const emp = (await http.get('/accounting/requisition-employees').set(auth(c)).expect(200)).body
      .employees;
    expect(emp.length).toBeGreaterThan(0);
    const r = (
      await http
        .post('/accounting/requisitions')
        .set(auth(c))
        .send({ title: 'Travel advance', amount: '300000', requestedForId: emp[0].id })
        .expect(201)
    ).body;
    expect(r.employee.id).toBe(emp[0].id);
    await http
      .post('/accounting/requisitions')
      .set(auth(c))
      .send({ title: 'Travel advance', amount: '300000', requestedForId: other.userId })
      .expect(404);
  });

  it('every employee can raise a requisition, and sees only their own', async () => {
    const c = await company();
    for (const role of [
      'sales',
      'hr_officer',
      'payroll_officer',
      'store_officer',
      'project_manager',
    ]) {
      const p = await person(c, role);
      const r = (
        await http
          .post('/accounting/requisitions')
          .set(auth(p))
          .send({ title: `${role} fuel`, amount: '100000' })
          .expect(201)
      ).body;
      const mine = (await http.get('/accounting/requisitions').set(auth(p)).expect(200)).body
        .requisitions;
      expect(mine.map((x: { id: string }) => x.id)).toEqual([r.id]);
      await http.get(`/accounting/requisitions/${r.id}`).set(auth(p)).expect(200);
      // they cannot approve their own, or anyone's
      expect(
        (await http.post(`/workflow/instances/${r.workflowId}/submit`).set(auth(p)).send({}))
          .status,
      ).toBe(200);
      expect(
        (await http.post(`/workflow/instances/${r.workflowId}/approve`).set(auth(p)).send({}))
          .status,
      ).toBe(403);
    }
    // the owner sees them all
    const all = (await http.get('/accounting/requisitions').set(auth(c)).expect(200)).body
      .requisitions;
    expect(all).toHaveLength(5);
  });

  it('only the Owner may choose the employee; everyone else raises their own', async () => {
    const c = await company();
    const acct = await person(c, 'accountant');
    // the Owner sees everyone
    const all = (await http.get('/accounting/requisition-employees').set(auth(c)).expect(200)).body
      .employees;
    expect(all.length).toBeGreaterThan(1);
    // a colleague sees only themselves
    const mine = (await http.get('/accounting/requisition-employees').set(auth(acct)).expect(200))
      .body.employees;
    expect(mine.map((e: { id: string }) => e.id)).toEqual([acct.userId]);
    // and cannot raise one for the Owner, though naming themselves is fine
    const r = await http
      .post('/accounting/requisitions')
      .set(auth(acct))
      .send({ title: 'Fuel', amount: '100000', requestedForId: c.userId });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('OWNER_ONLY');
    await http
      .post('/accounting/requisitions')
      .set(auth(acct))
      .send({ title: 'Fuel', amount: '100000', requestedForId: acct.userId })
      .expect(201);
  });
});

const wfAct = (token: string, wfId: string, action: string, body: Record<string, unknown> = {}) =>
  http.post(`/workflow/instances/${wfId}/${action}`).set(bearer(token)).send(body);

describe('manual journals need approval, and can be reversed', () => {
  async function ids(c: Co) {
    const accts = (await http.get('/accounting/accounts?active=true').set(auth(c)).expect(200)).body
      .accounts;
    const asset = accts.find((a: any) => a.type === 'asset' && a.subtype !== 'header').id;
    const capital = accts.find((a: any) => a.code === '3100').id;
    return { asset, capital };
  }
  const draft = async (c: Co, over: Record<string, unknown> = {}) => {
    const { asset, capital } = await ids(c);
    return http
      .post('/accounting/journals')
      .set(auth(c))
      .send({
        date: TODAY,
        memo: 'Owner puts in cash',
        lines: [
          { accountId: asset, debit: '1000000' },
          { accountId: capital, credit: '1000000' },
        ],
        ...over,
      });
  };
  const inBooks = async (c: Co) =>
    (await http.get('/accounting/reports/trial-balance').set(auth(c)).expect(200)).body.lines.find(
      (l: any) => l.code === '3100',
    );

  it('a draft changes nothing until it is approved by someone else and posted', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const j = (await draft(approver)).body;
    expect(j.state).toBe('draft');
    expect(await inBooks(c)).toBeUndefined();
    await http.post(`/accounting/journals/${j.id}/post`).set(auth(c)).expect(409); // not approved
    await wfAct(approver.token, j.workflowId, 'submit').expect(200);
    await wfAct(approver.token, j.workflowId, 'approve').expect(403); // non-Owner author cannot self-approve
    await http.post(`/accounting/journals/${j.id}/post`).set(auth(c)).expect(409);
    await wfAct(c.token, j.workflowId, 'approve').expect(200);
    const posted = (await http.post(`/accounting/journals/${j.id}/post`).set(auth(c)).expect(200))
      .body;
    expect(posted.entryId).toBeTruthy();
    expect((await inBooks(c)).credit).toBe('1000000');
    await http.post(`/accounting/journals/${j.id}/post`).set(auth(c)).expect(409); // once only
  });

  it('refuses an unbalanced journal, a header account and a future date up front', async () => {
    const c = await company();
    const { asset, capital } = await ids(c);
    expect(
      (
        await draft(c, {
          lines: [
            { accountId: asset, debit: '1000000' },
            { accountId: capital, credit: '900000' },
          ],
        })
      ).status,
    ).toBe(422);
    expect((await draft(c, { date: '2999-01-01' })).status).toBe(422);
    const header = (
      await http.get('/accounting/accounts?active=true').set(auth(c))
    ).body.accounts.find((a: any) => a.subtype === 'header');
    expect(
      (
        await draft(c, {
          lines: [
            { accountId: header.id, debit: '100' },
            { accountId: capital, credit: '100' },
          ],
        })
      ).status,
    ).toBe(422);
  });

  it('only the author edits a draft', async () => {
    const c = await company();
    const other = await person(c, 'accountant');
    const j = (await draft(c)).body;
    const { asset, capital } = await ids(c);
    const edit = {
      date: TODAY,
      memo: 'Changed memo',
      lines: [
        { accountId: asset, debit: '500' },
        { accountId: capital, credit: '500' },
      ],
    };
    await http.patch(`/accounting/journals/${j.id}`).set(auth(other)).send(edit).expect(403);
    const ok = (
      await http.patch(`/accounting/journals/${j.id}`).set(auth(c)).send(edit).expect(200)
    ).body;
    expect(ok.memo).toBe('Changed memo');
    expect(ok.total).toBe('500');
  });

  it('a posted manual journal is reversed through the same approval, once', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const j = (await draft(c)).body;
    await wfAct(c.token, j.workflowId, 'submit').expect(200);
    await wfAct(approver.token, j.workflowId, 'approve').expect(200);
    const posted = (await http.post(`/accounting/journals/${j.id}/post`).set(auth(c)).expect(200))
      .body;
    const entry = (
      await http.get(`/accounting/journal-entries/${posted.entryId}`).set(auth(c)).expect(200)
    ).body;
    expect(entry.reversible).toBe(true);

    const rev = (
      await http
        .post(`/accounting/journal-entries/${posted.entryId}/reverse`)
        .set(auth(c))
        .send({ reason: 'Wrong account' })
        .expect(201)
    ).body;
    expect(rev.reverses.id).toBe(posted.entryId);
    expect(rev.lines.find((l: any) => l.debit !== '0' && l.code === '3100')).toBeTruthy(); // mirrored
    await http
      .post(`/accounting/journal-entries/${posted.entryId}/reverse`)
      .set(auth(c))
      .send({ reason: 'Again' })
      .expect(409); // one is already waiting
    await http.post(`/accounting/journals/${rev.id}/post`).set(auth(c)).expect(409);
    await wfAct(c.token, rev.workflowId, 'submit').expect(200);
    await wfAct(approver.token, rev.workflowId, 'approve').expect(200);
    await http.post(`/accounting/journals/${rev.id}/post`).set(auth(c)).expect(200);
    expect(await inBooks(c)).toBeUndefined(); // cancelled out to nothing
    const after = (await http.get(`/accounting/journal-entries/${posted.entryId}`).set(auth(c)))
      .body;
    expect(after.reversible).toBe(false);
    expect(after.reversedBy).toBeTruthy();
  });

  it('documents cannot be reversed from here', async () => {
    const c = await company();
    await http
      .post('/accounting/bank-accounts')
      .set(auth(c))
      .send({ name: 'Opening', openingBalance: '100000' })
      .expect(201);
    const list = (await http.get('/accounting/journal-entries?search=Opening').set(auth(c))).body;
    await http
      .post(`/accounting/journal-entries/${list.entries[0].id}/reverse`)
      .set(auth(c))
      .send({ reason: 'Nope' })
      .expect(409);
  });
});

describe('sales analytics', () => {
  it('works out profit as sale price minus the item cost: sold at 5,000, cost 3,000, profit 2,000', async () => {
    const c = await company();
    await http
      .post('/accounting/items')
      .set(auth(c))
      .send({ name: 'Rice 50kg', unitPrice: '500000', costPrice: '300000', taxRateBp: 0 })
      .expect(201);
    await http
      .post('/accounting/items')
      .set(auth(c))
      .send({ name: 'Slow thing', unitPrice: '100000', costPrice: '40000', taxRateBp: 0 })
      .expect(201);
    for (const [name, qty, price] of [
      ['Rice 50kg', '1', '500000'],
      ['Slow thing', '1', '100000'],
    ] as const)
      await http
        .post('/accounting/quick-sales')
        .set(auth(c))
        .send({
          method: 'cash',
          lines: [{ description: name, quantity: qty, unitPrice: price, taxRateBp: 0 }],
        })
        .expect(201);
    await http
      .post('/accounting/quick-sales')
      .set(auth(c))
      .send({
        method: 'cash',
        lines: [{ description: 'Rice 50kg', quantity: '1', unitPrice: '500000', taxRateBp: 0 }],
      })
      .expect(201);
    const r = (await http.get('/accounting/reports/sales-analytics').set(auth(c)).expect(200)).body;
    expect(r.totals.sales).toBe('1100000');
    expect(r.totals.cost).toBe('640000');
    expect(r.totals.grossProfit).toBe('460000');
    expect(r.best[0].item).toBe('Rice 50kg');
    expect(r.best[0].quantityMilli).toBe('2000');
    expect(r.worst[0].item).toBe('Slow thing');

    const sheet = (await http.get('/accounting/quick-sales/sheet').set(auth(c)).expect(200)).body;
    expect(sheet.count).toBe(3);
    expect(sheet.total).toBe('1100000');
    const pdf = await http
      .get('/accounting/quick-sales/sheet?format=pdf')
      .set(auth(c))
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      })
      .expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('links a line to its item by id (a renamed description still gets the cost) and nets off credit notes', async () => {
    const c = await company();
    const item = (
      await http
        .post('/accounting/items')
        .set(auth(c))
        .send({ name: 'Cement', unitPrice: '500000', costPrice: '300000', taxRateBp: 0 })
        .expect(201)
    ).body;
    const cust = (
      await http.post('/accounting/contacts').set(auth(c)).send({ name: 'Buyer Ltd' }).expect(201)
    ).body;
    const inv = (
      await http
        .post('/accounting/invoices')
        .set(auth(c))
        .send({
          contactId: cust.id,
          issueDate: TODAY,
          lines: [
            {
              description: 'Cement (special order)',
              quantity: '2',
              unitPrice: '500000',
              taxRateBp: 0,
              itemId: item.id,
            },
          ],
        })
        .expect(201)
    ).body;
    await http.post(`/accounting/invoices/${inv.id}/issue`).set(auth(c)).expect(200);
    const before = (await http.get('/accounting/reports/sales-analytics').set(auth(c)).expect(200))
      .body;
    expect(before.totals.cost).toBe('600000'); // 2 x 3,000 although the name does not match
    expect(before.totals.grossProfit).toBe('400000');

    const cn = (
      await http
        .post('/accounting/credit-notes')
        .set(auth(c))
        .send({
          invoiceId: inv.id,
          issueDate: TODAY,
          reason: 'Damaged bag',
          lines: [
            {
              description: 'Cement (special order)',
              quantity: '1',
              unitPrice: '100000',
              taxRateBp: 0,
            },
          ],
        })
        .expect(201)
    ).body;
    await http.post(`/accounting/credit-notes/${cn.id}/issue`).set(auth(c)).expect(200);
    const after = (await http.get('/accounting/reports/sales-analytics').set(auth(c)).expect(200))
      .body;
    expect(after.totals.creditNotes).toBe('100000');
    expect(after.totals.sales).toBe('900000');
    expect(after.totals.grossProfit).toBe('300000');
  });
});
