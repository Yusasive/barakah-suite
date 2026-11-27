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

const get = async (c: Co, path: string) =>
  (await http.get(path).set(bearer(c.token)).expect(200)).body;
const accounts = async (c: Co) =>
  (await get(c, '/accounting/accounts')).accounts as Array<{
    id: string;
    code: string;
    name: string;
    type: string;
    subtype: string;
  }>;
const lineBalance = async (c: Co, code: string) =>
  BigInt(
    (
      await db.forTenant(c.tenantId, (tx) =>
        tx.query(
          `SELECT COALESCE(SUM(l.credit - l.debit),0) AS b FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE a.code=$1`,
          [code],
        ),
      )
    ).rows[0].b,
  );

async function newIncome(c: Co, code: string, name: string) {
  return (
    await http
      .post('/accounting/accounts')
      .set(bearer(c.token))
      .send({ code, name, type: 'income' })
      .expect(201)
  ).body.id as string;
}
const draft = async (c: Co, contactId: string, lines: Array<Record<string, unknown>>) =>
  (
    await http
      .post('/accounting/invoices')
      .set(bearer(c.token))
      .send({ contactId, issueDate: TODAY, lines })
      .expect(201)
  ).body;
const customer = async (c: Co, over: Record<string, unknown> = {}) =>
  (
    await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: `Cust ${++n}`, ...over })
      .expect(201)
  ).body;

describe('customer and supplier categories', () => {
  it('are saved, shown, filtered, and suggested from what is already in use', async () => {
    const c = await company();
    const a = await customer(c, { category: 'Wholesale Customer' });
    await customer(c, { category: 'Retail Customer' });
    await customer(c);
    expect(a.category).toBe('Wholesale Customer');
    const wholesale = await get(c, '/accounting/contacts?category=wholesale%20customer');
    expect(wholesale.contacts.map((x: { id: string }) => x.id)).toEqual([a.id]);
    const cats = await get(c, '/accounting/contact-categories?kind=customer');
    expect(cats.categories).toEqual(['Retail Customer', 'Wholesale Customer']);
    await http
      .patch(`/accounting/contacts/${a.id}`)
      .set(bearer(c.token))
      .send({ category: 'Corporate Customer' })
      .expect(200);
    expect((await get(c, `/accounting/contacts/${a.id}`)).category).toBe('Corporate Customer');
    await http
      .patch(`/accounting/contacts/${a.id}`)
      .set(bearer(c.token))
      .send({ category: null })
      .expect(200);
    expect((await get(c, `/accounting/contacts/${a.id}`)).category).toBeNull();
    const s = (
      await http
        .post('/accounting/contacts')
        .set(bearer(c.token))
        .send({ name: 'Lagos Parts', isSupplier: true, isCustomer: false, category: 'Distributor' })
        .expect(201)
    ).body;
    expect((await get(c, '/accounting/contact-categories?kind=supplier')).categories).toEqual([
      'Distributor',
    ]);
    expect(s.category).toBe('Distributor');
  });
});

