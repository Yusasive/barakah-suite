import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import fc from 'fast-check';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { lagosDate } from '../src/accounting/sales.service.js';
import { committed, deliveryStatus, remaining } from '../src/accounting/waybill.logic.js';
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
  const email = `fu${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Fulfilment Co',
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
const customer = async (c: Co, over: Record<string, unknown> = {}) =>
  (
    await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: `Customer ${++n}`, ...over })
      .expect(201)
  ).body;
const line = (price: number, over: Record<string, unknown> = {}) => ({
  description: 'Cement',
  quantity: '1',
  unitPrice: String(price * 100),
  ...over,
});
const sale = (c: Co, body: Record<string, unknown>, key?: string) => {
  const r = http.post('/accounting/quick-sales').set(bearer(c.token));
  if (key) r.set('Idempotency-Key', key);
  return r.send({ method: 'cash', lines: [line(1000)], ...body });
};
const ledger = (c: Co) =>
  db.forTenant(c.tenantId, async (tx) => {
    const r = await tx.query(
      `SELECT am.key, SUM(jl.debit - jl.credit) AS bal FROM journal_lines jl JOIN account_mappings am ON am.account_id = jl.account_id GROUP BY am.key`,
    );
    return Object.fromEntries(r.rows.map((x) => [x.key, BigInt(x.bal)])) as Record<string, bigint>;
  });
const rows = <T = any>(c: Co, sql: string, args: unknown[] = []) =>
  db.forTenant(c.tenantId, async (tx) => (await tx.query(sql, args)).rows as T[]);
const invoice = async (c: Co, contactId: string, lines: unknown[]) => {
  const d = (
    await http
      .post('/accounting/invoices')
      .set(bearer(c.token))
      .send({ contactId, issueDate: TODAY, lines })
      .expect(201)
  ).body;
  return (await http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(c.token)).expect(200))
    .body;
};

describe('waybill rules', () => {
  const sent = (
    status: 'dispatched' | 'partially_delivered' | 'delivered',
    quantity: number,
    delivered: number | null,
  ) => ({
    status,
    quantity: BigInt(quantity),
    delivered: delivered === null ? null : BigInt(delivered),
  });
  it('counts dispatched in full, and delivered only for what arrived', () => {
    expect(
      committed([
        sent('dispatched', 5000, null),
        sent('delivered', 3000, 3000),
        sent('partially_delivered', 4000, 1000),
      ]),
    ).toBe(9000n);
    expect(
      remaining(10_000n, [sent('dispatched', 5000, null), sent('partially_delivered', 4000, 1000)]),
    ).toBe(4000n);
    expect(remaining(1000n, [sent('delivered', 5000, 5000)])).toBe(0n); // never negative
  });
  it('is delivered only when every line arrived in full', () => {
    expect(
      deliveryStatus([
        { quantity: 5n, delivered: 5n },
        { quantity: 2n, delivered: 2n },
      ]),
    ).toBe('delivered');
    expect(
      deliveryStatus([
        { quantity: 5n, delivered: 5n },
        { quantity: 2n, delivered: 1n },
      ]),
    ).toBe('partially_delivered');
    expect(deliveryStatus([{ quantity: 5n, delivered: 0n }])).toBe('partially_delivered');
  });
  it('properties: remaining is never negative, and sending the remainder exactly uses it up', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.array(
          fc.tuple(
            fc.constantFrom('dispatched', 'partially_delivered', 'delivered'),
            fc.integer({ min: 1, max: 100_000 }),
            fc.integer({ min: 0, max: 100_000 }),
          ),
          { maxLength: 6 },
        ),
        (inv, xs) => {
          const s = xs.map(([st, q, d]) => ({
            status: st as 'dispatched',
            quantity: BigInt(q),
            delivered: st === 'dispatched' ? null : BigInt(Math.min(d, q)),
          }));
          const r = remaining(BigInt(inv), s);
          expect(r >= 0n).toBe(true);
          if (committed(s) <= BigInt(inv))
            expect(
              remaining(BigInt(inv), [
                ...s,
                { status: 'dispatched', quantity: r, delivered: null },
              ]),
            ).toBe(0n);
        },
      ),
    );
  });
});

describe('quick sale', () => {
  it('records the invoice, the receipt and the ledger in one step, to the walk-in customer', async () => {
    const c = await company();
    const r = (
      await sale(c, {
        lines: [line(1000, { quantity: '3' })],
        method: 'cash',
        amountTendered: '400000',
      }).expect(201)
    ).body;
    expect(r.invoice).toMatchObject({ number: 'INV-00001', status: 'paid', outstanding: '0' });
    expect(r.invoice.totals.total).toBe('322500'); // 3 x 1,000.00 + 7.5%
    expect(r.invoice.contact.name).toBe('Walk-in customer');
    expect(r.receipt).toMatchObject({
      number: 'RCT-00001',
      method: 'cash',
      amount: '322500',
      unallocated: '0',
    });
    expect(r.change).toBe('77500');
    const l = await ledger(c);
    expect(l.CASH).toBe(322_500n);
    expect(l.SALES_REVENUE).toBe(-300_000n);
    expect(l.VAT_OUTPUT).toBe(-22_500n);
    expect(l.AR_CONTROL).toBe(0n);
  });

  it('every sale after the first reuses the one walk-in customer; pos and transfer go to the bank', async () => {
    const c = await company();
    await sale(c, {}).expect(201);
    await sale(c, { method: 'pos' }).expect(201);
    expect(await rows(c, `SELECT 1 FROM contacts WHERE is_walk_in`)).toHaveLength(1);
    expect((await ledger(c)).BANK_DEFAULT).toBe(107_500n);
  });

  it('a named customer can buy on the spot past their credit limit, because they owe nothing afterwards', async () => {
    const c = await company();
    const k = await customer(c, { creditLimit: '1000' });
    const r = (await sale(c, { contactId: k.id }).expect(201)).body;
    expect(r.invoice.contact.id).toBe(k.id);
    expect((await http.get(`/accounting/contacts/${k.id}`).set(bearer(c.token))).body.balance).toBe(
      '0',
    );
    const st = (
      await http.get(`/accounting/contacts/${k.id}/statement`).set(bearer(c.token)).expect(200)
    ).body;
    expect(st.rows.map((x: any) => x.type)).toEqual(['sales_invoice', 'receipt']);
  });

  it('refuses a tender that does not cover the sale, and records nothing, not even a number', async () => {
    const c = await company();
    const r = await sale(c, { amountTendered: '100' });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('INSUFFICIENT_TENDER');
    expect(await rows(c, `SELECT 1 FROM sales_invoices`)).toHaveLength(0);
    expect(await rows(c, `SELECT 1 FROM contacts WHERE is_walk_in`)).toHaveLength(0);
    expect((await sale(c, {}).expect(201)).body.invoice.number).toBe('INV-00001');
  });

  it('if posting fails (closed period) nothing at all is left behind', async () => {
    const c = await company();
    await db.forTenant(c.tenantId, (tx) => tx.query(`UPDATE fiscal_periods SET status='closed'`));
    expect((await sale(c, {})).status).toBe(409);
    for (const t of ['sales_invoices', 'receipts', 'journal_entries'])
      expect(await rows(c, `SELECT 1 FROM ${t}`)).toHaveLength(0);
    expect(
      await rows(
        c,
        `SELECT 1 FROM document_sequences WHERE doc_type IN ('sales_invoice','receipt') AND next_value > 1`,
      ),
    ).toHaveLength(0);
  });

  it('the same Idempotency-Key is one sale, even when sent at the same moment', async () => {
    const c = await company();
    await sale(c, {}).expect(201); // the walk-in customer already exists, so only the key can tell the requests apart
    const key = `qs-${randomUUID()}`;
    const rs = await Promise.all([1, 2, 3, 4].map(() => sale(c, {}, key))); // none has finished when the others start
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.body.invoice.id)).size).toBe(1);
    expect((await sale(c, {}, key).expect(201)).body.invoice.id).toBe(rs[0]!.body.invoice.id); // and a later repeat
    expect(await rows(c, `SELECT 1 FROM sales_invoices`)).toHaveLength(2); // the warm-up sale and this one
    expect(await rows(c, `SELECT 1 FROM receipts`)).toHaveLength(2);
  });

  it('an ordinary receipt sent twice at the same moment with one Idempotency-Key is recorded once', async () => {
    const c = await company();
    const k = await customer(c);
    await invoice(c, k.id, [line(100)]);
    const key = `rc-${randomUUID()}`;
    const rs = await Promise.all(
      [1, 2, 3].map(() =>
        http
          .post('/accounting/receipts')
          .set(bearer(c.token))
          .set('Idempotency-Key', key)
          .send({ contactId: k.id, receivedDate: TODAY, method: 'cash', amount: '1000' }),
      ),
    );
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.body.id)).size).toBe(1);
    expect(await rows(c, `SELECT 1 FROM receipts`)).toHaveLength(1);
    expect((await ledger(c)).CASH).toBe(1000n);
  });

  it('invalid lines, an unknown customer and a supplier-only contact are refused', async () => {
    const c = await company();
    expect((await sale(c, { lines: [] })).status).toBe(422);
    expect((await sale(c, { lines: [line(0)] })).body.code).toBe('ZERO_INVOICE');
    expect((await sale(c, { contactId: randomUUID() })).status).toBe(404);
    const s = await customer(c, { isSupplier: true, isCustomer: false });
    expect((await sale(c, { contactId: s.id })).body.code).toBe('NOT_A_CUSTOMER');
  });

  it('the day’s takings are summed by how they were paid, and listed', async () => {
    const c = await company();
    await sale(c, { method: 'cash' }).expect(201);
    await sale(c, { method: 'cash', lines: [line(2000)] }).expect(201);
    await sale(c, { method: 'pos' }).expect(201);
    const s = (await http.get('/accounting/quick-sales/summary').set(bearer(c.token)).expect(200))
      .body;
    expect(s).toMatchObject({ date: TODAY, sales: 3, total: String(107_500 + 215_000 + 107_500) });
    expect(s.byMethod).toEqual([
      { method: 'cash', sales: 2, total: '322500' },
      { method: 'pos', sales: 1, total: '107500' },
    ]);
    expect(
      (await http.get(`/accounting/quick-sales?date=${TODAY}`).set(bearer(c.token)).expect(200))
        .body.sales,
    ).toHaveLength(3);
    expect(
      (
        await http
          .get('/accounting/quick-sales/summary?date=2020-01-01')
          .set(bearer(c.token))
          .expect(200)
      ).body.sales,
    ).toBe(0);
    // an ordinary invoice is not a quick sale
    const k = await customer(c);
    await invoice(c, k.id, [line(100)]);
    expect(
      (await http.get('/accounting/quick-sales/summary').set(bearer(c.token))).body.sales,
    ).toBe(3);
  });

  it('needs its permission, and a lapsed company cannot sell', async () => {
    const c = await company();
    const viewer = await person(c, 'read_only');
    expect((await sale(viewer, {})).status).toBe(403);
    await http.get('/accounting/quick-sales').set(bearer(viewer.token)).expect(200);
    await db.forTenant(c.tenantId, (tx) =>
      // a paid plan inside its grace days is read-only (an ended trial drops to the free plan instead)
      tx.query(
        `UPDATE subscriptions SET status='active', trial_ends_at=NULL, current_period_start = now() - interval '32 days', current_period_end = now() - interval '2 days'`,
      ),
    );
    expect((await sale(c, {})).body.code).toBe('SUBSCRIPTION_READ_ONLY');
  });
});

describe('waybills', () => {
  const wb = (c: Co, body: Record<string, unknown>) =>
    http.post('/accounting/waybills').set(bearer(c.token)).send(body);
  const act = (c: Co, id: string, action: string, body: Record<string, unknown> = {}) =>
    http.post(`/accounting/waybills/${id}/${action}`).set(bearer(c.token)).send(body);
  const forInvoice = (
    inv: any,
    lines: Array<[number, string]>,
    over: Record<string, unknown> = {},
  ) => ({
    invoiceId: inv.id,
    lines: lines.map(([no, q]) => ({ invoiceLineNo: no, description: `Line ${no}`, quantity: q })),
    ...over,
  });
  const remainingOf = async (c: Co, id: string) =>
    (
      await http.get(`/accounting/invoices/${id}/deliveries`).set(bearer(c.token)).expect(200)
    ).body.lines.map((l: any) => l.remainingMilli);

  it('is drafted, dispatched with a number, and shows what is left to send', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, [
      line(100, { quantity: '10' }),
      line(50, { quantity: '4' }),
    ]);
    const w = (
      await wb(
        c,
        forInvoice(inv, [[1, '6']], {
          deliveryAddress: '12 Allen Avenue, Ikeja',
          driver: 'Musa',
          vehicle: 'LSR-123-XY',
        }),
      ).expect(201)
    ).body;
    expect(w).toMatchObject({ status: 'draft', number: null, invoice: { number: inv.number } });
    expect(await remainingOf(c, inv.id)).toEqual(['10000', '4000']); // a draft reserves nothing
    const d = (await act(c, w.id, 'dispatch').expect(200)).body;
    expect(d).toMatchObject({ status: 'dispatched', number: 'WB-00001', dispatchDate: TODAY });
    expect(await remainingOf(c, inv.id)).toEqual(['4000', '4000']);
  });

  it('cannot send more than was sold, in one waybill or across several', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, [line(100, { quantity: '10' })]);
    expect((await wb(c, forInvoice(inv, [[1, '10.001']]))).body.code).toBe('EXCEEDS_INVOICE');
    expect(
      (
        await wb(
          c,
          forInvoice(inv, [
            [1, '6'],
            [1, '5'],
          ]),
        )
      ).body.code,
    ).toBe('EXCEEDS_INVOICE'); // the same line twice adds up
    const a = (await wb(c, forInvoice(inv, [[1, '6']])).expect(201)).body;
    await act(c, a.id, 'dispatch').expect(200);
    expect((await wb(c, forInvoice(inv, [[1, '4.001']]))).body.code).toBe('EXCEEDS_INVOICE');
    await wb(c, forInvoice(inv, [[1, '4']])).expect(201);
  });

  it('two drafts that together exceed the invoice: the second is refused at dispatch and keeps its number unused', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, [line(100, { quantity: '10' })]);
    const a = (await wb(c, forInvoice(inv, [[1, '10']])).expect(201)).body;
    const b = (await wb(c, forInvoice(inv, [[1, '10']])).expect(201)).body;
    await act(c, a.id, 'dispatch').expect(200);
    const r = await act(c, b.id, 'dispatch');
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('EXCEEDS_INVOICE');
    expect(
      (await http.get(`/accounting/waybills/${b.id}`).set(bearer(c.token))).body,
    ).toMatchObject({ status: 'draft', number: null });
  });

  it('dispatching simultaneously cannot over-send, and numbers stay gap-free', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, [line(100, { quantity: '10' })]);
    const ws = await Promise.all(
      [1, 2, 3].map(async () => (await wb(c, forInvoice(inv, [[1, '7']])).expect(201)).body),
    );
    const rs = await Promise.all(ws.map((w) => act(c, w.id, 'dispatch')));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409)).toHaveLength(2);
    expect(
      (await rows(c, `SELECT number FROM waybills WHERE number IS NOT NULL`)).map((x) => x.number),
    ).toEqual(['WB-00001']);
  });

  it('records a delivery in part; the shortfall can be sent again on a new waybill', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, [line(100, { quantity: '10' })]);
    const w = (await wb(c, forInvoice(inv, [[1, '10']])).expect(201)).body;
    expect(
      (
        await act(c, w.id, 'deliver', {
          receiverName: 'Ada Obi',
          lines: [{ lineNo: 1, delivered: '5' }],
        })
      ).body.code,
    ).toBe('NOT_AWAITING_DELIVERY'); // not dispatched yet
    await act(c, w.id, 'dispatch').expect(200);
    expect(await remainingOf(c, inv.id)).toEqual(['0']);
    const done = (
      await act(c, w.id, 'deliver', {
        receiverName: 'Ada Obi',
        receiverPhone: '08031234567',
        lines: [{ lineNo: 1, delivered: '7.5' }],
      }).expect(200)
    ).body;
    expect(done).toMatchObject({
      status: 'partially_delivered',
      receiver: { name: 'Ada Obi', phone: '08031234567' },
    });
    expect(done.lines[0]).toMatchObject({ quantityMilli: '10000', deliveredMilli: '7500' });
    expect(await remainingOf(c, inv.id)).toEqual(['2500']);
    const again = (await wb(c, forInvoice(inv, [[1, '2.5']])).expect(201)).body;
    await act(c, again.id, 'dispatch').expect(200);
    await act(c, again.id, 'deliver', {
      receiverName: 'Ada Obi',
      lines: [{ lineNo: 1, delivered: '2.5' }],
    }).expect(200);
    expect(
      (await http.get(`/accounting/waybills/${again.id}`).set(bearer(c.token))).body.status,
    ).toBe('delivered');
    expect(await remainingOf(c, inv.id)).toEqual(['0']);
  });

  it('a delivery needs every line, no more than was sent, and can be recorded only once', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, [
      line(100, { quantity: '10' }),
      line(50, { quantity: '4' }),
    ]);
    const w = (
      await wb(
        c,
        forInvoice(inv, [
          [1, '5'],
          [2, '2'],
        ]),
      ).expect(201)
    ).body;
    await act(c, w.id, 'dispatch').expect(200);
    const base = { receiverName: 'Ada Obi' };
    expect(
      (await act(c, w.id, 'deliver', { ...base, lines: [{ lineNo: 1, delivered: '5' }] })).body
        .code,
    ).toBe('LINE_MISSING');
    expect(
      (
        await act(c, w.id, 'deliver', {
          ...base,
          lines: [
            { lineNo: 1, delivered: '6' },
            { lineNo: 2, delivered: '2' },
          ],
        })
      ).body.code,
    ).toBe('MORE_THAN_SENT');
    expect(
      (
        await act(c, w.id, 'deliver', {
          ...base,
          lines: [
            { lineNo: 1, delivered: '5' },
            { lineNo: 9, delivered: '1' },
          ],
        })
      ).body.code,
    ).toBe('LINE_NOT_FOUND');
    await act(c, w.id, 'deliver', {
      ...base,
      lines: [
        { lineNo: 1, delivered: '5' },
        { lineNo: 2, delivered: '2' },
      ],
    }).expect(200);
    expect(
      (
        await act(c, w.id, 'deliver', {
          ...base,
          lines: [
            { lineNo: 1, delivered: '5' },
            { lineNo: 2, delivered: '2' },
          ],
        })
      ).body.code,
    ).toBe('NOT_AWAITING_DELIVERY');
  });

  it('cancelling a dispatched waybill frees the goods; a delivered one cannot be cancelled', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, [line(100, { quantity: '10' })]);
    const w = (await wb(c, forInvoice(inv, [[1, '10']])).expect(201)).body;
    await act(c, w.id, 'dispatch').expect(200);
    expect((await act(c, w.id, 'cancel', {})).status).toBe(422); // a reason is required
    const x = (await act(c, w.id, 'cancel', { reason: 'Truck broke down' }).expect(200)).body;
    expect(x).toMatchObject({ status: 'cancelled', number: 'WB-00001' });
    expect(await remainingOf(c, inv.id)).toEqual(['10000']);
    const w2 = (await wb(c, forInvoice(inv, [[1, '10']])).expect(201)).body;
    await act(c, w2.id, 'dispatch').expect(200);
    await act(c, w2.id, 'deliver', {
      receiverName: 'Ada Obi',
      lines: [{ lineNo: 1, delivered: '10' }],
    }).expect(200);
    expect((await act(c, w2.id, 'cancel', { reason: 'Changed my mind' })).body.code).toBe(
      'ALREADY_DELIVERED',
    );
  });

  it('a stand-alone waybill names a customer, and mixing the two styles is refused', async () => {
    const c = await company();
    const k = await customer(c);
    const dr = (
      await http
        .post('/accounting/invoices')
        .set(bearer(c.token))
        .send({ contactId: k.id, issueDate: TODAY, lines: [line(100)] })
        .expect(201)
    ).body;
    expect((await wb(c, { lines: [{ description: 'Pallets', quantity: '5' }] })).status).toBe(422);
    const s = (
      await wb(c, { contactId: k.id, lines: [{ description: 'Pallets', quantity: '5' }] }).expect(
        201,
      )
    ).body;
    expect(s.invoice).toBeNull();
    expect((await act(c, s.id, 'dispatch').expect(200)).body.number).toBe('WB-00001');
    expect(
      (
        await wb(c, {
          contactId: k.id,
          lines: [{ invoiceLineNo: 1, description: 'x', quantity: '1' }],
        })
      ).body.code,
    ).toBe('NO_INVOICE');
    const inv = await invoice(c, k.id, [line(100)]);
    expect(
      (await wb(c, { invoiceId: inv.id, lines: [{ description: 'x', quantity: '1' }] })).body.code,
    ).toBe('LINE_NEEDS_INVOICE_LINE');
    expect((await wb(c, forInvoice(inv, [[7, '1']]))).body.code).toBe('INVOICE_LINE_NOT_FOUND');
    expect((await wb(c, forInvoice(dr, [[1, '1']]))).body.code).toBe('INVOICE_NOT_ISSUED');
    const other = await customer(c);
    expect((await wb(c, forInvoice(inv, [[1, '1']], { contactId: other.id }))).body.code).toBe(
      'CONTACT_MISMATCH',
    );
  });

  it('a draft can be edited and deleted; a dispatched waybill is frozen, in the API and the database', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, [line(100, { quantity: '10' })]);
    const w = (await wb(c, forInvoice(inv, [[1, '3']])).expect(201)).body;
    const e = (
      await http
        .patch(`/accounting/waybills/${w.id}`)
        .set(bearer(c.token))
        .send(forInvoice(inv, [[1, '8']], { driver: 'Musa' }))
        .expect(200)
    ).body;
    expect(e.lines[0].quantityMilli).toBe('8000');
    expect(e.driver).toBe('Musa');
    await act(c, w.id, 'dispatch').expect(200);
    expect(
      (
        await http
          .patch(`/accounting/waybills/${w.id}`)
          .set(bearer(c.token))
          .send(forInvoice(inv, [[1, '1']]))
      ).body.code,
    ).toBe('NOT_A_DRAFT');
    expect((await http.delete(`/accounting/waybills/${w.id}`).set(bearer(c.token))).body.code).toBe(
      'NOT_A_DRAFT',
    );
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`UPDATE waybill_lines SET quantity_milli = 1 WHERE waybill_id=$1`, [w.id]),
      ),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`DELETE FROM waybill_lines WHERE waybill_id=$1`, [w.id]),
      ),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      db.forTenant(c.tenantId, (tx) => tx.query(`DELETE FROM waybills WHERE id=$1`, [w.id])),
    ).rejects.toThrow(/cannot be deleted/);
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`UPDATE waybills SET number='WB-99999' WHERE id=$1`, [w.id]),
      ),
    ).rejects.toThrow(/cannot be changed/);
    const d = (await wb(c, forInvoice(inv, [[1, '1']])).expect(201)).body;
    await http.delete(`/accounting/waybills/${d.id}`).set(bearer(c.token)).expect(204);
  });

  it('lists and filters, needs permission, and is invisible to other companies', async () => {
    const a = await company();
    const b = await company();
    const k = await customer(a);
    const inv = await invoice(a, k.id, [line(100, { quantity: '10' })]);
    const w = (await wb(a, forInvoice(inv, [[1, '2']])).expect(201)).body;
    await act(a, w.id, 'dispatch').expect(200);
    await wb(a, forInvoice(inv, [[1, '1']])).expect(201);
    expect(
      (await http.get('/accounting/waybills?status=dispatched').set(bearer(a.token)).expect(200))
        .body.waybills,
    ).toHaveLength(1);
    expect(
      (await http.get(`/accounting/waybills?invoiceId=${inv.id}`).set(bearer(a.token)).expect(200))
        .body.waybills,
    ).toHaveLength(2);
    const viewer = await person(a, 'read_only');
    expect((await wb(viewer, forInvoice(inv, [[1, '1']]))).status).toBe(403);
    expect((await act(viewer, w.id, 'dispatch')).status).toBe(403);
    await http.get(`/accounting/waybills/${w.id}`).set(bearer(b.token)).expect(404);
    await http.get(`/accounting/invoices/${inv.id}/deliveries`).set(bearer(b.token)).expect(404);
    for (const t of ['waybills', 'waybill_lines'])
      expect(await rows(b, `SELECT 1 FROM ${t}`)).toHaveLength(0);
  });

  it('allows inventory officer to pack, dispatch packed waybills without DB trigger error, and print drafts, while blocking accountants from packing/dispatching/delivering', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id, [line(100, { quantity: '5' })]);
    const accountant = await person(c, 'accountant');
    const storeOfficer = await person(c, 'store_officer');

    // Accountant creates draft waybill & can print draft PDF
    const draft = (
      await http
        .post('/accounting/waybills')
        .set(bearer(accountant.token))
        .send(forInvoice(inv, [[1, '5']]))
        .expect(201)
    ).body;
    await http
      .get(`/accounting/waybills/${draft.id}/pdf`)
      .set(bearer(accountant.token))
      .expect(200);

    // Accountant is refused on pack, dispatch, and deliver on both /accounting and /inventory routes
    await http
      .post(`/accounting/waybills/${draft.id}/pack`)
      .set(bearer(accountant.token))
      .send({})
      .expect(403);
    await http
      .post(`/accounting/waybills/${draft.id}/dispatch`)
      .set(bearer(accountant.token))
      .send({})
      .expect(403);
    await http
      .post(`/accounting/waybills/${draft.id}/deliver`)
      .set(bearer(accountant.token))
      .send({ receiverName: 'Ada', lines: [{ lineNo: 1, delivered: '5' }] })
      .expect(403);
    await http
      .post(`/inventory/waybills/${draft.id}/pack`)
      .set(bearer(accountant.token))
      .send({})
      .expect(403);

    // Store officer prints draft PDF, packs, dispatches packed waybill (0066 trigger fix), and confirms delivery
    await http
      .get(`/inventory/waybills/${draft.id}/pdf`)
      .set(bearer(storeOfficer.token))
      .expect(200);
    const packed = (
      await http
        .post(`/inventory/waybills/${draft.id}/pack`)
        .set(bearer(storeOfficer.token))
        .send({ driver: 'Suleiman', vehicle: 'KMC-299VK' })
        .expect(200)
    ).body;
    expect(packed).toMatchObject({ status: 'packed', number: null, driver: 'Suleiman' });

    const dispatched = (
      await http
        .post(`/inventory/waybills/${draft.id}/dispatch`)
        .set(bearer(storeOfficer.token))
        .send({ driver: 'Suleiman', vehicle: 'KMC-299VK' })
        .expect(200)
    ).body;
    expect(dispatched).toMatchObject({ status: 'dispatched', number: 'WB-00001' });

    const delivered = (
      await http
        .post(`/inventory/waybills/${draft.id}/deliver`)
        .set(bearer(storeOfficer.token))
        .send({ receiverName: 'Ada Customer', lines: [{ lineNo: 1, delivered: '5' }] })
        .expect(200)
    ).body;
    expect(delivered.status).toBe('delivered');
  });
});
