import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { lagosDate } from '../src/accounting/sales.service.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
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
  const email = `prj${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Projects Test Co',
      ownerName: 'PM Owner',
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

describe('Projects module (M4-S6)', () => {
  it('enforces budget ceiling, tracks budget lines, tasks, timesheets, linked invoice revenue, and profitability report', async () => {
    const c = await company();

    // 1. PRJ-007: ₦100 billion typo exceeds default ₦1 billion ceiling
    const huge = await post(c, '/projects', {
      code: 'PRJ-HUGE',
      name: 'Typo Project',
      startDate: TODAY,
      budget: '10000000000000', // ₦100B
    }).expect(422);
    expect(huge.body.code).toBe('BUDGET_EXCEEDS_CEILING');

    // 2. Create project with valid budget (₦500,000 = 50,000,000 kobo)
    const prj = (
      await post(c, '/projects', {
        code: 'PRJ-01',
        name: 'Kano Solar Installation',
        startDate: TODAY,
        budget: '50000000',
        status: 'active',
      }).expect(201)
    ).body;
    expect(prj.status).toBe('active');

    // 3. Add a Labour budget line (₦20,000 = 2,000,000 kobo)
    await post(c, `/projects/${prj.id}/budget-lines`, {
      category: 'Labour',
      budgetAmount: '2000000',
    }).expect(201);

    // 4. Add tasks & mark one done -> 50% progress (PRJ-004)
    const t1 = (
      await post(c, `/projects/${prj.id}/tasks`, {
        title: 'Site survey',
        isMilestone: true,
        status: 'done',
      }).expect(201)
    ).body;
    expect(t1.progressPct).toBe(100);
    const t2 = (
      await post(c, `/projects/${prj.id}/tasks`, {
        title: 'Panel installation',
        status: 'todo',
      }).expect(201)
    ).body;
    expect(t2.progressPct).toBe(50);

    // 5. Log timesheet exceeding the Labour budget line (10h * ₦3,000/h = ₦30,000 > ₦20,000) -> overBudget highlighted
    const afterTs = (
      await post(c, `/projects/${prj.id}/timesheets`, {
        workDate: TODAY,
        hoursHundredths: 1000,
        hourlyRate: '300000',
        category: 'Labour',
      }).expect(201)
    ).body;
    expect(afterTs.cost).toBe('3000000');
    expect(afterTs.budgetLines[0].overBudget).toBe(true);

    // 6. Create & issue a customer invoice (₦100,000 net), link to project -> revenue & profit roll up (PRJ-002, PRJ-006)
    const cust = (
      await post(c, '/accounting/contacts', { name: 'Kano Mall Ltd', isCustomer: true }).expect(201)
    ).body;
    const inv = (
      await post(c, '/accounting/invoices', {
        contactId: cust.id,
        issueDate: TODAY,
        lines: [
          { description: 'Solar milestone 1', quantity: '1', unitPrice: '10000000', taxRateBp: 0 },
        ],
      }).expect(201)
    ).body;
    await post(c, `/accounting/invoices/${inv.id}/issue`, {}).expect(200);

    const linked = (
      await post(c, `/projects/${prj.id}/link-document`, {
        docType: 'invoice',
        docId: inv.id,
      }).expect(200)
    ).body;
    expect(linked.revenue).toBe('10000000');
    expect(linked.cost).toBe('3000000');
    expect(linked.profit).toBe('7000000');
    expect(linked.marginBps).toBe(7000);

    // 7. Profitability report + XLSX export
    const prof = (await get(c, '/projects/reports/profitability').expect(200)).body;
    expect(prof.totals.profit).toBe('7000000');
    const xlsx = await get(c, '/projects/reports/profitability?format=xlsx').expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');

    // 8. Configurable ceiling can be raised
    await patch(c, '/projects/settings/ceiling', { ceiling: '200000000000' }).expect(200);
    const ceil = (await get(c, '/projects/settings/ceiling').expect(200)).body;
    expect(ceil.ceiling).toBe('200000000000');

    // 9. Unlinking document removes it from revenue & linkedDocuments
    const unlinked = (
      await post(c, `/projects/${prj.id}/unlink-document`, {
        docType: 'invoice',
        docId: inv.id,
      }).expect(200)
    ).body;
    expect(unlinked.revenue).toBe('0');
    expect(unlinked.linkedDocuments.invoices).toHaveLength(0);

    // 10. Deleting a task and timesheet updates progress & cost
    const taskIdToDelete = unlinked.tasks.find((t: { status: string }) => t.status === 'todo').id;
    const afterDelTask = (
      await http
        .delete(`/projects/${prj.id}/tasks/${taskIdToDelete}`)
        .set(bearer(c.token))
        .expect(200)
    ).body;
    expect(afterDelTask.progressPct).toBe(100);

    const tsIdToDelete = afterDelTask.timesheets[0].id;
    const afterDelTs = (
      await http
        .delete(`/projects/${prj.id}/timesheets/${tsIdToDelete}`)
        .set(bearer(c.token))
        .expect(200)
    ).body;
    expect(afterDelTs.cost).toBe('0');

    // 11. Duplicate project code on PATCH returns 409 DUPLICATE_PROJECT_CODE
    const prj2 = (
      await post(c, '/projects', {
        code: 'PRJ-02',
        name: 'Second Project',
        startDate: TODAY,
        budget: '10000000',
      }).expect(201)
    ).body;
    const dupCode = await patch(c, `/projects/${prj2.id}`, { code: 'PRJ-01' }).expect(409);
    expect(dupCode.body.code).toBe('DUPLICATE_PROJECT_CODE');
  });

  it('enforces tenant isolation across project tables', async () => {
    const a = await company();
    const b = await company();
    const pA = (
      await post(a, '/projects', {
        code: 'ISO-P1',
        name: 'Confidential Project',
        startDate: TODAY,
        budget: '10000000',
      }).expect(201)
    ).body;

    await get(b, `/projects/${pA.id}`).expect(404);
    expect((await get(b, '/projects').expect(200)).body.projects).toHaveLength(0);
  });
});