describe('sales revenue accounts', () => {
  it('each line earns into the income account chosen, and the default is still Sales revenue', async () => {
    const c = await company();
    const product = await newIncome(c, '4110', 'Product sales');
    const service = await newIncome(c, '4120', 'Service income');
    const cust = await customer(c);
    const d = await draft(c, cust.id, [
      {
        description: 'Widget',
        quantity: '1',
        unitPrice: '100000',
        taxRateBp: 0,
        revenueAccountId: product,
      },
      {
        description: 'Install',
        quantity: '1',
        unitPrice: '50000',
        taxRateBp: 0,
        revenueAccountId: service,
      },
      { description: 'Other', quantity: '1', unitPrice: '20000', taxRateBp: 0 },
    ]);
    expect(d.lines[0].revenueAccountId).toBe(product);
    // the form says where the amount owed goes: accounts receivable, automatically, never the income account
    const opts = await get(c, '/accounting/revenue-accounts');
    expect(opts.receivable).toEqual({ code: '1200', name: 'Accounts receivable' });
    expect(opts.accounts.some((x: { code: string }) => x.code === '1200')).toBe(false);
    expect(d.receivableAccount).toEqual({ code: '1200', name: 'Accounts receivable' });
    await http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(c.token)).expect(200);
    expect(await lineBalance(c, '4110')).toBe(100000n);
    expect(await lineBalance(c, '4120')).toBe(50000n);
    expect(await lineBalance(c, '4000')).toBe(20000n); // the default sales revenue account
    // a heading, an expense account or a made-up id is refused
    const bad = async (revenueAccountId: string) =>
      (
        await http
          .post('/accounting/invoices')
          .set(bearer(c.token))
          .send({
            contactId: cust.id,
            issueDate: TODAY,
            lines: [{ description: 'x', quantity: '1', unitPrice: '100', revenueAccountId }],
          })
      ).body.code;
    const heading = (
      await http
        .post('/accounting/accounts')
        .set(bearer(c.token))
        .send({ code: '4900', name: 'Income group', type: 'income', isGroup: true })
        .expect(201)
    ).body.id;
    expect(await bad(heading)).toBe('INVALID_REVENUE_ACCOUNT');
    expect(await bad((await accounts(c)).find((a) => a.type === 'expense')!.id)).toBe(
      'INVALID_REVENUE_ACCOUNT',
    );
  });

  it('a credit note reverses revenue across the same accounts, and cash basis follows the line accounts', async () => {
    const c = await company();
    const product = await newIncome(c, '4110', 'Product sales');
    const service = await newIncome(c, '4120', 'Service income');
    const cust = await customer(c);
    const d = await draft(c, cust.id, [
      {
        description: 'Widget',
        quantity: '1',
        unitPrice: '300000',
        taxRateBp: 0,
        revenueAccountId: product,
      },
      {
        description: 'Install',
        quantity: '1',
        unitPrice: '100000',
        taxRateBp: 0,
        revenueAccountId: service,
      },
    ]);
    const inv = (
      await http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(c.token)).expect(200)
    ).body;
    // customer pays half: cash-basis revenue is half of each account
    await http
      .post('/accounting/receipts')
      .set(bearer(c.token))
      .send({
        contactId: cust.id,
        receivedDate: TODAY,
        method: 'cash',
        amount: '200000',
        allocations: [{ invoiceId: inv.id, amount: '200000' }],
      })
      .expect(201);
    await http
      .patch('/org/settings')
      .set(bearer(c.token))
      .send({ accountingMethod: 'cash' })
      .expect(204);
    const pl = (
      await get(
        c,
        `/accounting/reports/profit-and-loss?from=${TODAY.slice(0, 4)}-01-01&to=${TODAY}`,
      )
    ).income.lines as Array<{ code: string; amount: string }>;
    expect(pl.find((l) => l.code === '4110')!.amount).toBe('150000');
    expect(pl.find((l) => l.code === '4120')!.amount).toBe('50000');
    // credit ₦1,000 (a quarter of the invoice): reversed 3:1 across the two accounts
    const cn = (
      await http
        .post('/accounting/credit-notes')
        .set(bearer(c.token))
        .send({
          invoiceId: inv.id,
          issueDate: TODAY,
          reason: 'Discount',
          lines: [{ description: 'Goodwill', quantity: '1', unitPrice: '100000', taxRateBp: 0 }],
        })
    ).body;
    await http.post(`/accounting/credit-notes/${cn.id}/issue`).set(bearer(c.token)).expect(200);
    expect(await lineBalance(c, '4110')).toBe(300000n - 75000n);
    expect(await lineBalance(c, '4120')).toBe(100000n - 25000n);
  });
});

describe('receipts show where the money went', () => {
  it('names the customer, the invoices settled and the bank account that received it', async () => {
    const c = await company();
    const bank = (
      await http
        .post('/accounting/bank-accounts')
        .set(bearer(c.token))
        .send({ name: 'GTBank current', bankName: 'GTBank', accountNumber: '0123456789' })
        .expect(201)
    ).body;
    const cust = await customer(c);
    const d = await draft(c, cust.id, [
      { description: 'Work', quantity: '1', unitPrice: '100000', taxRateBp: 0 },
    ]);
    const inv = (
      await http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(c.token)).expect(200)
    ).body;
    const r = (
      await http
        .post('/accounting/receipts')
        .set(bearer(c.token))
        .send({
          contactId: cust.id,
          receivedDate: TODAY,
          method: 'bank_transfer',
          amount: '60000',
          bankAccountId: bank.id,
          allocations: [{ invoiceId: inv.id, amount: '60000' }],
        })
        .expect(201)
    ).body;
    expect(r.bank).toEqual({ id: bank.id, name: 'GTBank current' });
    expect(r.contact.id).toBe(cust.id);
    expect(r.allocations).toEqual([{ invoiceId: inv.id, invoice: inv.number, amount: '60000' }]);
    const cash = (
      await http
        .post('/accounting/receipts')
        .set(bearer(c.token))
        .send({
          contactId: cust.id,
          receivedDate: TODAY,
          method: 'cash',
          amount: '40000',
          allocations: [{ invoiceId: inv.id, amount: '40000' }],
        })
        .expect(201)
    ).body;
    expect(cash.bank).toBeNull();
    const list = (await get(c, '/accounting/receipts')).receipts as Array<{
      id: string;
      bank: string | null;
    }>;
    expect(list.find((x) => x.id === r.id)!.bank).toBe('GTBank current');
    // the money did go into that bank's ledger account
    const banks = (await get(c, '/accounting/bank-accounts')).bankAccounts as Array<{
      id: string;
      ledgerBalance: string;
    }>;
    expect(banks.find((b) => b.id === bank.id)!.ledgerBalance).toBe('60000');
  });
});

