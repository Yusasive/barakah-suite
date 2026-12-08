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
  const email = `bk${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Banking Co',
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
const rows = <T = any>(c: Co, sql: string, args: unknown[] = []) =>
  db.forTenant(c.tenantId, async (tx) => (await tx.query(sql, args)).rows as T[]);
const bal = async (c: Co, accountId: string) =>
  BigInt(
    (
      await rows(
        c,
        `SELECT COALESCE(SUM(debit - credit),0) AS b FROM journal_lines WHERE account_id=$1`,
        [accountId],
      )
    )[0]!.b,
  );
const bankAccount = async (c: Co, over: Record<string, unknown> = {}) =>
  (
    await http
      .post('/accounting/bank-accounts')
      .set(bearer(c.token))
      .send({ name: `GTB ${++n}`, ...over })
      .expect(201)
  ).body;
const customer = async (c: Co) =>
  (
    await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: `Customer ${++n}` })
      .expect(201)
  ).body;
const supplier = async (c: Co) =>
  (
    await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: `Supplier ${++n}`, isSupplier: true, isCustomer: false })
      .expect(201)
  ).body;
const invoice = async (c: Co, contactId: string, price: number) => {
  const d = (
    await http
      .post('/accounting/invoices')
      .set(bearer(c.token))
      .send({
        contactId,
        issueDate: TODAY,
        lines: [{ description: 'Work', quantity: '1', unitPrice: String(price * 100) }],
      })
      .expect(201)
  ).body;
  return (await http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(c.token)).expect(200))
    .body;
};

const receive = (
  c: Co,
  contactId: string,
  kobo: number,
  bankAccountId?: string,
  over: Record<string, unknown> = {},
) =>
  http
    .post('/accounting/receipts')
    .set(bearer(c.token))
    .send({
      contactId,
      receivedDate: TODAY,
      method: 'bank_transfer',
      amount: String(kobo),
      ...(bankAccountId ? { bankAccountId } : {}),
      ...over,
    });
const importRows = (c: Co, accountId: string, rs: Array<[string, string, number]>) =>
  http
    .post(`/accounting/bank-accounts/${accountId}/statements`)
    .set(bearer(c.token))
    .send({
      rows: rs.map(([date, description, amount]) => ({
        date,
        description,
        amount: String(amount),
      })),
    });
const lines = async (c: Co, accountId: string, status?: string) =>
  (
    await http
      .get(
        `/accounting/bank-accounts/${accountId}/statement-lines${status ? `?status=${status}` : ''}`,
      )
      .set(bearer(c.token))
      .expect(200)
  ).body.lines;
const ledgerLines = async (c: Co, accountId: string) =>
  (
    await http
      .get(`/accounting/bank-accounts/${accountId}/ledger-lines`)
      .set(bearer(c.token))
      .expect(200)
  ).body.lines;

describe('bank accounts', () => {
  it('the main bank account exists from the start; others get their own ledger account', async () => {
    const c = await company();
    const list = (await http.get('/accounting/bank-accounts').set(bearer(c.token)).expect(200)).body
      .bankAccounts;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      name: 'Main bank account',
      isDefault: true,
      ledgerBalance: '0',
      ledgerAccount: { code: '1110' },
    });
    const b = await bankAccount(c, {
      name: 'GTBank current',
      bankName: 'GTBank',
      accountNumber: '0123456789',
    });
    expect(b).toMatchObject({
      name: 'GTBank current',
      accountNumber: '******6789',
      isDefault: false,
      ledgerAccount: { code: '1111' },
    });
    expect((await bankAccount(c)).ledgerAccount.code).toBe('1112');
    expect(
      (await http.get('/accounting/bank-accounts').set(bearer(c.token)).expect(200)).body
        .bankAccounts,
    ).toHaveLength(3);
  });

  it('refuses a bad number, a non-bank account of the chart, one already used, and switching off the main account', async () => {
    const c = await company();
    expect(
      (
        await http
          .post('/accounting/bank-accounts')
          .set(bearer(c.token))
          .send({ name: 'Bad', accountNumber: '12ab' })
      ).status,
    ).toBe(422);
    const revenue = (await rows(c, `SELECT id FROM accounts WHERE type='income' LIMIT 1`))[0]!.id;
    expect(
      (
        await http
          .post('/accounting/bank-accounts')
          .set(bearer(c.token))
          .send({ name: 'Rev', ledgerAccountId: revenue })
      ).body.code,
    ).toBe('NOT_A_BANK_ACCOUNT');
    const main = (await http.get('/accounting/bank-accounts').set(bearer(c.token))).body
      .bankAccounts[0];
    expect(
      (
        await http
          .post('/accounting/bank-accounts')
          .set(bearer(c.token))
          .send({ name: 'Dup', ledgerAccountId: main.ledgerAccount.id })
      ).body.code,
    ).toBe('ALREADY_A_BANK_ACCOUNT');
    expect(
      (
        await http
          .patch(`/accounting/bank-accounts/${main.id}`)
          .set(bearer(c.token))
          .send({ isActive: false })
      ).body.code,
    ).toBe('CANNOT_DEACTIVATE_DEFAULT');
    const b = await bankAccount(c);
    expect(
      (
        await http
          .patch(`/accounting/bank-accounts/${b.id}`)
          .set(bearer(c.token))
          .send({ isActive: false })
          .expect(200)
      ).body.isActive,
    ).toBe(false);
  });

  it('needs the right permissions, and is invisible to other companies', async () => {
    const a = await company();
    const other = await company();
    const viewer = await person(a, 'read_only');
    await http.get('/accounting/bank-accounts').set(bearer(viewer.token)).expect(200);
    expect(
      (
        await http
          .post('/accounting/bank-accounts')
          .set(bearer(viewer.token))
          .send({ name: 'Nope' })
      ).status,
    ).toBe(403);
    const b = await bankAccount(a);
    await http.get(`/accounting/bank-accounts/${b.id}`).set(bearer(other.token)).expect(404);
    for (const t of [
      'bank_accounts',
      'bank_statement_lines',
      'bank_statement_imports',
      'bank_reconciliations',
      'transfers',
    ])
      expect(await rows(other, `SELECT 1 FROM ${t}`)).toHaveLength(0);
  });
});

describe('choosing the bank for money in and out', () => {
  it('a receipt goes into the named bank account, not the main one; cash and bad accounts are refused', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const k = await customer(c);
    await invoice(c, k.id, 1000);
    await receive(c, k.id, 107_500, b.id).expect(201);
    expect(await bal(c, b.ledgerAccount.id)).toBe(107_500n);
    const main = (await http.get('/accounting/bank-accounts').set(bearer(c.token))).body
      .bankAccounts[0];
    expect(await bal(c, main.ledgerAccount.id)).toBe(0n);
    expect((await receive(c, k.id, 100, b.id, { method: 'cash' })).body.code).toBe(
      'CASH_HAS_NO_BANK',
    );
    expect((await receive(c, k.id, 100, randomUUID())).status).toBe(404);
    await http
      .patch(`/accounting/bank-accounts/${b.id}`)
      .set(bearer(c.token))
      .send({ isActive: false })
      .expect(200);
    expect((await receive(c, k.id, 100, b.id)).body.code).toBe('BANK_ACCOUNT_INACTIVE');
  });

  it('a quick sale, a supplier payment and a requisition can name their bank too', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const b = await bankAccount(c);
    await http
      .post('/accounting/quick-sales')
      .set(bearer(c.token))
      .send({
        method: 'pos',
        bankAccountId: b.id,
        lines: [{ description: 'Cement', quantity: '1', unitPrice: '100000' }],
      })
      .expect(201);
    expect(await bal(c, b.ledgerAccount.id)).toBe(107_500n);
    const s = await supplier(c);
    const exp = (
      await rows(c, `SELECT id FROM accounts WHERE type='expense' ORDER BY code LIMIT 1`)
    )[0]!.id;
    const bill = (
      await http
        .post('/accounting/bills')
        .set(bearer(c.token))
        .send({
          contactId: s.id,
          billDate: TODAY,
          lines: [
            {
              description: 'Fuel',
              accountId: exp,
              quantity: '1',
              unitPrice: '10000',
              taxRateBp: 0,
            },
          ],
        })
        .expect(201)
    ).body;
    await http.post(`/accounting/bills/${bill.id}/post`).set(bearer(c.token)).expect(200);
    const p = (
      await http
        .post('/accounting/supplier-payments')
        .set(bearer(c.token))
        .send({
          contactId: s.id,
          paymentDate: TODAY,
          method: 'bank_transfer',
          amount: '10000',
          bankAccountId: b.id,
        })
        .expect(201)
    ).body;
    await http
      .post(`/workflow/instances/${p.workflowId}/submit`)
      .set(bearer(c.token))
      .send({})
      .expect(200);
    await http
      .post(`/workflow/instances/${p.workflowId}/approve`)
      .set(bearer(approver.token))
      .send({})
      .expect(200);
    await http.post(`/accounting/supplier-payments/${p.id}/post`).set(bearer(c.token)).expect(200);
    expect(await bal(c, b.ledgerAccount.id)).toBe(107_500n - 10_000n);
    // the payment says which bank it left, here and on the list
    const shown = (
      await http.get(`/accounting/supplier-payments/${p.id}`).set(bearer(c.token)).expect(200)
    ).body;
    expect(shown.bank).toEqual({ id: b.id, name: b.name });
    const listed = (
      await http.get('/accounting/supplier-payments').set(bearer(c.token)).expect(200)
    ).body.payments;
    expect(listed.find((x: { id: string }) => x.id === p.id).bank).toBe(b.name);
    // the accountant raises the requisition; the Owner alone approves it
    const r = (
      await http
        .post('/accounting/requisitions')
        .set(bearer(approver.token))
        .send({ title: 'Office supplies', amount: '5000' })
        .expect(201)
    ).body;
    await http
      .post(`/workflow/instances/${r.workflowId}/submit`)
      .set(bearer(approver.token))
      .send({})
      .expect(200);
    await http
      .post(`/workflow/instances/${r.workflowId}/approve`)
      .set(bearer(c.token))
      .send({})
      .expect(200);
    await http
      .post(`/accounting/requisitions/${r.id}/pay`)
      .set(bearer(approver.token))
      .send({ accountId: exp, method: 'bank_transfer', paidDate: TODAY, bankAccountId: b.id })
      .expect(200);
    expect(await bal(c, b.ledgerAccount.id)).toBe(107_500n - 10_000n - 5_000n);
  });

  it('a supplier payment to an unknown bank account is refused when drafted, not when posted', async () => {
    const c = await company();
    const s = await supplier(c);
    const r = await http.post('/accounting/supplier-payments').set(bearer(c.token)).send({
      contactId: s.id,
      paymentDate: TODAY,
      method: 'bank_transfer',
      amount: '100',
      bankAccountId: randomUUID(),
    });
    expect(r.status).toBe(404);
    expect(await rows(c, `SELECT 1 FROM supplier_payments`)).toHaveLength(0);
  });
});

describe('importing a statement', () => {
  const csv = (extra = '') =>
    [
      'Account: 0123456789,,,,',
      'Date,Narration,Reference,Debit,Credit,Balance',
      `${dmy(TODAY)},POS 123 Lekki,TRX1,"1,500.00",,"98,500.00"`,
      `${dmy(TODAY)},Transfer from Ada,TRX2,,"20,000.00","118,500.00"`,
      extra,
      ',Total,,"1,500.00","20,000.00",',
    ]
      .filter(Boolean)
      .join('\n');

  it('reads a bank CSV, and importing it again adds nothing', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const r1 = (
      await http
        .post(`/accounting/bank-accounts/${b.id}/statements`)
        .set(bearer(c.token))
        .send({ csv: csv(), fileName: 'nov.csv' })
        .expect(201)
    ).body;
    expect(r1).toMatchObject({ linesInFile: 2, added: 2, skipped: 0 });
    const ls = await lines(c, b.id);
    expect(ls.map((l: any) => [l.amount, l.reference]).sort()).toEqual([
      ['-150000', 'TRX1'],
      ['2000000', 'TRX2'],
    ]);
    const r2 = (
      await http
        .post(`/accounting/bank-accounts/${b.id}/statements`)
        .set(bearer(c.token))
        .send({ csv: csv() })
        .expect(201)
    ).body;
    expect(r2).toMatchObject({ added: 0, skipped: 2 });
    expect(await lines(c, b.id)).toHaveLength(2);
  });

  it('an overlapping file adds only the new lines; two identical lines in one file are both kept', async () => {
    const c = await company();
    const b = await bankAccount(c);
    await importRows(c, b.id, [
      [TODAY, 'POS', -50_000],
      [TODAY, 'POS', -50_000],
    ]).expect(201);
    expect(await lines(c, b.id)).toHaveLength(2);
    const r = (
      await importRows(c, b.id, [
        [TODAY, 'POS', -50_000],
        [TODAY, 'POS', -50_000],
        [TODAY, 'POS', -50_000],
      ]).expect(201)
    ).body;
    expect(r).toMatchObject({ added: 1, skipped: 2 });
  });

  it('refuses a file with any bad row, listing them all, and imports nothing', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const bad = [
      'Date,Narration,Debit,Credit',
      `${dmy(TODAY)},fine,10.00,`,
      '31/04/2026,bad date,5.00,',
      `${dmy(TODAY)},both,5.00,5.00`,
    ].join('\n');
    const r = await http
      .post(`/accounting/bank-accounts/${b.id}/statements`)
      .set(bearer(c.token))
      .send({ csv: bad });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('INVALID_STATEMENT');
    expect(r.body.errors.map((e: any) => e.path)).toEqual(['line 3', 'line 4']);
    expect(await lines(c, b.id)).toHaveLength(0);
    expect(await rows(c, `SELECT 1 FROM bank_statement_imports`)).toHaveLength(0);
    expect(
      (
        await http
          .post(`/accounting/bank-accounts/${b.id}/statements`)
          .set(bearer(c.token))
          .send({ csv: 'a,b\n"open' })
      ).body.code,
    ).toBe('INVALID_CSV');
    expect(
      (
        await http
          .post(`/accounting/bank-accounts/${b.id}/statements`)
          .set(bearer(c.token))
          .send({ csv: 'x', rows: [{ date: TODAY, description: 'x', amount: '5' }] })
      ).status,
    ).toBe(422);
    expect(
      (
        await http
          .post(`/accounting/bank-accounts/${b.id}/statements`)
          .set(bearer(c.token))
          .send({})
      ).status,
    ).toBe(422);
  });

  it('the bank’s lines cannot be edited or deleted, even in the database; only the match can change', async () => {
    const c = await company();
    const b = await bankAccount(c);
    await importRows(c, b.id, [[TODAY, 'POS', -50_000]]).expect(201);
    await expect(
      db.forTenant(c.tenantId, (tx) => tx.query(`UPDATE bank_statement_lines SET amount = 1`)),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      db.forTenant(c.tenantId, (tx) => tx.query(`DELETE FROM bank_statement_lines`)),
    ).rejects.toThrow(/cannot be deleted|permission denied/);
  });

  it('needs the permission, and a statement cannot go to another company’s account', async () => {
    const a = await company();
    const o = await company();
    const b = await bankAccount(a);
    const viewer = await person(a, 'read_only');
    expect((await importRows(viewer, b.id, [[TODAY, 'x', 100]])).status).toBe(403);
    expect((await importRows(o, b.id, [[TODAY, 'x', 100]])).status).toBe(404);
  });
});

describe('matching', () => {
  it('suggests the ledger lines of the same amount, best first, and matches one', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const k1 = await customer(c);
    const k2 = await customer(c);
    await invoice(c, k1.id, 1000);
    await invoice(c, k2.id, 1000);
    await receive(c, k1.id, 107_500, b.id).expect(201);
    await receive(c, k2.id, 107_500, b.id).expect(201);
    await importRows(c, b.id, [[TODAY, 'Transfer RCT-00002 from customer', 107_500]]).expect(201);
    const [line] = await lines(c, b.id);
    const sug = (
      await http
        .get(`/accounting/statement-lines/${line.id}/suggestions`)
        .set(bearer(c.token))
        .expect(200)
    ).body.suggestions;
    expect(sug).toHaveLength(2);
    expect(sug[0].memo).toContain('RCT-00002'); // the shared document number ranks first
    const m = (
      await http
        .post(`/accounting/statement-lines/${line.id}/match`)
        .set(bearer(c.token))
        .send({ journalLineId: sug[0].id })
        .expect(200)
    ).body;
    expect(m.matched).toMatchObject({ journalLineId: sug[0].id, booked: false });
    expect(await ledgerLines(c, b.id)).toHaveLength(1);
    expect(
      (await http.get(`/accounting/statement-lines/${line.id}/suggestions`).set(bearer(c.token)))
        .body.line.matched,
    ).toBe(true);
  });

  it('refuses unequal amounts, another account’s ledger line, a line already matched, and a ledger line already taken', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const b2 = await bankAccount(c);
    const k = await customer(c);
    await invoice(c, k.id, 5000);
    await receive(c, k.id, 100_000, b.id).expect(201);
    await receive(c, k.id, 200_000, b2.id).expect(201);
    await importRows(c, b.id, [
      [TODAY, 'one', 100_000],
      [TODAY, 'two', 100_000],
      [TODAY, 'three', 150_000],
    ]).expect(201);
    const ls = await lines(c, b.id);
    const by = (d: string) => ls.find((l: any) => l.description === d);
    const mine = (await ledgerLines(c, b.id))[0];
    const theirs = (await ledgerLines(c, b2.id))[0];
    const match = (lineId: string, journalLineId: string) =>
      http
        .post(`/accounting/statement-lines/${lineId}/match`)
        .set(bearer(c.token))
        .send({ journalLineId });
    expect((await match(by('three').id, mine.id)).body.code).toBe('AMOUNT_MISMATCH');
    expect((await match(by('one').id, theirs.id)).body.code).toBe('NOT_ON_THIS_ACCOUNT');
    await match(by('one').id, mine.id).expect(200);
    expect((await match(by('one').id, mine.id)).body.code).toBe('ALREADY_MATCHED');
    expect((await match(by('two').id, mine.id)).body.code).toBe('LEDGER_LINE_TAKEN');
    expect((await match(by('two').id, randomUUID())).body.code).toBe('NOT_ON_THIS_ACCOUNT');
  });

  it('unmatching frees both sides again', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const k = await customer(c);
    await invoice(c, k.id, 1000);
    await receive(c, k.id, 107_500, b.id).expect(201);
    await importRows(c, b.id, [[TODAY, 'dep', 107_500]]).expect(201);
    await http
      .post(`/accounting/bank-accounts/${b.id}/auto-match`)
      .set(bearer(c.token))
      .send({})
      .expect(200);
    const [l] = await lines(c, b.id, 'matched');
    await http.post(`/accounting/statement-lines/${l.id}/unmatch`).set(bearer(c.token)).expect(200);
    expect(await lines(c, b.id, 'unmatched')).toHaveLength(1);
    expect(await ledgerLines(c, b.id)).toHaveLength(1);
    expect(
      (await http.post(`/accounting/statement-lines/${l.id}/unmatch`).set(bearer(c.token))).body
        .code,
    ).toBe('NOT_MATCHED');
  });

  it('auto-match takes only the unambiguous: a line with two possible partners is left for a person', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const k = await customer(c);
    await invoice(c, k.id, 5000);
    await receive(c, k.id, 100_000, b.id).expect(201);
    await receive(c, k.id, 100_000, b.id).expect(201); // two identical ledger lines
    await receive(c, k.id, 55_000, b.id).expect(201);
    await importRows(c, b.id, [
      [TODAY, 'a', 100_000],
      [TODAY, 'b', 55_000],
    ]).expect(201);
    const r = (
      await http
        .post(`/accounting/bank-accounts/${b.id}/auto-match`)
        .set(bearer(c.token))
        .send({})
        .expect(200)
    ).body;
    expect(r).toEqual({ matched: 1, stillUnmatched: 1 });
    expect((await lines(c, b.id, 'unmatched'))[0].description).toBe('a');
  });

  it('a bank charge missing from the books is booked from the statement and matched at once', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const exp = (
      await rows(c, `SELECT id, code FROM accounts WHERE type='expense' ORDER BY code DESC LIMIT 1`)
    )[0]!;
    await importRows(c, b.id, [
      [TODAY, 'SMS alert charge', -5_250],
      [TODAY, 'Interest', 1_000],
    ]).expect(201);
    const ls = await lines(c, b.id);
    const charge = ls.find((l: any) => l.amount === '-5250');
    const done = (
      await http
        .post(`/accounting/statement-lines/${charge.id}/book`)
        .set(bearer(c.token))
        .send({ accountId: exp.id, memo: 'Bank charges' })
        .expect(200)
    ).body;
    expect(done.matched).toMatchObject({ booked: true, memo: 'Bank charges' });
    expect(await bal(c, b.ledgerAccount.id)).toBe(-5_250n);
    expect(await bal(c, exp.id)).toBe(5_250n);
    expect(
      (
        await http
          .post(`/accounting/statement-lines/${charge.id}/book`)
          .set(bearer(c.token))
          .send({ accountId: exp.id })
      ).body.code,
    ).toBe('ALREADY_MATCHED');
    expect(
      (await http.post(`/accounting/statement-lines/${charge.id}/unmatch`).set(bearer(c.token)))
        .body.code,
    ).toBe('BOOKED_FROM_STATEMENT');
    const income = (await rows(c, `SELECT id FROM accounts WHERE type='income' LIMIT 1`))[0]!.id;
    const interest = ls.find((l: any) => l.amount === '1000');
    await http
      .post(`/accounting/statement-lines/${interest.id}/book`)
      .set(bearer(c.token))
      .send({ accountId: income })
      .expect(200);
    expect(await bal(c, b.ledgerAccount.id)).toBe(-4_250n);
  });

  it('refuses to book against the bank itself, a receivable or payable control account, or an inactive account', async () => {
    const c = await company();
    const b = await bankAccount(c);
    await importRows(c, b.id, [[TODAY, 'x', -100]]).expect(201);
    const [l] = await lines(c, b.id);
    const ar = (await rows(c, `SELECT account_id FROM account_mappings WHERE key='AR_CONTROL'`))[0]!
      .account_id;
    const book = (accountId: string) =>
      http
        .post(`/accounting/statement-lines/${l.id}/book`)
        .set(bearer(c.token))
        .send({ accountId });
    expect((await book(b.ledgerAccount.id)).body.code).toBe('SAME_ACCOUNT');
    expect((await book(ar)).body.code).toBe('CONTROL_ACCOUNT');
    const exp = (await rows(c, `SELECT id FROM accounts WHERE type='expense' LIMIT 1`))[0]!.id;
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(`UPDATE accounts SET is_active=false WHERE id=$1`, [exp]),
    );
    expect((await book(exp)).body.code).toBe('ACCOUNT_INACTIVE');
    expect(await lines(c, b.id, 'matched')).toHaveLength(0);
    const viewer = await person(c, 'read_only');
    expect(
      (
        await http
          .post(`/accounting/statement-lines/${l.id}/book`)
          .set(bearer(viewer.token))
          .send({ accountId: exp })
      ).status,
    ).toBe(403);
  });
});

describe('reconciling', () => {
  async function scenario() {
    const c = await company();
    const approver = await person(c, 'accountant');
    const b = await bankAccount(c);
    const k = await customer(c);
    await invoice(c, k.id, 10_000);
    await receive(c, k.id, 1_075_000, b.id).expect(201);
    await receive(c, k.id, 500_000, b.id).expect(201); // paid on account
    const s = await supplier(c);
    const exp = (
      await rows(c, `SELECT id FROM accounts WHERE type='expense' ORDER BY code LIMIT 1`)
    )[0]!.id;
    const bill = (
      await http
        .post('/accounting/bills')
        .set(bearer(c.token))
        .send({
          contactId: s.id,
          billDate: TODAY,
          lines: [
            {
              description: 'Fuel',
              accountId: exp,
              quantity: '1',
              unitPrice: '200000',
              taxRateBp: 0,
            },
          ],
        })
        .expect(201)
    ).body;
    await http.post(`/accounting/bills/${bill.id}/post`).set(bearer(c.token)).expect(200);
    const p = (
      await http
        .post('/accounting/supplier-payments')
        .set(bearer(c.token))
        .send({
          contactId: s.id,
          paymentDate: TODAY,
          method: 'cheque',
          amount: '200000',
          bankAccountId: b.id,
        })
        .expect(201)
    ).body;
    await http
      .post(`/workflow/instances/${p.workflowId}/submit`)
      .set(bearer(c.token))
      .send({})
      .expect(200);
    await http
      .post(`/workflow/instances/${p.workflowId}/approve`)
      .set(bearer(approver.token))
      .send({})
      .expect(200);
    await http.post(`/accounting/supplier-payments/${p.id}/post`).set(bearer(c.token)).expect(200);
    await importRows(c, b.id, [
      [TODAY, 'Transfer', 1_075_000],
      [TODAY, 'Deposit', 500_000],
      [TODAY, 'Maintenance charge', -30_000],
    ]).expect(201);
    await http
      .post(`/accounting/bank-accounts/${b.id}/auto-match`)
      .set(bearer(c.token))
      .send({})
      .expect(200);
    return { c, b, approver, exp };
  }
  const start = (c: Co, accountId: string, statementBalance: number, asOf = TODAY) =>
    http
      .post(`/accounting/bank-accounts/${accountId}/reconciliations`)
      .set(bearer(c.token))
      .send({ asOf, statementBalance: String(statementBalance) });

  it('shows what is outstanding on each side, and the difference', async () => {
    const { c, b } = await scenario();
    const r = (await start(c, b.id, 1_545_000).expect(201)).body;
    expect(r).toMatchObject({
      status: 'draft',
      matchedLines: 2,
      balanced: true,
      difference: '0',
      ledgerBalance: '1375000',
      adjustedBankBalance: '1345000',
      adjustedBookBalance: '1345000',
    });
    expect(r.outstandingLedger.total).toBe('-200000'); // the cheque not yet presented
    expect(r.unbookedStatement.total).toBe('-30000'); // the charge not yet booked
    expect(r.unbookedStatement.lines[0].description).toBe('Maintenance charge');
  });

  it('cannot be finished while the bank has items the books do not, even if the arithmetic works; booking them lets it finish', async () => {
    const { c, b, approver, exp } = await scenario();
    const r = (await start(c, b.id, 1_545_000).expect(201)).body;
    const fin = await http
      .post(`/accounting/reconciliations/${r.id}/finish`)
      .set(bearer(approver.token));
    expect(fin.status).toBe(409);
    expect(fin.body.code).toBe('UNBOOKED_BANK_ITEMS');
    const charge = (await lines(c, b.id, 'unmatched'))[0];
    await http
      .post(`/accounting/statement-lines/${charge.id}/book`)
      .set(bearer(approver.token))
      .send({ accountId: exp })
      .expect(200);
    const done = (
      await http
        .post(`/accounting/reconciliations/${r.id}/finish`)
        .set(bearer(approver.token))
        .expect(200)
    ).body;
    expect(done).toMatchObject({
      status: 'finished',
      balanced: true,
      difference: '0',
      matchedLines: 3,
    });
    expect(
      (await http.get(`/accounting/bank-accounts/${b.id}`).set(bearer(c.token))).body
        .lastReconciledTo,
    ).toBe(TODAY);
  });

  it('will not finish when the books and the statement disagree, and says by how much', async () => {
    const { c, b, approver, exp } = await scenario();
    const charge = (await lines(c, b.id, 'unmatched'))[0];
    await http
      .post(`/accounting/statement-lines/${charge.id}/book`)
      .set(bearer(approver.token))
      .send({ accountId: exp })
      .expect(200);
    const r = (await start(c, b.id, 1_545_100).expect(201)).body; // the balance was typed 1.00 too high
    expect(r).toMatchObject({ balanced: false, difference: '100' });
    const fin = await http
      .post(`/accounting/reconciliations/${r.id}/finish`)
      .set(bearer(approver.token));
    expect(fin.status).toBe(409);
    expect(fin.body.code).toBe('NOT_BALANCED');
    expect(fin.body.detail ?? fin.body.message ?? JSON.stringify(fin.body)).toContain('100');
    const fixed = (
      await http
        .patch(`/accounting/reconciliations/${r.id}`)
        .set(bearer(c.token))
        .send({ statementBalance: '1545000' })
        .expect(200)
    ).body;
    expect(fixed.balanced).toBe(true);
    await http
      .post(`/accounting/reconciliations/${r.id}/finish`)
      .set(bearer(approver.token))
      .expect(200);
  });

  it('one draft at a time, never in the future, and finishing needs approve', async () => {
    const { c, b } = await scenario();
    const r = (await start(c, b.id, 1_545_000).expect(201)).body;
    expect((await start(c, b.id, 1)).body.code).toBe('DRAFT_EXISTS');
    const tomorrow = lagosDate(new Date(Date.now() + 2 * 86_400_000));
    expect(
      (
        await http
          .patch(`/accounting/reconciliations/${r.id}`)
          .set(bearer(c.token))
          .send({ asOf: tomorrow })
      ).body.code,
    ).toBe('FUTURE_DATE');
    const viewer = await person(c, 'read_only');
    expect(
      (await http.post(`/accounting/reconciliations/${r.id}/finish`).set(bearer(viewer.token)))
        .status,
    ).toBe(403);
    expect(
      (
        await http
          .get(`/accounting/bank-accounts/${b.id}/reconciliations`)
          .set(bearer(c.token))
          .expect(200)
      ).body.reconciliations,
    ).toHaveLength(1);
  });

  it('once finished, its matches are fixed, and it can be reopened only while it is the latest', async () => {
    const { c, b, approver, exp } = await scenario();
    const charge = (await lines(c, b.id, 'unmatched'))[0];
    await http
      .post(`/accounting/statement-lines/${charge.id}/book`)
      .set(bearer(approver.token))
      .send({ accountId: exp })
      .expect(200);
    const r = (await start(c, b.id, 1_545_000).expect(201)).body;
    await http
      .post(`/accounting/reconciliations/${r.id}/finish`)
      .set(bearer(approver.token))
      .expect(200);
    const matched = (await lines(c, b.id, 'matched')).find((l: any) => !l.matched.booked); // not the one booked from the statement
    expect(
      (await http.post(`/accounting/statement-lines/${matched.id}/unmatch`).set(bearer(c.token)))
        .body.code,
    ).toBe('PERIOD_RECONCILED');
    expect((await start(c, b.id, 1, TODAY)).body.code).toBe('ALREADY_RECONCILED');
    expect(
      (
        await http
          .patch(`/accounting/reconciliations/${r.id}`)
          .set(bearer(c.token))
          .send({ note: 'x' })
      ).body.code,
    ).toBe('NOT_A_DRAFT');
    const reopened = (
      await http
        .post(`/accounting/reconciliations/${r.id}/reopen`)
        .set(bearer(approver.token))
        .send({ reason: 'A receipt was wrong' })
        .expect(200)
    ).body;
    expect(reopened).toMatchObject({ status: 'draft', reopenedCount: 1 });
    await http
      .post(`/accounting/statement-lines/${matched.id}/unmatch`)
      .set(bearer(c.token))
      .expect(200);
    expect(
      (await http.post(`/accounting/reconciliations/${r.id}/finish`).set(bearer(approver.token)))
        .status,
    ).toBe(409); // the account no longer balances
  });

  it('an earlier reconciliation cannot be reopened once a later one exists', async () => {
    const { c, b, approver, exp } = await scenario();
    const charge = (await lines(c, b.id, 'unmatched'))[0];
    await http
      .post(`/accounting/statement-lines/${charge.id}/book`)
      .set(bearer(approver.token))
      .send({ accountId: exp })
      .expect(200);
    const yesterday = lagosDate(new Date(Date.now() - 86_400_000));
    // an earlier, empty period reconciles to zero
    const r1 = (
      await start(c, b.id, 0, lagosDate(new Date(Date.now() - 5 * 86_400_000))).expect(201)
    ).body;
    await http
      .post(`/accounting/reconciliations/${r1.id}/finish`)
      .set(bearer(approver.token))
      .expect(200);
    const r2 = (await start(c, b.id, 1_545_000).expect(201)).body;
    await http
      .post(`/accounting/reconciliations/${r2.id}/finish`)
      .set(bearer(approver.token))
      .expect(200);
    expect(
      (
        await http
          .post(`/accounting/reconciliations/${r1.id}/reopen`)
          .set(bearer(approver.token))
          .send({})
      ).body.code,
    ).toBe('NOT_THE_LATEST');
    void yesterday;
  });
});

describe('transfers, cash and bank books', () => {
  const cashId = async (c: Co) =>
    (await rows(c, `SELECT id FROM accounts WHERE subtype='cash' LIMIT 1`))[0]!.id as string;
  const transfer = (c: Co, body: Record<string, unknown>, key?: string) => {
    const r = http.post('/accounting/transfers').set(bearer(c.token));
    if (key) r.set('Idempotency-Key', key);
    return r.send({ date: TODAY, ...body });
  };

  it('moves money between cash and bank as one balanced entry, and the books show it', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const cash = await cashId(c);
    const k = await customer(c);
    await invoice(c, k.id, 10_000);
    await receive(c, k.id, 500_000, undefined, { method: 'cash' }).expect(201); // N5,000 cash on hand
    const t = (
      await transfer(c, {
        fromAccountId: cash,
        toAccountId: b.ledgerAccount.id,
        amount: '300000',
        reference: 'Banked takings',
      }).expect(201)
    ).body;
    expect(t).toMatchObject({ number: 'TRF-00001', amount: '300000', reference: 'Banked takings' });
    expect(await bal(c, cash)).toBe(200_000n);
    expect(await bal(c, b.ledgerAccount.id)).toBe(300_000n);
    expect(
      (
        await rows(
          c,
          `SELECT COALESCE(SUM(debit - credit),0) AS s FROM journal_lines WHERE entry_id=$1`,
          [t.entryId],
        )
      )[0]!.s,
    ).toBe('0');
    const overview = (await http.get('/accounting/cash-and-bank').set(bearer(c.token)).expect(200))
      .body;
    expect(overview.total).toBe('500000');
    expect(overview.accounts.find((x: any) => x.accountId === cash)).toMatchObject({
      kind: 'cash',
      balance: '200000',
    });
    const book = (
      await http
        .get(`/accounting/cash-and-bank/${b.ledgerAccount.id}/book`)
        .set(bearer(c.token))
        .expect(200)
    ).body;
    expect(book).toMatchObject({
      openingBalance: '0',
      totalReceived: '300000',
      totalPaid: '0',
      closingBalance: '300000',
    });
    expect(book.rows).toHaveLength(1);
    expect(book.rows[0]).toMatchObject({ type: 'transfer', received: '300000', balance: '300000' });
    const later = (
      await http
        .get(
          `/accounting/cash-and-bank/${b.ledgerAccount.id}/book?from=${lagosDate(new Date(Date.now() + 86_400_000))}`,
        )
        .set(bearer(c.token))
        .expect(200)
    ).body;
    expect(later).toMatchObject({ openingBalance: '300000', closingBalance: '300000' });
    expect(later.rows).toHaveLength(0);
  });

  it('refuses the same account twice, a non-cash account, an inactive one, and a zero amount', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const cash = await cashId(c);
    const revenue = (await rows(c, `SELECT id FROM accounts WHERE type='income' LIMIT 1`))[0]!.id;
    expect(
      (await transfer(c, { fromAccountId: cash, toAccountId: cash, amount: '100' })).body.code,
    ).toBe('SAME_ACCOUNT');
    expect(
      (await transfer(c, { fromAccountId: cash, toAccountId: revenue, amount: '100' })).body.code,
    ).toBe('NOT_CASH_OR_BANK');
    expect(
      (await transfer(c, { fromAccountId: cash, toAccountId: b.ledgerAccount.id, amount: '0' }))
        .status,
    ).toBe(422);
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(`UPDATE accounts SET is_active=false WHERE id=$1`, [b.ledgerAccount.id]),
    );
    expect(
      (await transfer(c, { fromAccountId: cash, toAccountId: b.ledgerAccount.id, amount: '100' }))
        .body.code,
    ).toBe('ACCOUNT_INACTIVE');
    expect(await rows(c, `SELECT 1 FROM transfers`)).toHaveLength(0);
  });

  it('the same Idempotency-Key is one transfer, even sent together', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const cash = await cashId(c);
    const key = `tr-${randomUUID()}`;
    const rs = await Promise.all(
      [1, 2, 3].map(() =>
        transfer(c, { fromAccountId: cash, toAccountId: b.ledgerAccount.id, amount: '100' }, key),
      ),
    );
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.body.id)).size).toBe(1);
    expect(await rows(c, `SELECT 1 FROM transfers`)).toHaveLength(1);
    expect(await bal(c, b.ledgerAccount.id)).toBe(100n);
  });

  it('needs the permission, is refused in a closed period, and a lapsed company cannot transfer', async () => {
    const c = await company();
    const b = await bankAccount(c);
    const cash = await cashId(c);
    const viewer = await person(c, 'read_only');
    expect(
      (
        await transfer(viewer, {
          fromAccountId: cash,
          toAccountId: b.ledgerAccount.id,
          amount: '100',
        })
      ).status,
    ).toBe(403);
    await db.forTenant(c.tenantId, (tx) => tx.query(`UPDATE fiscal_periods SET status='closed'`));
    expect(
      (await transfer(c, { fromAccountId: cash, toAccountId: b.ledgerAccount.id, amount: '100' }))
        .status,
    ).toBe(409);
    expect(await rows(c, `SELECT 1 FROM transfers`)).toHaveLength(0);
    await db.forTenant(c.tenantId, (tx) =>
      // a paid plan inside its grace days is read-only (an ended trial drops to the free plan instead)
      tx.query(
        `UPDATE subscriptions SET status='active', trial_ends_at=NULL, current_period_start = now() - interval '32 days', current_period_end = now() - interval '2 days'`,
      ),
    );
    expect(
      (await transfer(c, { fromAccountId: cash, toAccountId: b.ledgerAccount.id, amount: '100' }))
        .body.code,
    ).toBe('SUBSCRIPTION_READ_ONLY');
  });
});
