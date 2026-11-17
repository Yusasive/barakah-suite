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
  token: string;
}
async function company(): Promise<Co> {
  const email = `coa${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Chart Co',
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
  return { tenantId: r.body.tenantId, token: l.body.accessToken };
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
    token: (await tokens.signAccess({ userId, tenantId: c.tenantId, sessionId: randomUUID() }))
      .token,
  };
}
const tree = async (c: Co) =>
  (await http.get('/accounting/chart').set(bearer(c.token)).expect(200)).body.accounts as Array<
    Record<string, any>
  >;
const byCode = async (c: Co, code: string) => (await tree(c)).find((a) => a.code === code)!;
const add = (c: Co, body: Record<string, unknown>) =>
  http.post('/accounting/accounts').set(bearer(c.token)).send(body);

describe('chart of accounts', () => {
  it('groups accounts under parents, and totals them', async () => {
    const c = await company();
    const assets = await byCode(c, '1000');
    const group = (
      await add(c, {
        code: '1105',
        name: 'Cash and equivalents',
        type: 'asset',
        parentId: assets.id,
        isGroup: true,
      }).expect(201)
    ).body.id;
    await add(c, { code: '1106', name: 'Petty cash tin', type: 'asset', parentId: group }).expect(
      201,
    );
    const t = await tree(c);
    expect(t.find((a) => a.code === '1105')).toMatchObject({ parentId: assets.id, isGroup: true });
    expect(t.find((a) => a.code === '1106')).toMatchObject({ parentId: group, isGroup: false });
  });

  it('refuses a duplicate code, a leaf as parent, a parent of another kind, and a cycle', async () => {
    const c = await company();
    const assets = await byCode(c, '1000');
    const cash = await byCode(c, '1100');
    expect((await add(c, { code: '1100', name: 'Again', type: 'asset' })).body.code).toBe(
      'CODE_TAKEN',
    );
    expect(
      (await add(c, { code: '1190', name: 'Under cash', type: 'asset', parentId: cash.id })).body
        .code,
    ).toBe('PARENT_NOT_A_GROUP');
    expect(
      (await add(c, { code: '1191', name: 'Wrong kind', type: 'income', parentId: assets.id })).body
        .code,
    ).toBe('PARENT_TYPE_MISMATCH');
    const g1 = (
      await add(c, {
        code: '1120',
        name: 'G1',
        type: 'asset',
        parentId: assets.id,
        isGroup: true,
      }).expect(201)
    ).body.id;
    const g2 = (
      await add(c, { code: '1121', name: 'G2', type: 'asset', parentId: g1, isGroup: true }).expect(
        201,
      )
    ).body.id;
    const r = await http
      .patch(`/accounting/accounts/${g1}`)
      .set(bearer(c.token))
      .send({ parentId: g2 });
    expect(r.body.code).toBe('PARENT_CYCLE');
  });

  it('edits names freely, but not the code of an account that has been posted to or the system uses', async () => {
    const c = await company();
    const cash = await byCode(c, '1100');
    expect(cash.isMapped).toBe(true);
    await http
      .patch(`/accounting/accounts/${cash.id}`)
      .set(bearer(c.token))
      .send({ name: 'Cash in hand' })
      .expect(204);
    expect((await byCode(c, '1100')).name).toBe('Cash in hand');
    const r = await http
      .patch(`/accounting/accounts/${cash.id}`)
      .set(bearer(c.token))
      .send({ code: '1101' });
    expect(r.body.code).toBe('CODE_LOCKED');
    const fresh = (await add(c, { code: '6990', name: 'Misc', type: 'expense' }).expect(201)).body
      .id;
    await http
      .patch(`/accounting/accounts/${fresh}`)
      .set(bearer(c.token))
      .send({ code: '6991' })
      .expect(204);
  });

  it('deactivates only what is safe to, and reactivates', async () => {
    const c = await company();
    const cash = await byCode(c, '1100');
    expect(
      (await http.post(`/accounting/accounts/${cash.id}/deactivate`).set(bearer(c.token))).body
        .code,
    ).toBe('SYSTEM_ACCOUNT');
    const id = (await add(c, { code: '6990', name: 'Misc', type: 'expense' }).expect(201)).body.id;
    // a journal, approved by someone else, gives it a balance
    const j = (
      await http
        .post('/accounting/journals')
        .set(bearer(c.token))
        .send({
          date: TODAY,
          memo: 'Opening misc',
          lines: [
            { accountId: id, debit: '5000' },
            { accountId: cash.id, credit: '5000' },
          ],
        })
        .expect(201)
    ).body;
    const acct = await person(c, 'accountant');
    await http
      .post(`/workflow/instances/${j.workflowId}/submit`)
      .set(bearer(c.token))
      .send({})
      .expect(200);
    await http
      .post(`/workflow/instances/${j.workflowId}/approve`)
      .set(bearer(acct.token))
      .send({})
      .expect(200);
    await http.post(`/accounting/journals/${j.id}/post`).set(bearer(c.token)).expect(200);
    const t = await byCode(c, '6990');
    expect(t.balance).toBe('5000'); // an expense grows with a debit
    expect((await byCode(c, '1100')).balance).toBe('-5000');
    expect(
      (await http.post(`/accounting/accounts/${id}/deactivate`).set(bearer(c.token))).body.code,
    ).toBe('HAS_BALANCE');

    const empty = (await add(c, { code: '6991', name: 'Unused', type: 'expense' }).expect(201)).body
      .id;
    await http.post(`/accounting/accounts/${empty}/deactivate`).set(bearer(c.token)).expect(204);
    expect((await byCode(c, '6991')).isActive).toBe(false);
    await http.post(`/accounting/accounts/${empty}/reactivate`).set(bearer(c.token)).expect(204);
    expect((await byCode(c, '6991')).isActive).toBe(true);
  });

  it('exports the chart and imports a file, parents first, skipping codes already in use', async () => {
    const c = await company();
    const csv = (await http.get('/accounting/chart/export').set(bearer(c.token)).expect(200))
      .text as string;
    expect(csv.split('\r\n')[0]).toBe('Code,Name,Type,Parent code,Group,Active');
    expect(csv).toContain('1100,Cash on hand,asset,1000,no,yes');

    const file = [
      'Code,Name,Type,Parent code,Group',
      '1112,Bank accounts,asset,1111,yes', // its parent comes later in the file
      '1111,Cash and cash equivalents,asset,1000,yes',
      '1113,Zenith current,asset,1112,no',
      '1100,Duplicate of cash,asset,,no',
      '9999,Bad kind,gadget,,no',
      '1114,Orphan,asset,7777,no',
    ].join('\n');
    const preview = (
      await http
        .post('/accounting/chart/import')
        .set(bearer(c.token))
        .send({ csv: file, commit: false })
        .expect(200)
    ).body;
    expect(preview.summary).toEqual({ ok: 3, invalid: 2, duplicate: 1 });
    expect((await tree(c)).some((a) => a.code === '1111')).toBe(false); // nothing saved yet
    await http
      .post('/accounting/chart/import')
      .set(bearer(c.token))
      .send({ csv: file, commit: true })
      .expect(200);
    const t = await tree(c);
    const g = t.find((a) => a.code === '1111')!;
    const b = t.find((a) => a.code === '1112')!;
    expect(b.parentId).toBe(g.id);
    expect(t.find((a) => a.code === '1113')!.parentId).toBe(b.id);
  });

  it('reads the template with Parent ID and indented names, using indentation when the id means nothing here', async () => {
    const c = await company();
    const file = [
      'Code,Name,Type,Group,Parent ID',
      '"B-001","Banks","asset","Yes",""',
      '"B-001A","  Access Banks","asset","Yes","6805"',
      '"B-001-1","    Access Bank (USD)","asset","No","6806"',
      '"001","Gt bank","asset","No",""',
      '"5000x","Operating","expense","Yes",""',
      '"0099","  Office Supplies","expense","No","294"',
    ].join('\n');
    const r = (
      await http
        .post('/accounting/chart/import')
        .set(bearer(c.token))
        .send({ csv: file, commit: true })
        .expect(200)
    ).body;
    expect(r.summary).toEqual({ ok: 6, invalid: 0, duplicate: 0 });
    const t = await tree(c);
    const id = (code: string) => t.find((a) => a.code === code)!;
    expect(id('B-001A').parentId).toBe(id('B-001').id);
    expect(id('B-001-1').parentId).toBe(id('B-001A').id);
    expect(id('0099').parentId).toBe(id('5000x').id);
    expect(id('001').parentId).toBeNull();
    expect(id('B-001A').name).toBe('Access Banks');
  });

  it('lists the bank accounts for a payment to anyone who records payments', async () => {
    const c = await company();
    const sales = await person(c, 'sales');
    await http
      .post('/accounting/bank-accounts')
      .set(bearer(c.token))
      .send({ name: 'GTBank current', bankName: 'GTBank', accountNumber: '0123456789' })
      .expect(201);
    const r = (
      await http.get('/accounting/bank-account-options').set(bearer(sales.token)).expect(200)
    ).body.bankAccounts;
    expect(r.map((b: { name: string }) => b.name)).toContain('GTBank current');
    expect(r[0].isDefault).toBe(true);
    expect(r.find((b: { name: string }) => b.name === 'GTBank current').last4).toBe('6789');
    expect(JSON.stringify(r)).not.toContain('0123456789');
  });

  it('only people with the account permissions can change the chart', async () => {
    const c = await company();
    const sales = await person(c, 'sales');
    expect((await add(sales, { code: '6990', name: 'Misc', type: 'expense' })).status).toBe(403);
    expect((await http.get('/accounting/chart').set(bearer(sales.token))).status).toBe(403);
  });
});
