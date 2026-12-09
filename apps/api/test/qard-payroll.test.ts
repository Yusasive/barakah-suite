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
const MONTH_START = `${TODAY.slice(0, 7)}-01`;
const NEXT_MONTH_START =
  CUR_MONTH === 12
    ? `${CUR_YEAR + 1}-01-01`
    : `${CUR_YEAR}-${String(CUR_MONTH + 1).padStart(2, '0')}-01`;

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
  const email = `qard${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Qard Payroll Co',
      ownerName: 'Qard Owner',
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

async function approver(tenantId: string): Promise<Co> {
  const userId = randomUUID();
  await db.run({ tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x',$3,now())`,
      [userId, `${userId}@example.ng`, 'Payroll Approver'],
    );
    const role = await tx.query(`SELECT id FROM roles WHERE key='owner'`);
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

async function employee(c: Co, structureId: string, staffNo: string, name: string) {
  const emp = (
    await post(c, '/hr/employees', {
      staffNo,
      fullName: name,
      hireDate: '2025-01-01',
    }).expect(201)
  ).body;
  await post(c, '/payroll/assignments', {
    employeeId: emp.id,
    structureId,
    baseSalary: '20000000', // NGN 200,000
    effectiveFrom: '2025-01-01',
  }).expect(201);
  return emp as { id: string };
}