describe('payment out for an expense', () => {
  it('posts the expense itself, from the chosen bank, and it reaches the profit and loss', async () => {
    const c = await company();
    const approver = await person(c, 'accountant');
    const rent = (await accounts(c)).find((a) => a.code === '6200')!; // Rent
    const bank = (
      await http
        .post('/accounting/bank-accounts')
        .set(bearer(c.token))
        .send({ name: 'Access current' })
        .expect(201)
    ).body;
    const sup = (
      await http
        .post('/accounting/contacts')
        .set(bearer(c.token))
        .send({ name: 'Landlord Ltd', isSupplier: true, isCustomer: false })
        .expect(201)
    ).body;
    const p = (
      await http
        .post('/accounting/supplier-payments')
        .set(bearer(c.token))
        .send({
          contactId: sup.id,
          paymentDate: TODAY,
          method: 'bank_transfer',
          amount: '250000',
          bankAccountId: bank.id,
          expenseAccountId: rent.id,
        })
        .expect(201)
    ).body;
    expect(p.expenseAccount).toMatchObject({ code: '6200' });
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
    const banks = (await get(c, '/accounting/bank-accounts')).bankAccounts as Array<{
      id: string;
      ledgerBalance: string;
    }>;
    expect(banks.find((b) => b.id === bank.id)!.ledgerBalance).toBe('-250000');
    const pl = await get(
      c,
      `/accounting/reports/profit-and-loss?from=${TODAY.slice(0, 4)}-01-01&to=${TODAY}`,
    );
    expect(pl.operatingExpenses.total).toBe('250000');
    expect(pl.netProfit).toBe('-250000');
    // it cannot also settle bills, and it must be an expense account
    const both = await http
      .post('/accounting/supplier-payments')
      .set(bearer(c.token))
      .send({
        contactId: sup.id,
        paymentDate: TODAY,
        method: 'cash',
        amount: '100',
        expenseAccountId: rent.id,
        allocations: [{ billId: randomUUID(), amount: '100' }],
      });
    expect(both.status).toBe(422);
    const asset = (await accounts(c)).find((a) => a.code === '1100')!;
    expect(
      (
        await http.post('/accounting/supplier-payments').set(bearer(c.token)).send({
          contactId: sup.id,
          paymentDate: TODAY,
          method: 'cash',
          amount: '100',
          expenseAccountId: asset.id,
        })
      ).body.code,
    ).toBe('INVALID_EXPENSE_ACCOUNT');
  });
});

