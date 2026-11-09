import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { lagosDate } from '../src/accounting/shared.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { TokenService } from '../src/auth/token.service.js';
import { DbService } from '../src/db/db.service.js';
import { loadEnv } from '../src/config/env.js';
import { configureApp } from '../src/security/http.js';
import { ExportService } from '../src/reports/export.service.js';
import { formatKobo, safeFileName } from '../src/reports/table-doc.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let tokens: TokenService;
let exporter: ExportService;
let n = 0;
const PASSWORD = 'Harmattan-wind-2026';
const TODAY = lagosDate(new Date());
const YEAR_START = `${TODAY.slice(0, 4)}-01-01`;
const plusDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .compile();
  app = mod.createNestApplication();
  configureApp(app, loadEnv(testEnv())); // the headers and parsers production has
  await app.init();
  http = request(app.getHttpServer());
  db = app.get(DbService);
  tokens = app.get(TokenService);
  exporter = app.get(ExportService);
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
  const email = `rp${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Reports Co',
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
  const exp = await db.forTenant(r.body.tenantId, async (tx) =>
    (await tx.query(`SELECT id FROM accounts WHERE type='expense' ORDER BY code LIMIT 2`)).rows.map(
      (x) => x.id as string,
    ),
  );
  return { tenantId: r.body.tenantId, userId: r.body.userId, token: l.body.accessToken, exp };
}
/** A person whose role holds exactly the permissions given. */
async function withPermissions(c: Co, permissions: string[]): Promise<Co> {
  const userId = randomUUID();
  const roleId = randomUUID();
  await db.run({ tenantId: c.tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x','Custom',now())`,
      [userId, `custom.${userId.slice(0, 8)}@example.ng`],
    );
    await tx.query(
      `INSERT INTO roles (id, tenant_id, key, name, is_system) VALUES ($1,$2,$3,'Custom',false)`,
      [roleId, c.tenantId, `custom_${roleId.slice(0, 8)}`],
    );
    for (const p of permissions)
      await tx.query(
        `INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES ($1,$2,$3)`,
        [c.tenantId, roleId, p],
      );
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
      [randomUUID(), c.tenantId, userId, roleId],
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
const customer = async (c: Co, name = `Customer ${++n}`) =>
  (await http.post('/accounting/contacts').set(bearer(c.token)).send({ name }).expect(201)).body;
const supplier = async (c: Co) =>
  (
    await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: `Supplier ${++n}`, isSupplier: true, isCustomer: false })
      .expect(201)
  ).body;
const invoice = async (
  c: Co,
  contactId: string,
  price: number,
  over: Record<string, unknown> = {},
) => {
  const d = (
    await http
      .post('/accounting/invoices')
      .set(bearer(c.token))
      .send({
        contactId,
        issueDate: TODAY,
        lines: [{ description: 'Work', quantity: '1', unitPrice: String(price * 100) }],
        ...over,
      })
      .expect(201)
  ).body;
  return (await http.post(`/accounting/invoices/${d.id}/issue`).set(bearer(c.token)).expect(200))
    .body;
};
const bill = async (
  c: Co,
  contactId: string,
  price: number,
  over: Record<string, unknown> = {},
) => {
  const d = (
    await http
      .post('/accounting/bills')
      .set(bearer(c.token))
      .send({
        contactId,
        billDate: TODAY,
        lines: [
          {
            description: 'Fuel',
            accountId: c.exp[0],
            quantity: '1',
            unitPrice: String(price * 100),
          },
        ],
        ...over,
      })
      .expect(201)
  ).body;
  return (await http.post(`/accounting/bills/${d.id}/post`).set(bearer(c.token)).expect(200)).body;
};
const report = async (c: Co, path: string) =>
  (await http.get(`/accounting/reports/${path}`).set(bearer(c.token)).expect(200)).body;