describe('Qard Hasan to staff, repaid through payroll', () => {
  it('deducts the monthly repayment from the month it starts and records it on the loan when the run is approved', async () => {
    const c = await company();
    const basic = (await get(c, '/payroll/components').expect(200)).body.components.find(
      (x: { code: string }) => x.code === 'BASIC',
    );
    const struct = (
      await post(c, '/payroll/structures', {
        name: 'Basic only',
        lines: [{ componentId: basic.id, sortOrder: 0 }],
      }).expect(201)
    ).body;
    const aisha = await employee(c, struct.id, 'Q-001', 'Aisha Bello');
    const bala = await employee(c, struct.id, 'Q-002', 'Bala Sani');
    const chika = await employee(c, struct.id, 'Q-003', 'Chika Obi');

    // a rate more than the loan, or repayment before the loan, is refused
    await post(c, '/islamic/qard-hasan', {
      employeeId: aisha.id,
      principalKobo: '1000000',
      monthlyRepaymentKobo: '2000000',
      disbursedDate: '2025-01-01',
      firstDueDate: MONTH_START,
      purpose: 'Too fast',
    }).expect(400);
    await post(c, '/islamic/qard-hasan', {
      employeeId: aisha.id,
      principalKobo: '1000000',
      monthlyRepaymentKobo: '500000',
      disbursedDate: MONTH_START,
      firstDueDate: '2025-01-01',
      purpose: 'Backwards',
    }).expect(400);

    // NGN 250,000 at NGN 100,000 a month: three months, the last NGN 50,000
    const loan = (
      await post(c, '/islamic/qard-hasan', {
        employeeId: aisha.id,
        principalKobo: '25000000',
        monthlyRepaymentKobo: '10000000',
        disbursedDate: MONTH_START,
        firstDueDate: MONTH_START,
        purpose: 'School fees',
      }).expect(201)
    ).body;
    expect(loan.tenureMonths).toBe(3);
    expect(loan.schedule.map((s: { amountDueKobo: string }) => s.amountDueKobo)).toEqual([
      '10000000',
      '10000000',
      '5000000',
    ]);

    // paid back directly, not through payroll: never deducted
    await post(c, '/islamic/qard-hasan', {
      employeeId: bala.id,
      principalKobo: '5000000',
      monthlyRepaymentKobo: '1000000',
      disbursedDate: '2025-01-01',
      firstDueDate: MONTH_START,
      purpose: 'Rent',
      deductViaPayroll: false,
    }).expect(201);
    // starts next month: not deducted this month
    await post(c, '/islamic/qard-hasan', {
      employeeId: chika.id,
      principalKobo: '5000000',
      monthlyRepaymentKobo: '1000000',
      disbursedDate: MONTH_START,
      firstDueDate: NEXT_MONTH_START,
      purpose: 'Medical',
    }).expect(201);

    const listed = (await get(c, '/islamic/qard-hasan').expect(200)).body.loans;
    const mine = listed.find((l: { id: string }) => l.id === loan.id);
    expect(mine.monthly_repayment_kobo).toBe('10000000');
    expect(mine.deduct_via_payroll).toBe(true);
    expect(mine.first_due_date).toBe(MONTH_START);

    const run = (
      await post(c, '/payroll/runs', { periodYear: CUR_YEAR, periodMonth: CUR_MONTH }).expect(201)
    ).body;
    const items = await db.forTenant(c.tenantId, (tx) =>
      tx.query(
        `SELECT employee_id, other_deductions::text, lines_json FROM payroll_run_items WHERE run_id=$1`,
        [run.id],
      ),
    );
    const qardLine = (empId: string) =>
      (
        items.rows.find((r) => r.employee_id === empId)!.lines_json as Array<{
          label: string;
          amount: string;
        }>
      ).find((l) => l.label.startsWith('Qard Hasan repayment'));
    expect(qardLine(aisha.id)?.amount).toBe('10000000');
    expect(qardLine(bala.id)).toBeUndefined();
    expect(qardLine(chika.id)).toBeUndefined();

    // A tenant from before EMP_PAYABLE was provisioned has no mapping: approving must still work.
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(`DELETE FROM account_mappings WHERE key='EMP_PAYABLE'`),
    );
    await post(c, `/payroll/runs/${run.id}/adjustments`, {
      employeeId: bala.id,
      kind: 'deduction',
      label: 'Canteen',
      amount: '300000',
    }).expect(201);

    await post(c, `/payroll/runs/${run.id}/submit`, {}).expect(200);
    const posted = (
      await post(await approver(c.tenantId), `/payroll/runs/${run.id}/approve`, {}).expect(200)
    ).body;
    expect(posted.status).toBe('posted');

    const after = await db.forTenant(c.tenantId, async (tx) => ({
      loan: (
        await tx.query(`SELECT repaid_kobo::text, status FROM qard_hasan_loans WHERE id=$1`, [
          loan.id,
        ])
      ).rows[0],
      repayments: (
        await tx.query(
          `SELECT amount_kobo::text, method, reference FROM qard_hasan_repayments WHERE loan_id=$1`,
          [loan.id],
        )
      ).rows,
      lines: (
        await tx.query(
          `SELECT a.code, a.subtype, jl.debit::text, jl.credit::text
             FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
            WHERE jl.entry_id = $1`,
          [posted.postingJournalId],
        )
      ).rows,
      empPayable: (await tx.query(`SELECT 1 FROM account_mappings WHERE key='EMP_PAYABLE'`))
        .rowCount,
    }));
    expect(after.loan).toEqual({ repaid_kobo: '10000000', status: 'active' });
    expect(after.repayments).toEqual([
      { amount_kobo: '10000000', method: 'payroll_deduction', reference: posted.number },
    ]);
    const dr = after.lines.reduce((s, l) => s + BigInt(l.debit), 0n);
    const cr = after.lines.reduce((s, l) => s + BigInt(l.credit), 0n);
    expect(dr).toBe(cr);
    expect(after.lines.find((l) => l.subtype === 'qard_staff_receivable')?.credit).toBe('10000000');
    expect(after.lines.find((l) => l.code === '2150')?.credit).toBe('300000');
    expect(after.empPayable).toBe(1);

    // The ledger follows the loan: lent 250,000 (DR), 100,000 back through payroll, 50,000 paid directly.
    const receivable = () =>
      db.forTenant(c.tenantId, async (tx) =>
        String(
          (
            await tx.query(
              `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
                 FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
                 JOIN qard_hasan_loans q ON q.entry_id = jl.entry_id OR jl.entry_id IN (
                        SELECT entry_id FROM qard_hasan_repayments WHERE loan_id = q.id AND entry_id IS NOT NULL)
                WHERE a.subtype = 'qard_staff_receivable' AND q.id = $1`,
              [loan.id],
            )
          ).rows[0].bal,
        ),
      );
    expect(await receivable()).toBe('15000000');
    await post(c, `/islamic/qard-hasan/${loan.id}/repayments`, {
      amountKobo: '5000000',
      paidDate: TODAY,
      method: 'bank_transfer',
    }).expect(201);
    expect(await receivable()).toBe('10000000');
  });

  it('never takes pay below zero: the repayment shrinks to what the salary can carry', async () => {
    const c = await company();
    const basic = (await get(c, '/payroll/components').expect(200)).body.components.find(
      (x: { code: string }) => x.code === 'BASIC',
    );
    const struct = (
      await post(c, '/payroll/structures', {
        name: 'Basic only',
        lines: [{ componentId: basic.id, sortOrder: 0 }],
      }).expect(201)
    ).body;
    const emp = await employee(c, struct.id, 'Q-101', 'Dauda Musa');
    // NGN 500,000 a month against a NGN 200,000 salary
    await post(c, '/islamic/qard-hasan', {
      employeeId: emp.id,
      principalKobo: '100000000',
      monthlyRepaymentKobo: '50000000',
      disbursedDate: '2025-01-01',
      firstDueDate: MONTH_START,
      purpose: 'House',
    }).expect(201);

    const run = (
      await post(c, '/payroll/runs', { periodYear: CUR_YEAR, periodMonth: CUR_MONTH }).expect(201)
    ).body;
    expect(BigInt(run.totalNet)).toBe(0n);
    const ded = await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT amount_kobo::text FROM payroll_qard_deductions WHERE run_id=$1`, [run.id]),
    );
    expect(BigInt(ded.rows[0].amount_kobo)).toBeGreaterThan(0n);
    expect(BigInt(ded.rows[0].amount_kobo)).toBeLessThan(50000000n);
  });
});