describe('stock on hand', () => {
  async function shop() {
    const c = await company();
    const item = (
      await http
        .post('/accounting/items')
        .set(bearer(c.token))
        .send({
          name: 'Rice 50kg',
          unit: 'bag',
          unitPrice: '500000',
          costPrice: '300000',
          taxRateBp: 0,
          trackStock: true,
        })
        .expect(201)
    ).body;
    const accts = await accounts(c);
    const inventory = accts.find((a) => a.code === '1400')!;
    const expense = accts.find((a) => a.code === '6200')!;
    const cust = await customer(c);
    const sup = (
      await http
        .post('/accounting/contacts')
        .set(bearer(c.token))
        .send({ name: 'Mill Ltd', isSupplier: true, isCustomer: false })
        .expect(201)
    ).body;
    return { c, item, inventory, expense, cust, sup };
  }
  const onHand = async (c: Co, id: string) =>
    (await get(c, '/accounting/items')).items.find((x: { id: string }) => x.id === id)
      .stockMilli as string | null;
  const buy = (c: Co, sup: { id: string }, item: { id: string }, accountId: string, qty: string) =>
    http
      .post('/accounting/bills')
      .set(bearer(c.token))
      .send({
        contactId: sup.id,
        billDate: TODAY,
        lines: [
          {
            description: 'Rice 50kg',
            itemId: item.id,
            accountId,
            quantity: qty,
            unitPrice: '300000',
            taxRateBp: 0,
          },
        ],
      });
  const sell = async (c: Co, cust: { id: string }, item: { id: string }, qty: string) => {
    const d = await draft(c, cust.id, [
      {
        description: 'Rice 50kg',
        itemId: item.id,
        quantity: qty,
        unitPrice: '500000',
        taxRateBp: 0,
      },
    ]);
    return http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(c.token)); // awaited by the caller
  };

  it('purchases add, sales take away, a cancelled sale gives it back, and the books agree with the shelf', async () => {
    const { c, item, inventory, expense, cust, sup } = await shop();
    expect(item.stockMilli).toBe('0');
    expect(item.unit).toBe('bag');
    // stock you count cannot be bought as an expense
    expect((await buy(c, sup, item, expense.id, '10')).body.code).toBe(
      'STOCK_NEEDS_INVENTORY_ACCOUNT',
    );
    const bill = (await buy(c, sup, item, inventory.id, '10').expect(201)).body;
    expect(await onHand(c, item.id)).toBe('0'); // a draft bill has not arrived yet
    await http.post(`/accounting/bills/${bill.id}/post`).set(bearer(c.token)).expect(200);
    expect(await onHand(c, item.id)).toBe('10000');
    const sale = (await sell(c, cust, item, '3')).body;
    expect(await onHand(c, item.id)).toBe('7000');
    // cannot sell what is not there (the company blocks negative stock by default)
    const over = await sell(c, cust, item, '8');
    expect(over.status).toBe(409);
    expect(over.body.code).toBe('INSUFFICIENT_STOCK');
    expect(await onHand(c, item.id)).toBe('7000');
    // inventory in the books: 10 bags bought at ₦3,000, 3 sold at cost = ₦21,000
    const bal = (await get(c, '/accounting/chart')).accounts.find(
      (a: { code: string }) => a.code === '1400',
    ).balance;
    expect(bal).toBe('2100000');
    await http
      .post(`/accounting/invoices/${sale.id}/cancel`)
      .set(bearer(c.token))
      .send({ reason: 'Customer changed mind' })
      .expect(200);
    expect(await onHand(c, item.id)).toBe('10000');
    expect(
      (await get(c, '/accounting/chart')).accounts.find((a: { code: string }) => a.code === '1400')
        .balance,
    ).toBe('3000000');
  });

  it('returns from a customer go back in, returns to a supplier go out, and every movement is on the history', async () => {
    const { c, item, inventory, cust, sup } = await shop();
    const bill = (await buy(c, sup, item, inventory.id, '10').expect(201)).body;
    await http.post(`/accounting/bills/${bill.id}/post`).set(bearer(c.token)).expect(200);
    const sale = (await sell(c, cust, item, '4')).body;
    // the customer sends one bag back
    const cn = (
      await http
        .post('/accounting/credit-notes')
        .set(bearer(c.token))
        .send({
          invoiceId: sale.id,
          issueDate: TODAY,
          reason: 'Returned',
          lines: [
            {
              description: 'Rice 50kg',
              itemId: item.id,
              quantity: '1',
              unitPrice: '500000',
              taxRateBp: 0,
              returned: true,
            },
          ],
        })
        .expect(201)
    ).body;
    await http.post(`/accounting/credit-notes/${cn.id}/issue`).set(bearer(c.token)).expect(200);
    expect(await onHand(c, item.id)).toBe('7000');
    // two bags go back to the supplier
    const scn = (
      await http
        .post('/accounting/supplier-credit-notes')
        .set(bearer(c.token))
        .send({
          billId: bill.id,
          issueDate: TODAY,
          reason: 'Damaged',
          lines: [
            {
              description: 'Rice 50kg',
              itemId: item.id,
              accountId: inventory.id,
              quantity: '2',
              unitPrice: '300000',
              taxRateBp: 0,
              returned: true,
            },
          ],
        })
        .expect(201)
    ).body;
    await http
      .post(`/accounting/supplier-credit-notes/${scn.id}/issue`)
      .set(bearer(c.token))
      .expect(200);
    expect(await onHand(c, item.id)).toBe('5000');
    const h = await get(c, `/accounting/items/${item.id}/stock`);
    expect(h.onHandMilli).toBe('5000');
    expect(h.movements.map((m: { kind: string }) => m.kind).sort()).toEqual([
      'purchase',
      'purchase_return',
      'sale',
      'sale_return',
    ]);
  });

  it('an adjustment moves the quantity and the value, and says why', async () => {
    const { c, item, inventory, expense, sup } = await shop();
    const bill = (await buy(c, sup, item, inventory.id, '10').expect(201)).body;
    await http.post(`/accounting/bills/${bill.id}/post`).set(bearer(c.token)).expect(200);
    const adjust = (body: Record<string, unknown>) =>
      http
        .post(`/accounting/items/${item.id}/stock-adjustments`)
        .set(bearer(c.token))
        .send({ date: TODAY, ...body });
    // a loss needs an account for its value
    expect((await adjust({ quantity: '-1', reason: 'Damaged in store' })).body.code).toBe(
      'ACCOUNT_REQUIRED',
    );
    await adjust({ quantity: '-1', reason: 'Damaged in store', accountId: expense.id }).expect(200);
    expect(await onHand(c, item.id)).toBe('9000');
    const accts = (await get(c, '/accounting/chart')).accounts;
    expect(accts.find((a: { code: string }) => a.code === '1400').balance).toBe('2700000'); // 9 bags at ₦3,000
    expect(accts.find((a: { code: string }) => a.code === '6200').balance).toBe('300000'); // the lost bag, in expenses
    const h = await get(c, `/accounting/items/${item.id}/stock`);
    expect(h.movements.find((m: { kind: string }) => m.kind === 'adjustment').note).toBe(
      'Damaged in store',
    );
    expect((await adjust({ quantity: '0', reason: 'nothing' })).status).toBe(422);
    // an untracked item (a service) has no stock to adjust
    const svc = (
      await http
        .post('/accounting/items')
        .set(bearer(c.token))
        .send({ name: 'Delivery', unitPrice: '100000' })
        .expect(201)
    ).body;
    expect(svc.stockMilli).toBeNull();
    expect(
      (
        await http
          .post(`/accounting/items/${svc.id}/stock-adjustments`)
          .set(bearer(c.token))
          .send({ date: TODAY, quantity: '1', reason: 'x1x' })
      ).body.code,
    ).toBe('NOT_TRACKED');
  });
});