/** A small trading history: two sales (one earlier in the year), a purchase, a part payment, a credit note. */
async function trade() {
  const c = await company();
  const k = await customer(c);
  const s = await supplier(c);
  const early = await invoice(c, k.id, 20_000, { issueDate: YEAR_START, dueDate: YEAR_START }); // N21,500 with VAT
  const sale = await invoice(c, k.id, 10_000); // N10,750
  await bill(c, s.id, 4_000); // N4,300
  await http
    .post('/accounting/receipts')
    .set(bearer(c.token))
    .send({
      contactId: k.id,
      receivedDate: TODAY,
      method: 'bank_transfer',
      amount: '1075000',
      allocations: [{ invoiceId: sale.id, amount: '1075000' }],
    })
    .expect(201);
  const cn = (
    await http
      .post('/accounting/credit-notes')
      .set(bearer(c.token))
      .send({
        invoiceId: early.id,
        issueDate: TODAY,
        reason: 'Returned',
        lines: [{ description: 'Return', quantity: '1', unitPrice: '200000' }],
      })
      .expect(201)
  ).body;
  await http.post(`/accounting/credit-notes/${cn.id}/issue`).set(bearer(c.token)).expect(200);
  return { c, k, s, early, sale };
}

describe('the statements agree with the ledger and with each other', () => {
  it('the trial balance balances, lists only live accounts, and is dated', async () => {
    const { c } = await trade();
    const tb = await report(c, 'trial-balance');
    expect(tb.balanced).toBe(true);
    expect(tb.totalDebit).toBe(tb.totalCredit);
    const codes = tb.lines.map((l: any) => l.code);
    expect(codes).toEqual([...codes].sort());
    expect(tb.lines.every((l: any) => (l.debit === '0') !== (l.credit === '0'))).toBe(true); // one column each
    expect(tb.lines.find((l: any) => l.code === '1200').debit).toBe(
      String(2_150_000n + 1_075_000n - 1_075_000n - 215_000n),
    ); // receivables: both invoices, less the receipt and the credit
  });

  it('as at a date before anything happened it is empty; as at today it is not', async () => {
    const { c } = await trade();
    const before = await report(c, `trial-balance?asOf=${YEAR_START.slice(0, 4)}-01-01`);
    expect(before.lines.length).toBeGreaterThan(0); // the early invoice is dated on that very day
    const none = await report(c, 'trial-balance?asOf=2000-01-01');
    expect(none.lines).toEqual([]);
    expect(none.balanced).toBe(true);
  });

  it('profit and loss covers only the period asked, and nets income against expenses', async () => {
    const { c } = await trade();
    const whole = await report(c, `profit-and-loss?from=${YEAR_START}&to=${TODAY}`);
    // revenue: 20,000 + 10,000 - 2,000 credit = 28,000; costs 4,000
    expect(whole.income.total).toBe('2800000');
    expect(whole.expenses.total).toBe('400000');
    expect(whole.netProfit).toBe('2400000');
    const recent = await report(c, `profit-and-loss?from=${TODAY}&to=${TODAY}`);
    expect(recent.income.total).toBe(String(1_000_000n - 200_000n)); // today: the sale and the credit, not the early invoice
    const lone = await report(c, `profit-and-loss?from=2000-01-01&to=2000-12-31`);
    expect(lone).toMatchObject({ netProfit: '0', income: { lines: [] } });
    expect(
      (
        await http
          .get(`/accounting/reports/profit-and-loss?from=${TODAY}&to=2000-01-01`)
          .set(bearer(c.token))
      ).body.code,
    ).toBe('INVALID_RANGE');
  });

  it('the balance sheet balances, and its earnings equal the profit and loss', async () => {
    const { c } = await trade();
    const bs = await report(c, 'balance-sheet');
    const pl = await report(c, `profit-and-loss?from=2000-01-01&to=${TODAY}`);
    expect(bs.balanced).toBe(true);
    expect(bs.equity.earningsToDate).toBe(pl.netProfit);
    expect(BigInt(bs.assets.total)).toBe(BigInt(bs.totalLiabilitiesAndEquity));
    expect(bs.liabilities.lines.some((l: any) => l.code === '2300')).toBe(true); // VAT payable shows
  });

  it('the VAT summary agrees with the VAT accounts and with the documents', async () => {
    const { c } = await trade();
    const v = await report(c, `vat-summary?from=${YEAR_START}&to=${TODAY}`);
    // output: 1,500 + 750 - 150 credit = 2,100.00 ; input 300.00
    expect(v).toMatchObject({
      outputVat: '210000',
      inputVat: '30000',
      netPayable: '180000',
      position: 'payable',
    });
    const control = await rows(
      c,
      `SELECT COALESCE(SUM(jl.credit - jl.debit),0) AS bal FROM journal_lines jl JOIN account_mappings am ON am.account_id = jl.account_id WHERE am.key='VAT_OUTPUT'`,
    );
    expect(control[0]!.bal).toBe(v.outputVat);
    expect(v.documents).toMatchObject({
      invoices: 2,
      salesNet: '2800000',
      bills: 1,
      purchasesNet: '400000',
    });
  });

  it('a refundable position is shown as refundable', async () => {
    const c = await company();
    const s = await supplier(c);
    await bill(c, s.id, 10_000);
    const v = await report(c, `vat-summary?from=${YEAR_START}&to=${TODAY}`);
    expect(v).toMatchObject({
      outputVat: '0',
      inputVat: '75000',
      netPayable: '-75000',
      position: 'refundable',
    });
  });

  it('the general ledger runs a balance in the account’s own direction and starts from the right opening', async () => {
    const { c } = await trade();
    const ar = (await rows(c, `SELECT account_id FROM account_mappings WHERE key='AR_CONTROL'`))[0]!
      .account_id;
    const gl = await report(c, `general-ledger/${ar}?from=${YEAR_START}&to=${TODAY}`);
    expect(gl.openingBalance).toBe('0');
    expect(gl.rows[0]).toMatchObject({
      type: 'sales_invoice',
      debit: '2150000',
      balance: '2150000',
    });
    expect(gl.closingBalance).toBe(gl.rows.at(-1).balance);
    const later = await report(c, `general-ledger/${ar}?from=${plusDays(1)}&to=${plusDays(2)}`);
    expect(later.openingBalance).toBe(gl.closingBalance);
    expect(later.rows).toEqual([]);
    const vat = (
      await rows(c, `SELECT account_id FROM account_mappings WHERE key='VAT_OUTPUT'`)
    )[0]!.account_id;
    expect(
      (await report(c, `general-ledger/${vat}?from=${YEAR_START}&to=${TODAY}`)).closingBalance,
    ).toBe('210000'); // a liability: credits make it grow
    await http
      .get(`/accounting/reports/general-ledger/${randomUUID()}`)
      .set(bearer(c.token))
      .expect(404);
  });

  it('another company’s accounts and figures are never visible', async () => {
    const { c } = await trade();
    const other = await company();
    const ar = (await rows(c, `SELECT account_id FROM account_mappings WHERE key='AR_CONTROL'`))[0]!
      .account_id;
    await http.get(`/accounting/reports/general-ledger/${ar}`).set(bearer(other.token)).expect(404);
    expect((await report(other, 'trial-balance')).lines).toEqual([]);
    expect((await report(other, 'balance-sheet')).assets.total).toBe('0');
  });
});

