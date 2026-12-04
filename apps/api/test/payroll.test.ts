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
const CUR_YEAR = Number(TODAY.slice(0, 4));
const CUR_MONTH = Number(TODAY.slice(5, 7));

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
  const email = `pay${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Payroll Test Co',
      ownerName: 'Payroll Owner',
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

async function secondUser(tenantId: string, roleKey = 'owner'): Promise<Co> {
  const userId = randomUUID();
  await db.run({ tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x',$3,now())`,
      [userId, `${userId}@example.ng`, 'Payroll Approver'],
    );
    const role = await tx.query(`SELECT id FROM roles WHERE key=$1`, [roleKey]);
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
      [randomUUID(), tenantId, userId, role.rows[0].id],
    );
  });
  return {
    tenantId,
    userId,
    token: (await tokens.signAccess({ userId, tenantId, sessionId: randomUUID() })).token,
  };
}

const get = (c: Co, path: string) => http.get(path).set(bearer(c.token));
const post = (c: Co, path: string, body: object) => http.post(path).set(bearer(c.token)).send(body);

describe('Payroll module (M4-S3)', () => {
  it('runs end-to-end payroll: components, structures, assignments, period guards, separation of duties, ledger posting, payment, PDF payslip, bank CSV, and statutory reports', async () => {
    const c = await company();

    // 1. Seeded default components + create a formula component
    const comps = (await get(c, '/payroll/components').expect(200)).body.components;
    expect(comps.length).toBeGreaterThanOrEqual(4);
    const basic = comps.find((x: { code: string }) => x.code === 'BASIC');
    const housing = comps.find((x: { code: string }) => x.code === 'HOUSING');
    const transport = comps.find((x: { code: string }) => x.code === 'TRANSPORT');

    const meal = (
      await post(c, '/payroll/components', {
        code: 'MEAL',
        name: 'Meal Allowance',
        kind: 'earning',
        calcType: 'formula',
        formula: 'min(basic * 0.05, 1000000)',
        isTaxable: true,
        isPensionable: false,
      }).expect(201)
    ).body;

    // 2. Create salary structure
    const struct = (
      await post(c, '/payroll/structures', {
        name: 'Standard Staff',
        lines: [
          { componentId: basic.id, sortOrder: 0 },
          { componentId: housing.id, sortOrder: 1 },
          { componentId: transport.id, sortOrder: 2 },
          { componentId: meal.id, sortOrder: 3 },
        ],
      }).expect(201)
    ).body;

    // 3. Create employee with bank details & assign salary
    const emp = (
      await post(c, '/hr/employees', {
        staffNo: 'PAY-001',
        fullName: 'Musa Abdullahi',
        email: 'musa@example.ng',
        phone: '08031112222',
        hireDate: '2025-01-01',
        bankName: 'Jaiz Bank',
        bankAccountName: 'Musa Abdullahi',
        bankAccountNo: '0098765432',
      }).expect(201)
    ).body;

    await post(c, '/payroll/assignments', {
      employeeId: emp.id,
      structureId: struct.id,
      baseSalary: '20000000', // ₦200,000 basic
      effectiveFrom: '2025-01-01',
    }).expect(201);

    // Overlapping salary assignment refused
    const ov = await post(c, '/payroll/assignments', {
      employeeId: emp.id,
      structureId: struct.id,
      baseSalary: '22000000',
      effectiveFrom: '2025-01-01',
    }).expect(409);
    expect(ov.body.code).toBe('OVERLAPPING_ASSIGNMENT');

    // 4. Future-dated payroll run refused (PAY-005)
    const nextMonth = CUR_MONTH === 12 ? 1 : CUR_MONTH + 1;
    const nextYear = CUR_MONTH === 12 ? CUR_YEAR + 1 : CUR_YEAR;
    const fut = await post(c, '/payroll/runs', {
      periodYear: nextYear,
      periodMonth: nextMonth,
    }).expect(422);
    expect(fut.body.code).toBe('FUTURE_PAYROLL_PERIOD');

    // 5. Create & calculate payroll run for current month
    const run = (
      await post(c, '/payroll/runs', {
        periodYear: CUR_YEAR,
        periodMonth: CUR_MONTH,
      }).expect(201)
    ).body;
    expect(run.status).toBe('calculated');
    expect(run.employeeCount).toBe(1);
    // Basic 200k + Housing 50k + Transport 30k + Meal min(10k, 10k)=10k = 290k (29,000,000 kobo)
    expect(run.totalGross).toBe('29000000');

    // 6. Duplicate active run for same period refused (PAY-004, PAY-005)
    const dup = await post(c, '/payroll/runs', {
      periodYear: CUR_YEAR,
      periodMonth: CUR_MONTH,
    }).expect(409);
    expect(dup.body.code).toBe('DUPLICATE_PAYROLL_RUN');

    // 7. Excessive deduction refused so double-entry ledger can never unbalance
    const badAdj = await post(c, `/payroll/runs/${run.id}/adjustments`, {
      employeeId: emp.id,
      kind: 'deduction',
      label: 'Huge loan',
      amount: '50000000',
    }).expect(422);
    expect(badAdj.body.code).toBe('DEDUCTIONS_EXCEED_GROSS');

    // Add a valid one-off adjustment before approval (PAY-008)
    const withAdj = (
      await post(c, `/payroll/runs/${run.id}/adjustments`, {
        employeeId: emp.id,
        kind: 'earning',
        label: 'Overtime',
        amount: '1000000', // ₦10,000
      }).expect(201)
    ).body;
    expect(withAdj.totalGross).toBe('30000000');
    expect(withAdj.adjustments).toHaveLength(1);

    // 8. Submit for approval; a non-Owner preparer cannot self-approve (PAY-007)
    const preparer = await secondUser(c.tenantId, 'payroll_officer');
    await post(c, `/payroll/runs/${run.id}/submit`, {}).expect(200);
    // Test separation of duties with a non-Owner preparer on the prior period run
    const prevMonth = CUR_MONTH === 1 ? 12 : CUR_MONTH - 1;
    const prevYear = CUR_MONTH === 1 ? CUR_YEAR - 1 : CUR_YEAR;
    const run2 = (
      await post(preparer, '/payroll/runs', {
        periodYear: prevYear,
        periodMonth: prevMonth,
      }).expect(201)
    ).body;
    await post(preparer, `/payroll/runs/${run2.id}/submit`, {}).expect(200);
    const selfApp = await post(preparer, `/payroll/runs/${run2.id}/approve`, {}).expect(403);
    expect(selfApp.body.code).toBe('SEPARATION_OF_DUTIES');

    // 9. Second approver approves -> posts balanced ledger journal (PAY-011)
    const approver = await secondUser(c.tenantId, 'owner');
    const posted = (await post(approver, `/payroll/runs/${run.id}/approve`, {}).expect(200)).body;
    expect(posted.status).toBe('posted');
    expect(posted.postingJournalId).toBeTruthy();

    // Verify ledger journal debits == credits and matches PAYE/Pension/Salaries Payable
    const jLines = await db.forTenant(c.tenantId, async (tx) =>
      tx.query(
        `SELECT a.code, jl.debit, jl.credit
           FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
          WHERE jl.entry_id = $1`,
        [posted.postingJournalId],
      ),
    );
    const sumDr = jLines.rows.reduce((s, r) => s + BigInt(r.debit), 0n);
    const sumCr = jLines.rows.reduce((s, r) => s + BigInt(r.credit), 0n);
    expect(sumDr).toBe(sumCr);
    expect(sumDr).toBe(BigInt(posted.totalGross) + BigInt(posted.totalPensionEmployer));

    const payeLine = jLines.rows.find((r) => r.code === '2410');
    expect(String(payeLine?.credit)).toBe(posted.totalPaye);

    // 10. Mark paid -> posts DR Salaries Payable / CR Bank (PAY-011)
    const paid = (
      await post(approver, `/payroll/runs/${run.id}/pay`, { reference: 'NIP-001' }).expect(200)
    ).body;
    expect(paid.status).toBe('paid');
    expect(paid.paymentJournalId).toBeTruthy();

    // 11. Payslip PDF (PAY-009), email payslips, & Bank payment CSV with decrypted account number (PAY-010)
    const itemId = paid.items[0].id;
    const pdf = await get(c, `/payroll/payslips/${itemId}/pdf`).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');

    const emailed = (await post(c, `/payroll/runs/${run.id}/email-payslips`, {}).expect(200)).body;
    expect(emailed).toMatchObject({ sent: 1, skippedNoEmail: 0, failed: [] });
    const slipMail = mail.last('notification', 'musa@example.ng')!;
    expect(slipMail.attachments).toHaveLength(1);
    expect(slipMail.attachments![0]!.contentType).toBe('application/pdf');
    expect(slipMail.attachments![0]!.content.subarray(0, 4).toString()).toBe('%PDF');
    const afterSend = (await get(c, `/payroll/runs/${run.id}`).expect(200)).body;
    expect(afterSend.items[0].payslipEmailedAt).toBeTruthy();
    expect(afterSend.items[0].employeeEmail).toBe('musa@example.ng');
    expect(afterSend.items[0].employeePhone).toBe('08031112222');
    // only those not yet sent: nobody left
    expect(
      (await post(c, `/payroll/runs/${run.id}/email-payslips`, { onlyUnsent: true }).expect(200))
        .body.sent,
    ).toBe(0);
    // one employee again, on request
    expect(
      (await post(c, `/payroll/runs/${run.id}/email-payslips`, { itemIds: [itemId] }).expect(200))
        .body.sent,
    ).toBe(1);

    const csv = await get(c, `/payroll/runs/${run.id}/bank-file?format=nibss`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('0098765432');
    expect(csv.text).toContain('Musa Abdullahi');

    // 12. Payroll reports agree to the ledger (PAY-012)
    const payeSched = (
      await get(c, `/payroll/reports/statutory?kind=paye&year=${CUR_YEAR}`).expect(200)
    ).body;
    expect(payeSched.totalRemittance).toBe(posted.totalPaye);

    const regXlsx = await get(c, `/payroll/reports/register?year=${CUR_YEAR}&format=xlsx`).expect(
      200,
    );
    expect(regXlsx.headers['content-type']).toContain('spreadsheetml');
  });

  it('enforces tenant isolation across payroll tables', async () => {
    const a = await company();
    const b = await company();

    const compA = (
      await post(a, '/payroll/components', {
        code: 'SECRET_ALLOW',
        name: 'Secret Allowance',
        kind: 'earning',
        calcType: 'fixed',
        defaultAmount: '500000',
      }).expect(201)
    ).body;

    const listB = (await get(b, '/payroll/components').expect(200)).body.components;
    expect(listB.some((x: { id: string }) => x.id === compA.id)).toBe(false);
  });
});