describe('waybill summary', () => {
  it('counts orders by where they stand, and pending is everything not yet delivered', async () => {
    const c = await company();
    expect(await get(c, '/accounting/waybill-summary')).toEqual({
      totalOrders: 0,
      packed: 0,
      onTheWay: 0,
      delivered: 0,
      pending: 0,
    });
    const cust = await customer(c);
    const d = await draft(c, cust.id, [
      { description: 'Cement', quantity: '10', unitPrice: '100000', taxRateBp: 0 },
    ]);
    const inv = (
      await http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(c.token)).expect(200)
    ).body;
    const make = async () =>
      (
        await http
          .post('/accounting/waybills')
          .set(bearer(c.token))
          .send({
            invoiceId: inv.id,
            lines: [{ invoiceLineNo: 1, description: 'Cement', quantity: '1' }],
          })
          .expect(201)
      ).body;
    const w = await make();
    expect(w.id).toBeTruthy();
    expect(await get(c, '/accounting/waybill-summary')).toMatchObject({
      totalOrders: 1,
      packed: 1,
      pending: 1,
      delivered: 0,
    });
  });
});

describe('bank accounts are checked with the bank', () => {
  it('lists banks, names the holder of a number, and refuses a number the bank does not know', async () => {
    const c = await company();
    const banks = (await get(c, '/accounting/bank-directory')).banks as Array<{
      code: string;
      name: string;
    }>;
    expect(banks.length).toBeGreaterThan(0);
    const bank = banks[0]!;
    const who = await http
      .post('/accounting/bank-accounts/verify')
      .set(bearer(c.token))
      .send({ bankCode: bank.code, accountNumber: '0123456789' })
      .expect(200);
    expect(who.body.accountName).toBeTruthy();
    const nope = await http
      .post('/accounting/bank-accounts/verify')
      .set(bearer(c.token))
      .send({ bankCode: bank.code, accountNumber: '0123450000' });
    expect(nope.status).toBe(422);
    expect(nope.body.code).toBe('ACCOUNT_NOT_FOUND');

    // saved with the bank's own name for it
    const ok = (
      await http
        .post('/accounting/bank-accounts')
        .set(bearer(c.token))
        .send({ name: 'Operations', bankCode: bank.code, accountNumber: '0123456789' })
        .expect(201)
    ).body;
    expect(ok).toMatchObject({
      bankName: bank.name,
      verified: true,
      accountNumber: expect.stringMatching(/6789$/),
    });
    expect(ok.accountHolder).toBe(who.body.accountName);

    // a wrong number never becomes a bank account; a made-up bank is refused too
    const before = (await get(c, '/accounting/bank-accounts')).bankAccounts.length;
    const bad = await http
      .post('/accounting/bank-accounts')
      .set(bearer(c.token))
      .send({ name: 'Typo', bankCode: bank.code, accountNumber: '0123450000' });
    expect(bad.body.code).toBe('ACCOUNT_NOT_FOUND');
    expect(
      (
        await http
          .post('/accounting/bank-accounts')
          .set(bearer(c.token))
          .send({ name: 'Fake', bankCode: '999999', accountNumber: '0123456789' })
      ).body.code,
    ).toBe('UNKNOWN_BANK');
    expect(
      (
        await http
          .post('/accounting/bank-accounts')
          .set(bearer(c.token))
          .send({ name: 'Short', bankCode: bank.code, accountNumber: '12345' })
      ).status,
    ).toBe(422);
    expect((await get(c, '/accounting/bank-accounts')).bankAccounts.length).toBe(before);

    // an account added without a bank code is still allowed, and says it was not verified
    const plain = (
      await http
        .post('/accounting/bank-accounts')
        .set(bearer(c.token))
        .send({ name: 'Old account', bankName: 'Some bank', accountNumber: '9876543210' })
        .expect(201)
    ).body;
    expect(plain).toMatchObject({ verified: false, accountHolder: null });
  });

  it('the main account can be renamed and given a bank and a number, which are checked', async () => {
    const c = await company();
    const main = (await get(c, '/accounting/bank-accounts')).bankAccounts.find(
      (b: { isDefault: boolean }) => b.isDefault,
    );
    expect(main).toMatchObject({ verified: false, accountHolder: null });
    const bank = (await get(c, '/accounting/bank-directory')).banks[0] as {
      code: string;
      name: string;
    };
    const patch = (body: Record<string, unknown>) =>
      http.patch(`/accounting/bank-accounts/${main.id}`).set(bearer(c.token)).send(body);
    expect((await patch({ bankCode: bank.code, accountNumber: '0123450000' })).body.code).toBe(
      'ACCOUNT_NOT_FOUND',
    );
    const ok = (
      await patch({
        name: 'Operations account',
        bankCode: bank.code,
        accountNumber: '0123456789',
      }).expect(200)
    ).body;
    expect(ok).toMatchObject({
      name: 'Operations account',
      bankName: bank.name,
      verified: true,
      accountHolder: 'TEST ACCOUNT HOLDER',
    });
    // a different number with no check must not keep the old holder's name beside it
    const changed = (await patch({ accountNumber: '9999999999' }).expect(200)).body;
    expect(changed).toMatchObject({ verified: false, accountHolder: null });
  });

  it('only people who may add bank accounts can ask the bank', async () => {
    const c = await company();
    const sales = await person(c, 'sales');
    expect((await http.get('/accounting/bank-directory').set(bearer(sales.token))).status).toBe(
      403,
    );
    expect(
      (
        await http
          .post('/accounting/bank-accounts/verify')
          .set(bearer(sales.token))
          .send({ bankCode: '058', accountNumber: '0123456789' })
      ).status,
    ).toBe(403);
  });
});

