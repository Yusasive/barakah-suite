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

const itemBody = (name: string, over: object = {}) => ({
  name,
  unitPrice: '250000',
  taxRateBp: 750,
  unit: 'bag',
  ...over,
});
const items = async (c: Co, q = '') =>
  (await get(c, `/accounting/items${q}`).expect(200)).body.items as Array<{
    id: string;
    name: string;
    unitPrice: string;
    taxRateBp: number;
    isActive: boolean;
  }>;

describe('the item catalogue', () => {
  it('adds, lists, searches, edits and retires items', async () => {
    const c = await company();
    const rice = (
      await post(
        c,
        '/accounting/items',
        itemBody('Rice 50kg', { sku: 'RC-50', description: 'Local parboiled' }),
      ).expect(201)
    ).body;
    expect(rice).toMatchObject({
      name: 'Rice 50kg',
      unitPrice: '250000',
      taxRateBp: 750,
      unit: 'bag',
      sku: 'RC-50',
      isActive: true,
    });
    await post(c, '/accounting/items', itemBody('Delivery', { unit: 'trip', taxRateBp: 0 })).expect(
      201,
    );

    expect((await items(c)).map((i) => i.name)).toEqual(['Delivery', 'Rice 50kg']); // sorted by name
    expect((await items(c, '?search=rc-5')).map((i) => i.name)).toEqual(['Rice 50kg']); // name, sku or description
    expect((await items(c, '?search=100%25')).length).toBe(0); // % is not a wildcard

    const edited = (
      await http
        .patch(`/accounting/items/${rice.id}`)
        .set(bearer(c.token))
        .send({ unitPrice: '270000' })
        .expect(200)
    ).body;
    expect(edited).toMatchObject({ name: 'Rice 50kg', unitPrice: '270000', taxRateBp: 750 }); // the rest is untouched

    await http
      .patch(`/accounting/items/${rice.id}`)
      .set(bearer(c.token))
      .send({ isActive: false })
      .expect(200);
    expect((await items(c)).map((i) => i.name)).toEqual(['Delivery']);
    expect((await items(c, '?active=false')).map((i) => i.name)).toEqual(['Rice 50kg']);
    const log = await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT action FROM audit_log WHERE action LIKE 'item_%' ORDER BY created_at`),
    );
    expect(log.rows.map((r) => r.action)).toEqual([
      'item_created',
      'item_created',
      'item_updated',
      'item_retired',
    ]);
  });

  it('keeps an optional cost price apart from the selling price, and lets it be set, changed and cleared', async () => {
    const c = await company();
    const a = (
      await post(c, '/accounting/items', itemBody('Flour', { costPrice: '180000' })).expect(201)
    ).body;
    expect(a).toMatchObject({ unitPrice: '250000', costPrice: '180000' });
    const none = (await post(c, '/accounting/items', itemBody('Service call')).expect(201)).body;
    expect(none.costPrice).toBeNull(); // not every item is bought
    const patch = (id: string, body: object) =>
      http.patch(`/accounting/items/${id}`).set(bearer(c.token)).send(body);
    expect((await patch(a.id, { unitPrice: '300000' }).expect(200)).body).toMatchObject({
      unitPrice: '300000',
      costPrice: '180000',
    }); // untouched
    expect((await patch(a.id, { costPrice: '200000' }).expect(200)).body.costPrice).toBe('200000');
    expect((await patch(a.id, { costPrice: null }).expect(200)).body.costPrice).toBeNull();
    await post(c, '/accounting/items', itemBody('Bad cost', { costPrice: '-1' })).expect(422);
  });

  it('refuses two live items with the same name, but lets a retired name be used again', async () => {
    const c = await company();
    const a = (await post(c, '/accounting/items', itemBody('Cement')).expect(201)).body;
    const dup = await post(c, '/accounting/items', itemBody('  cement ')).expect(409);
    expect(dup.body.code).toBe('DUPLICATE_ITEM');
    await http
      .patch(`/accounting/items/${a.id}`)
      .set(bearer(c.token))
      .send({ isActive: false })
      .expect(200);
    await post(c, '/accounting/items', itemBody('Cement')).expect(201);
    // bringing the old one back now clashes with the new one
    const back = await http
      .patch(`/accounting/items/${a.id}`)
      .set(bearer(c.token))
      .send({ isActive: true })
      .expect(409);
    expect(back.body.code).toBe('DUPLICATE_ITEM');
  });

  it('rejects bad input, and changing an item never changes an invoice already written', async () => {
    const c = await company();
    await post(c, '/accounting/items', itemBody('X')).expect(422); // name too short
    await post(c, '/accounting/items', itemBody('Fine', { unitPrice: '-5' })).expect(422);
    await post(c, '/accounting/items', itemBody('Fine', { taxRateBp: 20000 })).expect(422);
    await post(c, '/accounting/items', { name: 'Fine', unitPrice: '100', extra: 1 }).expect(422);
    const item = (await post(c, '/accounting/items', itemBody('Sold item')).expect(201)).body;
    const k = (await post(c, '/accounting/contacts', { name: 'Buyer' }).expect(201)).body.id;
    const inv = (
      await post(c, '/accounting/invoices', {
        contactId: k,
        issueDate: TODAY,
        lines: [
          {
            description: item.name,
            quantity: '1',
            unitPrice: item.unitPrice,
            taxRateBp: item.taxRateBp,
          },
        ],
      }).expect(201)
    ).body;
    await http
      .patch(`/accounting/items/${item.id}`)
      .set(bearer(c.token))
      .send({ unitPrice: '999999', name: 'Renamed' })
      .expect(200);
    const after = (await get(c, `/accounting/invoices/${inv.id}`).expect(200)).body;
    expect(after.lines[0]).toMatchObject({ description: 'Sold item', unitPrice: '250000' });
  });

  it('is private to each company, and the existing roles were given the new permission', async () => {
    const a = await company();
    const b = await company();
    await post(a, '/accounting/items', itemBody('Only A')).expect(201);
    expect((await items(b)).map((i) => i.name)).not.toContain('Only A');
    const id = (await items(a))[0]!.id;
    await http
      .patch(`/accounting/items/${id}`)
      .set(bearer(b.token))
      .send({ unitPrice: '1' })
      .expect(404);
    await http.get('/accounting/items').expect(401);
    const owner = await db.forTenant(a.tenantId, (tx) =>
      tx.query(`SELECT permission FROM role_permissions WHERE permission LIKE 'accounting:%'`),
    );
    expect(owner.rows.length).toBeGreaterThan(0); // the owner's wildcard (or explicit grants) covers items
  });
});
