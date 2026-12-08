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
  const email = `hr${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'HR Test Co',
      ownerName: 'HR Owner',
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

const get = (c: Co, path: string) => http.get(path).set(bearer(c.token));
const post = (c: Co, path: string, body: object) => http.post(path).set(bearer(c.token)).send(body);
const patch = (c: Co, path: string, body: object) =>
  http.patch(path).set(bearer(c.token)).send(body);

async function secondUser(tenantId: string, roleKey = 'owner'): Promise<Co> {
  const userId = randomUUID();
  await db.run({ tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x',$3,now())`,
      [userId, `${userId}@example.ng`, 'HR Approver'],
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

describe('HR module (M4-S2)', () => {
  it('manages departments, designations, employees, unique staff numbers, masked bank details, and CSV import', async () => {
    const c = await company();

    const dept = (await post(c, '/hr/departments', { code: 'OPS', name: 'Operations' }).expect(201))
      .body;
    const desig = (await post(c, '/hr/designations', { name: 'Store Manager' }).expect(201)).body;

    const emp = (
      await post(c, '/hr/employees', {
        staffNo: 'EMP-001',
        fullName: 'Amina Yusuf',
        email: 'amina@example.ng',
        departmentId: dept.id,
        designationId: desig.id,
        hireDate: TODAY,
        bankName: 'Jaiz Bank',
        bankAccountName: 'Amina Yusuf',
        bankAccountNo: '0012345678',
      }).expect(201)
    ).body;

    expect(emp).toMatchObject({
      staffNo: 'EMP-001',
      fullName: 'Amina Yusuf',
      departmentName: 'Operations',
      designationName: 'Store Manager',
      bankAccountMasked: '******5678',
    });

    const rawEmp = await db.forTenant(c.tenantId, async (tx) =>
      tx.query(
        `SELECT bank_account_no, bank_account_no_enc, bank_account_last4 FROM employees WHERE id=$1`,
        [emp.id],
      ),
    );
    expect(rawEmp.rows[0].bank_account_no).toBeNull();
    expect(rawEmp.rows[0].bank_account_no_enc).toBeTruthy();
    expect(rawEmp.rows[0].bank_account_last4).toBe('5678');

    // Duplicate staff number rejected
    const dup = await post(c, '/hr/employees', {
      staffNo: 'emp-001',
      fullName: 'Another Person',
      hireDate: TODAY,
    }).expect(409);
    expect(dup.body.code).toBe('DUPLICATE_STAFF_NO');

    // CSV import preview & commit
    const csv = [
      'Staff No,Full Name,Email,Department,Designation,Hire Date',
      'EMP-002,Ibrahim Musa,ibrahim@example.ng,Finance,Accountant,2026-01-10',
      'EMP-001,Duplicate Staff,dup@example.ng,Operations,Clerk,2026-01-10',
      'EMP-003,X,bad-email,Finance,Clerk,2026-01-10',
    ].join('\n');

    const prev = (await post(c, '/hr/employees/import', { csv, commit: false }).expect(200)).body;
    expect(prev.summary).toMatchObject({ total: 3, valid: 1, duplicates: 1, invalid: 1 });

    const done = (await post(c, '/hr/employees/import', { csv, commit: true }).expect(200)).body;
    expect(done.imported).toBe(1);

    // Headcount report & exports
    const hc = (await get(c, '/hr/reports/headcount').expect(200)).body;
    expect(hc.totalCurrent).toBe(3); // the two added here, and the owner (every member is an employee)
    const xlsx = await get(c, '/hr/reports/headcount?format=xlsx').expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
  });

  it('handles leave types, balance checks, overlap detection, approval, and attendance clock-in/out', async () => {
    const c = await company();

    const emp1 = (
      await post(c, '/hr/employees', {
        staffNo: 'STF-10',
        fullName: 'Zainab Bello',
        hireDate: TODAY,
      }).expect(201)
    ).body;
    const emp2 = (
      await post(c, '/hr/employees', {
        staffNo: 'STF-11',
        fullName: 'Chidi Okafor',
        hireDate: TODAY,
      }).expect(201)
    ).body;

    // Default leave types seeded lazily
    const types = (await get(c, '/hr/leave-types').expect(200)).body.leaveTypes;
    const annual = types.find((t: { name: string }) => t.name === 'Annual Leave');
    expect(annual.daysPerYear).toBe(20);

    // Request 5 working days (Mon 2026-11-23 to Fri 2026-11-27)
    const lr1 = (
      await post(c, '/hr/leave-requests', {
        employeeId: emp1.id,
        leaveTypeId: annual.id,
        startDate: '2026-11-23',
        endDate: '2026-11-27',
        reason: 'Family trip',
      }).expect(201)
    ).body;
    expect(lr1.days).toBe(5);

    // Overlapping self-request refused
    await post(c, '/hr/leave-requests', {
      employeeId: emp1.id,
      leaveTypeId: annual.id,
      startDate: '2026-11-25',
      endDate: '2026-11-26',
    }).expect(409);

    // Separation of duties: a non-Owner creator cannot self-approve their own leave request
    const hrOfficer = await secondUser(c.tenantId, 'hr_officer');
    const lr2 = (
      await post(hrOfficer, '/hr/leave-requests', {
        employeeId: emp1.id,
        leaveTypeId: annual.id,
        startDate: '2026-12-07',
        endDate: '2026-12-08',
        reason: 'Personal',
      }).expect(201)
    ).body;
    const selfApprove = await post(hrOfficer, `/hr/leave-requests/${lr2.id}/approve`, {
      note: 'Self',
    }).expect(403);
    expect(selfApprove.body.code).toBe('SEPARATION_OF_DUTIES');
    await post(c, `/hr/leave-requests/${lr2.id}/reject`, { note: 'Cleanup' }).expect(200);

    // A second approver approves lr1 -> workflow hook deducts remaining balance from 20 to 15
    const approver = await secondUser(c.tenantId, 'owner');
    await post(approver, `/hr/leave-requests/${lr1.id}/approve`, { note: 'Enjoy' }).expect(200);
    const bals = (await get(c, `/hr/employees/${emp1.id}/leave-balances?year=2026`).expect(200))
      .body.balances;
    const annBal = bals.find((b: { leaveTypeName: string }) => b.leaveTypeName === 'Annual Leave');
    expect(annBal).toMatchObject({ entitled: 20, used: 5, remaining: 15 });

    // Second employee requesting overlapping dates gets flagged overlapsApproved=true
    await post(c, '/hr/leave-requests', {
      employeeId: emp2.id,
      leaveTypeId: annual.id,
      startDate: '2026-11-24',
      endDate: '2026-11-26',
    }).expect(201);
    const list = (await get(c, '/hr/leave-requests').expect(200)).body.requests;
    const emp2Req = list.find((r: { employeeId: string }) => r.employeeId === emp2.id);
    expect(emp2Req.overlapsApproved).toBe(true);

    // Attendance clock-in & clock-out
    const cin = (await post(c, '/hr/attendance/clock-in', { employeeId: emp1.id }).expect(201))
      .body;
    expect(cin.employeeId).toBe(emp1.id);
    // Double clock-in refused
    await post(c, '/hr/attendance/clock-in', { employeeId: emp1.id }).expect(409);
    const cout = (await post(c, '/hr/attendance/clock-out', { employeeId: emp1.id }).expect(200))
      .body;
    expect(cout.clockOut).toBeTruthy();

    // Attendance summary report & PDF export
    const attRep = (await get(c, '/hr/reports/attendance-summary').expect(200)).body;
    expect(attRep.rows).toHaveLength(3); // both employees, and the owner
    const pdf = await get(c, '/hr/reports/attendance-summary?format=pdf').expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');

    // Bulk attendance CSV upload (preview + commit)
    const attCsv = [
      'Staff No,Date,Clock In,Clock Out,Note',
      'STF-10,2026-11-20,08:50,17:15,On time',
      'UNKNOWN,2026-11-20,09:00,17:00,Missing staff',
    ].join('\n');
    const attPrev = (
      await post(c, '/hr/attendance/import', { csv: attCsv, commit: false }).expect(200)
    ).body;
    expect(attPrev.summary).toMatchObject({ total: 2, valid: 1, invalid: 1 });
    const attDone = (
      await post(c, '/hr/attendance/import', { csv: attCsv, commit: true }).expect(200)
    ).body;
    expect(attDone.imported).toBe(1);
  });

  it('enforces tenant isolation across HR tables', async () => {
    const a = await company();
    const b = await company();
    const empA = (
      await post(a, '/hr/employees', {
        staffNo: 'ISO-1',
        fullName: 'Secret Employee',
        hireDate: TODAY,
      }).expect(201)
    ).body;

    await get(b, `/hr/employees/${empA.id}`).expect(404);
    await patch(b, `/hr/employees/${empA.id}`, { fullName: 'Hacked' }).expect(404);
    const listB = (await get(b, '/hr/employees').expect(200)).body.employees;
    // only B's own people: its owner, who is an employee like every member
    expect(listB.map((e: { id: string }) => e.id)).not.toContain(empA.id);
    expect(listB).toHaveLength(1);
  });

  it('an announcement to all staff reaches every other active member', async () => {
    const c = await company();
    const colleague = await secondUser(c.tenantId);
    const created = await post(c, '/hr/announcements', {
      title: 'Office closed Friday',
      body: 'The office is closed for the public holiday.',
      audience: 'all',
    });
    expect(created.status, JSON.stringify(created.body)).toBeLessThan(300);
    const notes = await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT user_id FROM notifications WHERE user_id = ANY($1::uuid[])`, [
        [colleague.userId, c.userId],
      ]),
    );
    const to = notes.rows.map((r) => r.user_id);
    expect(to).toContain(colleague.userId);
    expect(to).not.toContain(c.userId); // not the author
  });
});