describe('sales person on a receipt', () => {
  const sale = (c: Co, body: Record<string, unknown> = {}) =>
    http
      .post('/accounting/quick-sales')
      .set(bearer(c.token))
      .send({
        method: 'cash',
        lines: [{ description: 'Rice', quantity: '1', unitPrice: '100000', taxRateBp: 0 }],
        ...body,
      });

  it('is named on the receipt when chosen, and left blank when not', async () => {
    const c = await company();
    const sales = await person(c, 'sales');
    const team = (await get(c, '/accounting/sales-people')).people as Array<{
      id: string;
      name: string;
    }>;
    expect(team.map((p) => p.id)).toContain(sales.userId);
    const named = (
      await sale(c, { salesPersonId: sales.userId })
        .set('Idempotency-Key', 'k-named-1-0123456789abcdef')
        .expect(201)
    ).body;
    expect(named.receipt.salesPerson).toEqual({
      id: sales.userId,
      name: team.find((p) => p.id === sales.userId)!.name,
    });
    // it stays with the receipt: opened again later it still says who
    const again = (await get(c, `/accounting/receipts/${named.receipt.id}`)) as {
      salesPerson: { id: string };
    };
    expect(again.salesPerson.id).toBe(sales.userId);
    // and the receipt's PDF still builds with the name on it
    const pdf = await http
      .get(`/accounting/receipts/${named.receipt.id}/pdf`)
      .set(bearer(c.token))
      .expect(200);
    expect(pdf.headers['content-type']).toContain('pdf');
    const blank = (await sale(c).set('Idempotency-Key', 'k-blank-1-0123456789abcdef').expect(201))
      .body;
    expect(blank.receipt.salesPerson).toBeNull();
  });

  it('refuses someone who is not on the team, works on an ordinary receipt too, and the list is for people who take payments', async () => {
    const c = await company();
    const other = await company();
    const bad = await sale(c, { salesPersonId: other.userId }).set(
      'Idempotency-Key',
      'k-bad-1-0123456789abcdef',
    );
    expect(bad.body).toMatchObject({ code: 'SALES_PERSON_NOT_FOUND' });
    expect(bad.status).toBe(422);
    const cust = await customer(c);
    const d = await draft(c, cust.id, [
      { description: 'Work', quantity: '1', unitPrice: '100000', taxRateBp: 0 },
    ]);
    const inv = (
      await http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(c.token)).expect(200)
    ).body;
    const r = (
      await http
        .post('/accounting/receipts')
        .set(bearer(c.token))
        .send({
          contactId: cust.id,
          receivedDate: TODAY,
          method: 'cash',
          amount: '100000',
          salesPersonId: c.userId,
          allocations: [{ invoiceId: inv.id, amount: '100000' }],
        })
        .expect(201)
    ).body;
    expect(r.salesPerson.id).toBe(c.userId);
    // read-only staff see the sales-by-person report, so they may see the names; ordinary staff may not
    const reader = await person(c, 'read_only');
    expect((await http.get('/accounting/sales-people').set(bearer(reader.token))).status).toBe(200);
    const staff = await person(c, 'staff');
    expect((await http.get('/accounting/sales-people').set(bearer(staff.token))).status).toBe(403);
  });
});