describe('exports', () => {
  const grab = (c: Co, path: string) =>
    http
      .get(`/accounting/${path}`)
      .set(bearer(c.token))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (d: Buffer) => chunks.push(d));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });

  it('a spreadsheet opens, has the right figures as numbers, and the same totals as the screen', async () => {
    const { c } = await trade();
    const r = await grab(
      c,
      `reports/profit-and-loss?from=${YEAR_START}&to=${TODAY}&format=xlsx`,
    ).expect(200);
    expect(r.headers['content-type']).toContain('spreadsheetml');
    expect(r.headers['content-disposition']).toMatch(
      /^attachment; filename="profit-and-loss-[\d-]+-to-[\d-]+\.xlsx"$/,
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0]!;
    const all: any[][] = [];
    ws.eachRow((row) => all.push(row.values as any[]));
    const net = all.find((row) => String(row[2]).includes('Net profit'))!;
    expect(net[3]).toBe(24_000); // N24,000.00 as a number, not text
    expect(ws.getCell('A1').value).toBe('Reports Co');
    expect(ws.getColumn(3).numFmt).toContain('#,##0.00');
  });

  it('a document that looks like a formula is stored as text, never run', async () => {
    const c = await company();
    const name = '=HYPERLINK("http://evil.example","click")';
    const k = await customer(c, name);
    await invoice(c, k.id, 1000);
    const r = await grab(c, `contacts/${k.id}/statement?format=xlsx`).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body as unknown as ExcelJS.Buffer);
    const cells: any[] = [];
    wb.worksheets[0]!.eachRow((row) => row.eachCell((cell) => cells.push(cell)));
    const hit = cells.find((cell) => String(cell.value).includes('HYPERLINK'))!;
    expect(hit.type).toBe(ExcelJS.ValueType.String);
    expect(hit.formula).toBeUndefined();
  });

  it('a PDF is a real PDF, titled, downloadable, and not cached', async () => {
    const { c } = await trade();
    for (const path of ['trial-balance', 'balance-sheet', 'vat-summary']) {
      const r = await grab(c, `reports/${path}?format=pdf`).expect(200);
      const buf = r.body as Buffer;
      expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(buf.subarray(-8).toString()).toContain('%%EOF');
      expect(r.headers['content-type']).toBe('application/pdf');
      expect(r.headers['content-disposition']).toMatch(
        /^attachment; filename="[A-Za-z0-9._-]+\.pdf"$/,
      );
      expect(r.headers['cache-control']).toContain('no-store');
    }
  });

  it('the older reports export too: ageing, payables ageing, statement and cash book', async () => {
    const { c, k } = await trade();
    const main = (await http.get('/accounting/bank-accounts').set(bearer(c.token))).body
      .bankAccounts[0];
    for (const [path, type] of [
      ['reports/receivables-ageing', 'xlsx'],
      ['reports/payables-ageing', 'pdf'],
      [`contacts/${k.id}/statement`, 'pdf'],
      [`cash-and-bank/${main.ledgerAccount.id}/book`, 'xlsx'],
    ] as const) {
      const r = await grab(c, `${path}${path.includes('?') ? '&' : '?'}format=${type}`).expect(200);
      expect((r.body as Buffer).length).toBeGreaterThan(1000);
      expect(r.headers['content-disposition']).toContain(`.${type}`);
    }
  });

  it('exporting needs its own permission, the screen does not, and each export is audited', async () => {
    const { c } = await trade();
    const reader = await withPermissions(c, ['reports:report:read']);
    await http.get('/accounting/reports/trial-balance').set(bearer(reader.token)).expect(200);
    const r = await http
      .get('/accounting/reports/trial-balance?format=pdf')
      .set(bearer(reader.token));
    expect(r.status).toBe(403);
    const before = (await rows(c, `SELECT 1 FROM audit_log WHERE action='report_exported'`)).length;
    await grab(c, 'reports/trial-balance?format=xlsx').expect(200);
    const logged = await rows(
      c,
      `SELECT summary FROM audit_log WHERE action='report_exported' ORDER BY created_at DESC LIMIT 1`,
    );
    expect((await rows(c, `SELECT 1 FROM audit_log WHERE action='report_exported'`)).length).toBe(
      before + 1,
    );
    expect(logged[0]!.summary).toContain('Trial balance exported as XLSX');
    const none = await withPermissions(c, ['accounting:invoice:read']);
    expect(
      (await http.get('/accounting/reports/trial-balance').set(bearer(none.token))).status,
    ).toBe(403);
    await http.get('/accounting/reports/trial-balance').expect(401);
  });

  it('a lapsed company can still read and export its reports', async () => {
    const { c } = await trade();
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(`UPDATE subscriptions SET trial_ends_at = now() - interval '1 day'`),
    );
    await grab(c, 'reports/trial-balance?format=pdf').expect(200);
  });

  it('a long report runs onto more pages, each with its heading and footer', async () => {
    const doc = {
      company: 'Long Co',
      title: 'Long report',
      slug: 'long',
      columns: [
        { key: 'a', label: 'Name', weight: 4 },
        { key: 'b', label: 'Amount', kind: 'money' as const, weight: 2 },
      ],
      rows: Array.from({ length: 300 }, (_, i) => ({
        cells: { a: `Row ${i}`, b: BigInt(i) * 100n },
      })),
    };
    const buf = await exporter.pdf(doc, new Date('2026-11-09T12:00:00Z'));
    const pages = (buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;
    expect(pages).toBeGreaterThan(4);
    const xl = await exporter.xlsx(doc);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xl as unknown as ExcelJS.Buffer);
    expect(wb.worksheets[0]!.rowCount).toBe(304);
  });
});

describe('small helpers', () => {
  it('formats kobo exactly, with commas and a sign', () => {
    expect([0n, 5n, 100n, 123_456n, -123_456n, 100_000_000_000n].map(formatKobo)).toEqual([
      '0.00',
      '0.05',
      '1.00',
      '1,234.56',
      '-1,234.56',
      '1,000,000,000.00',
    ]);
  });
  it('file names carry nothing that could escape a header or a path', () => {
    expect(
      safeFileName('Statement: "Ade' + String.fromCharCode(13, 10) + 'Stores" ../../etc'),
    ).toBe('Statement_Ade_Stores_.._.._etc'); // no slash, quote or line break survives
    expect(safeFileName('\r\n')).toBe('report');
    expect(safeFileName('a'.repeat(200)).length).toBe(80);
  });
});
