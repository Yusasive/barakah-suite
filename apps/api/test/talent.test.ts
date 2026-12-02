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
import { HrReminderJobs } from '../src/hr/hr-reminders.jobs.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let tokens: TokenService;
let n = 0;
const PASSWORD = 'Harmattan-wind-2026';
const TODAY = lagosDate(new Date());
const PDF = Buffer.from('%PDF-1.4\n% a tiny CV\n%%EOF\n').toString('base64');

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

interface Co {
  tenantId: string;
  userId: string;
  token: string;
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const get = (c: Co, p: string) => http.get(p).set(bearer(c.token));
const post = (c: Co, p: string, b: object) => http.post(p).set(bearer(c.token)).send(b);
const patch = (c: Co, p: string, b: object) => http.patch(p).set(bearer(c.token)).send(b);
const put = (c: Co, p: string, b: object) => http.put(p).set(bearer(c.token)).send(b);

async function company(): Promise<Co> {
  const email = `talent${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Talent Co',
      ownerName: 'Amina Owner',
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

/** A member added straight into the database, as before employee records were automatic: no employee record yet. */
async function member(tenantId: string, roleKey: string, name = `Staff ${roleKey}`): Promise<Co> {
  const userId = randomUUID();
  await db.run({ tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x',$3,now())`,
      [userId, `${userId}@example.ng`, name],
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

describe('My HR (self-service)', () => {
  it('the owner is the first employee, and any member can clock in and ask for leave without HR permissions', async () => {
    const c = await company();
    const me = (await get(c, '/hr/me').expect(200)).body;
    expect(me.employee.staffNo).toBe('EMP-0001');
    expect(me.employee.fullName).toBe('Amina Owner');

    const sales = await member(c.tenantId, 'sales', 'Bayo Sales');
    // no HR permissions: the staff list stays closed to them
    await get(sales, '/hr/employees').expect(403);
    await get(sales, '/hr/recruitment/jobs').expect(403);
    await get(sales, '/hr/performance/appraisals').expect(403);
    // but their own record is made the first time they look
    const mine = (await get(sales, '/hr/me').expect(200)).body;
    expect(mine.employee.fullName).toBe('Bayo Sales');
    expect(mine.employee.staffNo).toBe('EMP-0002');

    await post(sales, '/hr/me/clock-in', {}).expect(201);
    await post(sales, '/hr/me/clock-in', {}).expect(409);
    const leaveType = mine.leave.balances[0].leaveTypeId;
    const req = (
      await post(sales, '/hr/me/leave-requests', {
        leaveTypeId: leaveType,
        startDate: '2027-03-01',
        endDate: '2027-03-02',
        reason: 'Family event',
      }).expect(201)
    ).body;
    expect(req.status).toBe('pending');
    // it is theirs, and HR sees it in the queue
    expect((await get(sales, '/hr/me/leave-requests').expect(200)).body.requests).toHaveLength(1);
    const queue = (await get(c, '/hr/leave-requests?status=pending').expect(200)).body.requests;
    expect(queue.map((r: { id: string }) => r.id)).toContain(req.id);
  });

  it('leave goes to the line manager first, then HR; HR can step in when the manager has not decided', async () => {
    const c = await company();
    const boss = (await get(c, '/hr/me').expect(200)).body.employee;
    const staff = await member(c.tenantId, 'staff', 'Kemi Staff');
    const emp = (await get(staff, '/hr/me').expect(200)).body;
    await patch(c, `/hr/employees/${emp.employee.id}`, { managerId: boss.id }).expect(200);
    const leaveType = emp.leave.balances[0].leaveTypeId;
    const ask = (startDate: string, endDate: string) =>
      post(staff, '/hr/me/leave-requests', { leaveTypeId: leaveType, startDate, endDate }).expect(
        201,
      );

    const first = (await ask('2027-05-03', '2027-05-04')).body;
    expect(first.waitingFor).toBe('line_manager');
    // the manager sees it; a colleague cannot decide it
    const team = (await get(c, '/hr/me/team/leave-requests').expect(200)).body.requests;
    expect(team[0]).toMatchObject({
      id: first.id,
      managerStatus: 'pending',
      employeeName: 'Kemi Staff',
    });
    const other = await member(c.tenantId, 'staff');
    await post(other, `/hr/me/team/leave-requests/${first.id}/approve`, {}).expect(404);
    // declining needs a reason; approving passes it to HR
    await post(c, `/hr/me/team/leave-requests/${first.id}/reject`, {}).expect(422);
    await post(c, `/hr/me/team/leave-requests/${first.id}/approve`, { note: 'Fine by me' }).expect(
      200,
    );
    await post(c, `/hr/me/team/leave-requests/${first.id}/approve`, {}).expect(409);
    await post(c, `/hr/leave-requests/${first.id}/approve`, {}).expect(200);
    const mine = (await get(staff, '/hr/me/leave-requests').expect(200)).body.requests;
    expect(mine.find((r: { id: string }) => r.id === first.id)).toMatchObject({
      status: 'approved',
      managerStatus: 'approved',
    });

    // HR decides before the manager: the manager step is recorded as skipped
    const second = (await ask('2027-06-07', '2027-06-07')).body;
    await post(c, `/hr/leave-requests/${second.id}/approve`, {}).expect(200);
    const after = (await get(c, '/hr/leave-requests').expect(200)).body.requests;
    expect(after.find((r: { id: string }) => r.id === second.id)).toMatchObject({
      status: 'approved',
      managerStatus: 'skipped',
    });

    // the manager declines: it ends there, and never reaches HR's approvals
    const third = (await ask('2027-07-05', '2027-07-05')).body;
    await post(c, `/hr/me/team/leave-requests/${third.id}/reject`, {
      note: 'Stock count that day',
    }).expect(200);
    const declined = (await get(staff, '/hr/me/leave-requests').expect(200)).body.requests.find(
      (r: { id: string }) => r.id === third.id,
    );
    expect(declined).toMatchObject({ status: 'rejected', managerStatus: 'rejected' });
    await post(c, `/hr/leave-requests/${third.id}/approve`, {}).expect(409);
  });

  it('HR officers can add people to the company, but not change roles', async () => {
    const c = await company();
    const hr = await member(c.tenantId, 'hr_officer');
    const roles = (await get(c, '/org/roles').expect(200)).body.roles;
    const role = (key: string) => roles.find((r: { key: string }) => r.key === key).id;
    // HR adds people as Staff (the basic employee role)...
    await post(hr, '/org/invitations', {
      email: `new${Date.now()}@example.ng`,
      roleId: role('staff'),
    }).expect(201);
    // ...but cannot hand out more than it holds, nor edit roles
    await post(hr, '/org/invitations', {
      email: `acc${Date.now()}@example.ng`,
      roleId: role('accountant'),
    }).expect(403);
    await post(hr, '/org/roles', { name: 'Custom', permissions: [] }).expect(403);
  });
});

describe('recruitment', () => {
  it('publishes a vacancy, takes an application with a CV from the public link, and hires the applicant', async () => {
    const c = await company();
    const job = (
      await post(c, '/hr/recruitment/jobs', {
        title: 'Store Keeper',
        description: 'Keep the store in order and count stock every week.',
        employmentType: 'full_time',
        positions: 1,
        deadline: '2099-12-31',
        questions: [
          {
            id: 'licence',
            label: 'Do you have a forklift licence?',
            type: 'yes_no',
            required: true,
          },
        ],
      }).expect(201)
    ).body;
    const token = job.publicUrl.split('/careers/')[1];
    // a draft is not public
    await http.get(`/public/careers/${token}`).expect(404);
    await patch(c, `/hr/recruitment/jobs/${job.id}`, { status: 'open' }).expect(200);
    const pub = (await http.get(`/public/careers/${token}`).expect(200)).body;
    expect(pub).toMatchObject({ title: 'Store Keeper', open: true, salary: null });
    expect(JSON.stringify(pub)).not.toContain(c.tenantId);

    const form = {
      fullName: 'Chinedu Okafor',
      email: 'chinedu@example.ng',
      phone: '0803 111 2222',
      address: '4 Ring Road, Ibadan',
      education: 'OND Business Administration',
      experience: 'Two years as a store assistant',
      answers: { licence: 'Yes' },
    };
    await http
      .post(`/public/careers/${token}/applications`)
      .send({ ...form, answers: {} })
      .expect(422);
    const started = (
      await http.post(`/public/careers/${token}/applications`).send(form).expect(201)
    ).body;
    const key = { 'x-upload-key': started.uploadKey };
    // no CV, no submission; a wrong key, no upload
    await http
      .post(`/public/careers/${token}/applications/${started.applicationId}/submit`)
      .set(key)
      .expect(422);
    await http
      .post(`/public/careers/${token}/applications/${started.applicationId}/files`)
      .set({ 'x-upload-key': 'wrong-key-wrong-key' })
      .send({ kind: 'cv', name: 'cv.pdf', dataBase64: PDF })
      .expect(404);
    await http
      .post(`/public/careers/${token}/applications/${started.applicationId}/files`)
      .set(key)
      .send({ kind: 'cv', name: 'Chinedu CV.pdf', dataBase64: PDF })
      .expect(201);
    await http
      .post(`/public/careers/${token}/applications/${started.applicationId}/submit`)
      .set(key)
      .expect(200);
    expect(mail.last('notification', 'chinedu@example.ng')?.subject).toMatch(
      /Application received/,
    );

    // the same person cannot apply twice
    await http.post(`/public/careers/${token}/applications`).send(form).expect(409);

    const list = (await get(c, `/hr/recruitment/applications?jobId=${job.id}`).expect(200)).body;
    expect(list.total).toBe(1);
    const appId = list.applications[0].id;
    const detail = (await get(c, `/hr/recruitment/applications/${appId}`).expect(200)).body;
    expect(detail.documents).toHaveLength(1);
    expect(detail.answers[0]).toEqual({
      question: 'Do you have a forklift licence?',
      answer: 'Yes',
    });

    // an interview with a colleague on the panel, who gives feedback from My HR
    const panel = await member(c.tenantId, 'store_officer');
    await post(c, `/hr/recruitment/applications/${appId}/interviews`, {
      scheduledAt: '2099-01-10T10:00:00+01:00',
      durationMinutes: 45,
      mode: 'in_person',
      location: 'Head office',
      interviewerIds: [panel.userId],
    }).expect(201);
    expect(mail.last('notification', 'chinedu@example.ng')?.subject).toMatch(
      /Interview invitation/,
    );
    const mine = (await get(panel, '/hr/me/interviews').expect(200)).body.interviews;
    expect(mine).toHaveLength(1);
    await post(panel, `/hr/me/interviews/${mine[0].id}/feedback`, {
      rating: 4,
      recommendation: 'hire',
      feedback: 'Knows stock counts well.',
    }).expect(200);
    // the interviewer still cannot open the applicant file itself
    await get(panel, `/hr/recruitment/applications/${appId}`).expect(403);

    await post(c, `/hr/recruitment/applications/${appId}/status`, {
      status: 'offer_extended',
      notify: true,
    }).expect(200);
    const hired = (
      await post(c, `/hr/recruitment/applications/${appId}/hire`, {
        employmentType: 'full_time',
        hireDate: TODAY,
      }).expect(201)
    ).body;
    expect(hired.status).toBe('onboarding');
    const emp = (await get(c, `/hr/employees/${hired.employeeId}`).expect(200)).body;
    expect(emp).toMatchObject({
      fullName: 'Chinedu Okafor',
      email: 'chinedu@example.ng',
      status: 'onboarding',
    });
    await post(c, `/hr/recruitment/applications/${appId}/hire`, {
      employmentType: 'full_time',
      hireDate: TODAY,
    }).expect(409);

    const dash = (await get(c, '/hr/recruitment/dashboard').expect(200)).body;
    expect(dash.jobs.open).toBe(1);
    expect(dash.applications).toMatchObject({ total: 1, hired: 1 });
  });
});

describe('performance and appraisals', () => {
  it('runs an appraisal from self-assessment to the employee’s acknowledgement, with the score worked out', async () => {
    const c = await company();
    const staff = await member(c.tenantId, 'sales', 'Ngozi Seller');
    const owner = (await get(c, '/hr/me').expect(200)).body.employee;
    const emp = (await get(staff, '/hr/me').expect(200)).body.employee;
    await patch(c, `/hr/employees/${emp.id}`, { managerId: owner.id }).expect(200);

    const tpl = (
      await post(c, '/hr/performance/templates', {
        name: 'Sales staff',
        kpiWeight: 50,
        criteria: [
          { key: 'quality', name: 'Quality of work', weight: 60 },
          { key: 'teamwork', name: 'Teamwork', weight: 40 },
        ],
      }).expect(201)
    ).body;
    const cycle = (
      await post(c, '/hr/performance/cycles', {
        name: 'Q1 2027',
        frequency: 'quarterly',
        startDate: '2027-01-01',
        endDate: '2027-03-31',
        submissionDeadline: '2099-04-15',
        templateId: tpl.id,
        employeeIds: [emp.id],
        hrReview: true,
        requireAcknowledgement: true,
      }).expect(201)
    ).body;
    await patch(c, `/hr/performance/cycles/${cycle.id}`, { status: 'active' }).expect(200);
    const kpi = (
      await post(c, '/hr/performance/kpis', {
        employeeId: emp.id,
        cycleId: cycle.id,
        name: 'Monthly revenue',
        kind: 'numeric',
        target: 1000000,
        unit: 'NGN',
        weight: 100,
      }).expect(201)
    ).body.kpis[0];

    const mine = (await get(staff, '/hr/me/appraisals').expect(200)).body.appraisals;
    expect(mine).toHaveLength(1);
    const id = mine[0].id;
    // ₦800,000 against ₦1,000,000 is 80%
    const progress = (
      await post(staff, `/hr/me/kpis/${kpi}/progress`, { actual: 800000 }).expect(200)
    ).body;
    expect(progress.achievement).toBe(80);
    await put(staff, `/hr/performance/appraisals/${id}/self`, {
      ratings: { quality: { rating: 4, comment: 'Steady' } },
      achievements: 'Opened two new accounts',
      trainingRequests: 'Negotiation skills',
    }).expect(200);
    // the employee does not see the manager's part before the result is out
    expect(
      (await get(staff, `/hr/performance/appraisals/${id}`).expect(200)).body.manager,
    ).toBeNull();
    await post(staff, `/hr/performance/appraisals/${id}/actions`, { action: 'submit' }).expect(200);
    await put(staff, `/hr/performance/appraisals/${id}/self`, { achievements: 'Changed' }).expect(
      409,
    );

    // the line manager rates and submits; returning needs a reason
    await post(c, `/hr/performance/appraisals/${id}/actions`, { action: 'submit' }).expect(422);
    await put(c, `/hr/performance/appraisals/${id}/manager`, {
      ratings: { quality: { rating: 5, comment: null }, teamwork: { rating: 4, comment: null } },
      comments: 'Strong quarter',
    }).expect(200);
    const afterManager = (
      await post(c, `/hr/performance/appraisals/${id}/actions`, { action: 'submit' }).expect(200)
    ).body;
    expect(afterManager.stage).toBe('hr_review');
    // criteria 5 and 4 weighted 60/40 = 92%; KPIs 80%; half each = 86%
    expect(afterManager.score).toBe(86);
    expect(afterManager.rating).toBe('Exceeds Expectations');
    await post(c, `/hr/performance/appraisals/${id}/actions`, {
      action: 'approve',
      comment: 'Agreed',
    }).expect(200);
    const result = (await get(staff, `/hr/performance/appraisals/${id}`).expect(200)).body;
    expect(result.stage).toBe('acknowledgement');
    expect(result.manager.comments).toBe('Strong quarter');
    await post(staff, `/hr/performance/appraisals/${id}/actions`, { action: 'acknowledge' }).expect(
      200,
    );
    const done = (await get(c, `/hr/performance/appraisals/${id}`).expect(200)).body;
    expect(done.stage).toBe('completed');
    expect(done.history.map((h: { action: string }) => h.action)).toEqual([
      'started',
      'submit',
      'submit',
      'approve',
      'acknowledge',
    ]);
    // locked
    await post(staff, `/hr/me/kpis/${kpi}/progress`, { actual: 1000000 }).expect(409);

    // a recommendation must be decided by someone other than who proposed it (for non-Owner staff)
    const hrProposer = await member(c.tenantId, 'hr_officer');
    const rec = (
      await post(hrProposer, '/hr/performance/recommendations', {
        appraisalId: id,
        kind: 'bonus',
        details: 'Quarter bonus',
      }).expect(201)
    ).body;
    await post(hrProposer, `/hr/performance/recommendations/${rec.id}/decision`, {
      decision: 'approved',
    }).expect(403);

    // another employee cannot see it
    const other = await member(c.tenantId, 'sales');
    await get(other, `/hr/performance/appraisals/${id}`).expect(404);

    const dash = (await get(c, `/hr/performance/dashboard?cycleId=${cycle.id}`).expect(200)).body;
    expect(dash.totals).toMatchObject({ due: 1, completed: 1, averageScore: 86 });
    const xlsx = await get(c, `/hr/performance/report?employeeId=${emp.id}&format=xlsx`).expect(
      200,
    );
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
  });
});

describe('HR reminders', () => {
  it('reminds whoever must act before and after an appraisal deadline, plan reviews and KPIs, each once', async () => {
    const jobs = app.get(HrReminderJobs);
    const c = await company();
    const staff = await member(c.tenantId, 'staff', 'Tolu Staff');
    const owner = (await get(c, '/hr/me').expect(200)).body.employee;
    const emp = (await get(staff, '/hr/me').expect(200)).body.employee;
    await patch(c, `/hr/employees/${emp.id}`, { managerId: owner.id }).expect(200);
    const tpl = (
      await post(c, '/hr/performance/templates', {
        name: 'Basic',
        kpiWeight: 0,
        criteria: [{ key: 'quality', name: 'Quality', weight: 100 }],
      }).expect(201)
    ).body;
    const cycle = (
      await post(c, '/hr/performance/cycles', {
        name: 'H1 2099',
        frequency: 'biannual',
        startDate: '2099-01-01',
        endDate: '2099-06-30',
        submissionDeadline: '2099-04-15',
        templateId: tpl.id,
        employeeIds: [emp.id],
        hrReview: false,
        requireAcknowledgement: false,
      }).expect(201)
    ).body;
    await patch(c, `/hr/performance/cycles/${cycle.id}`, { status: 'active' }).expect(200);
    await post(c, '/hr/performance/kpis', {
      employeeId: emp.id,
      cycleId: cycle.id,
      name: 'Units sold',
      kind: 'numeric',
      target: 100,
      weight: 100,
      deadline: '2099-04-14',
    }).expect(201);
    await post(c, '/hr/performance/plans', {
      employeeId: emp.id,
      kind: 'development',
      gaps: 'Excel',
      improvements: 'Pivot tables',
      outcomes: 'Builds the monthly report alone',
      deadline: '2099-06-30',
      reviewDates: ['2099-04-13'],
    }).expect(201);

    const remind = (today: string) =>
      db.forTenant(c.tenantId, (tx) => jobs.remindIn(tx, c.tenantId, today));
    const count = (userId: string, like: string) =>
      db.forTenant(c.tenantId, async (tx) =>
        Number(
          (
            await tx.query(
              `SELECT count(*) AS n FROM notifications WHERE user_id=$1 AND title LIKE $2`,
              [userId, like],
            )
          ).rows[0].n,
        ),
      );

    // nothing a week out
    expect(await remind('2099-04-08')).toEqual({ appraisals: 0, plans: 0, kpis: 0 });
    // three days before: the employee (self-appraisal), the KPI, and the plan review two days off
    expect(await remind('2099-04-12')).toEqual({ appraisals: 1, plans: 1, kpis: 1 });
    // run again, as an overlapping wake-up would: nothing twice
    expect(await remind('2099-04-12')).toEqual({ appraisals: 0, plans: 0, kpis: 0 });
    expect(await count(staff.userId, 'Due soon: your self-appraisal%')).toBe(1);
    // the plan's supervisor (the person who set it up) and the employee
    expect(await count(c.userId, 'Plan review coming up%')).toBe(1);
    expect(await count(staff.userId, 'Your development plan review%')).toBe(1);

    // once the self-appraisal is in, deadline reminders go to the line manager instead
    const id = (await get(staff, '/hr/me/appraisals').expect(200)).body.appraisals[0].id;
    await post(staff, `/hr/performance/appraisals/${id}/actions`, { action: 'submit' }).expect(200);
    expect((await remind('2099-04-14')).appraisals).toBe(1);
    expect(await count(c.userId, 'Due soon: an appraisal you review%')).toBe(1);
    // missed: the manager is told, and so is HR (the owner here is both)
    expect((await remind('2099-04-16')).appraisals).toBe(1);
    expect(await count(c.userId, 'Overdue%')).toBeGreaterThanOrEqual(1);
    // weeks later, no more nagging
    expect((await remind('2099-05-30')).appraisals).toBe(0);
  });

  it('the wake-up endpoint is closed unless a secret is configured', async () => {
    await http.post('/internal/jobs/run').set('x-cron-secret', 'x'.repeat(40)).expect(404);
  });
});