describe('where a bill records what is owed', () => {
  it('names accounts payable on the form, and the payables report totals what is owed to suppliers', async () => {
    const c = await company();
    expect((await get(c, '/accounting/payable-account')).account).toEqual({
      code: '2100',
      name: 'Accounts payable',
    });
    const sup = (
      await http
        .post('/accounting/contacts')
        .set(bearer(c.token))
        .send({ name: 'Mill Ltd', isSupplier: true, isCustomer: false })
        .expect(201)
    ).body;
    const cost = (await accounts(c)).find((a) => a.code === '6200')!;
    const bill = (
      await http
        .post('/accounting/bills')
        .set(bearer(c.token))
        .send({
          contactId: sup.id,
          billDate: TODAY,
          lines: [
            {
              description: 'Rent',
              accountId: cost.id,
              quantity: '1',
              unitPrice: '500000',
              taxRateBp: 0,
            },
          ],
        })
        .expect(201)
    ).body;
    await http.post(`/accounting/bills/${bill.id}/post`).set(bearer(c.token)).expect(200);
    expect((await get(c, `/accounting/bills/${bill.id}`)).payableAccount).toEqual({
      code: '2100',
      name: 'Accounts payable',
    });
    // what the dashboard's "You owe suppliers" card reads
    expect((await get(c, '/accounting/reports/payables-ageing')).totals.net).toBe('500000');
    const reader = await person(c, 'read_only');
    expect((await http.get('/accounting/payable-account').set(bearer(reader.token))).status).toBe(
      403,
    );
  });
});
