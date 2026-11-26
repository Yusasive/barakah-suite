import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { TokenService } from '../src/auth/token.service.js';
import { DbService } from '../src/db/db.service.js';
import { WORKFLOWS } from '../src/workflow/definitions.js';
import { requiredApprovals, WorkflowService } from '../src/workflow/workflow.service.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let tokens: TokenService;
let wf: WorkflowService;
let n = 0;
const PASSWORD = 'Harmattan-wind-2026';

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
  wf = app.get(WorkflowService);
});
afterAll(async () => {
  await app.close();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const code = (r: request.Response) => r.body.code as string;

interface Co {
  tenantId: string;
  userId: string;
  token: string;
}
interface Person {
  userId: string;
  membershipId: string;
  token: string;
}

async function company(): Promise<Co> {
  const email = `wf${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Workflow Co',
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
async function person(
  tenantId: string,
  roleKey: string,
  branchIds: string[] | null = null,
): Promise<Person> {
  const userId = randomUUID();
  const membershipId = randomUUID();
  await db.run({ tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x',$3,now())`,
      [userId, `${userId}@example.ng`, `Person ${roleKey}`],
    );
    const role = await tx.query(`SELECT id FROM roles WHERE key=$1`, [roleKey]);
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id, branch_ids) VALUES ($1,$2,$3,$4,$5)`,
      [membershipId, tenantId, userId, role.rows[0].id, branchIds],
    );
  });
  return {
    userId,
    membershipId,
    token: (await tokens.signAccess({ userId, tenantId, sessionId: randomUUID() })).token,
  };
}
/** Creates a document owned by `creator`, in the draft state. */
const doc = (
  c: Co,
  creator: string,
  over: Partial<{
    docType: string;
    amount: bigint | null;
    branchId: string | null;
    title: string;
  }> = {},
) =>
  db
    .forTenant(c.tenantId, (tx) =>
      wf.create(
        tx,
        { userId: creator, tenantId: c.tenantId },
        {
          docType: over.docType ?? 'requisition',
          docId: randomUUID(),
          title: over.title ?? 'Generator fuel',
          amount: over.amount === undefined ? 85_000n : over.amount,
          branchId: over.branchId ?? null,
        },
      ),
    )
    .then((r) => r.id);
const act = (token: string, id: string, action: string, body: object = {}) =>
  http.post(`/workflow/instances/${id}/${action}`).set(bearer(token)).send(body);
const view = async (token: string, id: string) =>
  (await http.get(`/workflow/instances/${id}`).set(bearer(token)).expect(200)).body;
const setSettings = (c: Co, docType: string, body: object) =>
  http.put(`/workflow/settings/${docType}`).set(bearer(c.token)).send(body);
const roleId = (c: Co, key: string) =>
  db
    .forTenant(c.tenantId, (tx) => tx.query(`SELECT id FROM roles WHERE key=$1`, [key]))
    .then((r) => r.rows[0].id as string);

describe('definitions', () => {
  it('every transition names states that exist, and every permission is real', async () => {
    const { isPermission } = await import('@barakah/contracts');
    for (const d of Object.values(WORKFLOWS)) {
      expect(d.states).toContain(d.initial);
      for (const t of d.transitions) {
        for (const s of [...(Array.isArray(t.from) ? t.from : [t.from]), t.to])
          expect(d.states, `${d.docType}.${t.action}`).toContain(s);
        if (t.permission)
          expect(isPermission(t.permission), `${d.docType}.${t.action}: ${t.permission}`).toBe(
            true,
          );
        expect(
          Boolean(t.system) !== Boolean(t.permission) || Boolean(t.creatorOnly),
          `${d.docType}.${t.action} needs a permission, or to be system or creator-only`,
        ).toBe(true);
      }
    }
  });
  it('the approval workflows named in the PRD all exist', () => {
    for (const t of [
      'requisition',
      'expense_payment',
      'payroll_run',
      'leave_request',
      'funding_application',
      'kyc',
      'journal',
    ])
      expect(WORKFLOWS[t], t).toBeTruthy();
  });
  it('requiredApprovals: two steps always, or when the amount is above the threshold', () => {
    const base = {
      steps: 1 as const,
      threshold: null,
      approverRoleId: null,
      separationOfDuties: true,
      enabled: true,
    };
    expect(requiredApprovals(base, 999_999_999n)).toBe(1);
    expect(requiredApprovals({ ...base, steps: 2 }, 1n)).toBe(2);
    expect(requiredApprovals({ ...base, threshold: 1000n }, 1000n)).toBe(1); // at the threshold is not above it
    expect(requiredApprovals({ ...base, threshold: 1000n }, 1001n)).toBe(2);
    expect(requiredApprovals({ ...base, threshold: 1000n }, null)).toBe(1);
  });
  it('the definitions endpoint lists them for the screens', async () => {
    const c = await company();
    const r = await http.get('/workflow/definitions').set(bearer(c.token)).expect(200);
    expect(r.body.workflows.map((w: { docType: string }) => w.docType)).toContain('payroll_run');
    expect(JSON.stringify(r.body)).not.toContain('"post"'); // system steps are not offered to people
  });
});

describe('a requisition from draft to paid', () => {
  it('moves through every step, with who, when and why recorded', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, accountant.userId);

    expect((await act(accountant.token, id, 'submit').expect(200)).body).toMatchObject({
      state: 'pending_approval',
      version: 2,
      approvals: 0,
      required: 1,
    });
    const ok = (await act(c.token, id, 'approve', { comment: 'Fuel is needed' }).expect(200)).body;
    expect(ok).toMatchObject({ state: 'approved', approvals: 1, required: 1 });
    expect((await act(accountant.token, id, 'pay').expect(200)).body.state).toBe('paid');

    const v = await view(c.token, id);
    expect(v.history.map((h: { action: string }) => h.action)).toEqual([
      'create',
      'submit',
      'approve',
      'pay',
    ]);
    expect(v.history[2]).toMatchObject({ comment: 'Fuel is needed', by: { id: c.userId } });
    expect(v.history[1].by.id).toBe(accountant.userId);
  });

  it('writes an audit entry and an outbox event for every step, in the same transaction', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, accountant.userId, { title: 'Audit me' });
    await act(accountant.token, id, 'submit').expect(200);
    await act(c.token, id, 'approve').expect(200);
    const log = (
      await http.get('/org/audit-log?module=workflow&limit=50').set(bearer(c.token)).expect(200)
    ).body.data as Array<Record<string, any>>;
    const approve = log.find((e) => e.action === 'requisition.approve')!;
    expect(approve).toMatchObject({ category: 'financial', actorId: c.userId });
    expect(approve.summary).toContain('Audit me');
    expect(approve.changes.state).toEqual({ from: 'pending_approval', to: 'approved' });
    const events = await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT event_type, payload FROM outbox_events ORDER BY id`),
    );
    expect(events.rows.map((e) => e.event_type)).toEqual([
      'workflow.requisition.submit',
      'workflow.requisition.approve',
    ]);
    expect(events.rows[1].payload).toMatchObject({
      title: 'Audit me',
      createdBy: accountant.userId,
      to: 'approved',
    });
  });

  it('a failure after the move leaves no trace: history, audit and event roll back together', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, accountant.userId);
    await expect(
      db.forTenant(c.tenantId, async (tx) => {
        await wf.transition(
          tx,
          {
            userId: accountant.userId,
            tenantId: c.tenantId,
            permissions: new Set(['accounting:requisition:create']),
            branchScope: 'all',
          },
          id,
          'submit',
        );
        throw new Error('the document save failed afterwards');
      }),
    ).rejects.toThrow('afterwards');
    expect((await view(c.token, id)).state).toBe('draft');
    expect(
      (await db.forTenant(c.tenantId, (tx) => tx.query(`SELECT 1 FROM outbox_events`))).rowCount,
    ).toBe(0);
    expect(
      (
        await db.forTenant(c.tenantId, (tx) =>
          tx.query(`SELECT 1 FROM workflow_history WHERE action='submit'`),
        )
      ).rowCount,
    ).toBe(0);
  });
});

describe('separation of duties (PRD RBAC-007)', () => {
  it('the person who prepared a payroll run cannot approve it, and the screen says why', async () => {
    const c = await company();
    const payroll = await person(c.tenantId, 'payroll_officer'); // can create AND approve payroll
    const id = await doc(c, payroll.userId, {
      docType: 'payroll_run',
      title: 'October payroll',
      amount: 4_812_300_00n,
    });
    await act(payroll.token, id, 'submit').expect(200);
    const mine = await act(payroll.token, id, 'approve').expect(403);
    expect(code(mine)).toBe('SEPARATION_OF_DUTIES');
    expect(mine.body.title).toMatch(/cannot approve it/);
    const actions = (await view(payroll.token, id)).actions as Array<{
      action: string;
      allowed: boolean;
      reason?: string;
    }>;
    expect(actions.find((a) => a.action === 'approve')).toMatchObject({
      allowed: false,
      reason: expect.stringContaining('cannot approve'),
    });
    expect(code(await act(payroll.token, id, 'reject', { comment: 'x' }).expect(403))).toBe(
      'SEPARATION_OF_DUTIES',
    );
    expect((await act(c.token, id, 'approve').expect(200)).body.state).toBe('approved'); // someone else can
  });

  it('the Owner may approve an expense they prepared themselves, but no one else may', async () => {
    const c = await company();
    const own = await doc(c, c.userId, { docType: 'expense', title: 'Fuel for the generator' });
    await act(c.token, own, 'submit').expect(200);
    expect((await act(c.token, own, 'approve').expect(200)).body.state).toBe('approved');

    // the exemption is the Owner's alone, and for expenses only
    const admin = await person(c.tenantId, 'admin');
    const theirs = await doc(c, admin.userId, { docType: 'expense', title: 'Printer paper' });
    await act(admin.token, theirs, 'submit').expect(200);
    expect(code(await act(admin.token, theirs, 'approve').expect(403))).toBe(
      'SEPARATION_OF_DUTIES',
    );
    const bill = await doc(c, c.userId, { docType: 'bill', title: 'Supplier bill' });
    await act(c.token, bill, 'submit').expect(200);
    expect(code(await act(c.token, bill, 'approve').expect(403))).toBe('SEPARATION_OF_DUTIES');
  });

  it('the inbox shows people only what they may approve', async () => {
    const c = await company();
    const payroll = await person(c.tenantId, 'payroll_officer');
    const sales = await person(c.tenantId, 'sales');
    const id = await doc(c, payroll.userId, { docType: 'payroll_run', title: 'Inbox run' });
    await act(payroll.token, id, 'submit').expect(200);
    const inbox = (t: string) =>
      http
        .get('/workflow/inbox')
        .set(bearer(t))
        .expect(200)
        .then((r) => r.body.items as Array<Record<string, any>>);
    expect((await inbox(payroll.token)).map((i) => i.id)).not.toContain(id); // their own
    expect(await inbox(sales.token)).toEqual([]); // nothing they can approve
    const mine = (await inbox(c.token)).find((i) => i.id === id)!;
    expect(mine).toMatchObject({
      docType: 'payroll_run',
      title: 'Inbox run',
      approvalsGiven: 0,
      approvalsRequired: 1,
      requestedBy: { id: payroll.userId },
    });
    expect(mine.waitingSeconds).toBeGreaterThanOrEqual(0);
  });

  it('only an Owner can let people approve their own work; then they can, and it is recorded', async () => {
    const c = await company();
    const admin = await person(c.tenantId, 'admin');
    expect(
      code(
        await setSettings({ ...c, token: admin.token }, 'requisition', {
          separationOfDuties: false,
        }).expect(403),
      ),
    ).toBe('FORBIDDEN');
    await setSettings(c, 'requisition', { separationOfDuties: false }).expect(204);
    const id = await doc(c, c.userId); // a one-person company: the owner prepares and approves
    await act(c.token, id, 'submit').expect(200);
    expect((await act(c.token, id, 'approve').expect(200)).body.state).toBe('approved');
    const e = (
      await http.get('/org/audit-log?action=settings_changed').set(bearer(c.token)).expect(200)
    ).body.data[0];
    expect(e).toMatchObject({ category: 'security' });
    expect(e.changes.separationOfDuties).toEqual({ from: true, to: false });
  });
});

describe('who may do what', () => {
  it('needs the matching permission for each step', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const sales = await person(c.tenantId, 'sales');
    const readOnly = await person(c.tenantId, 'read_only');
    const id = await doc(c, accountant.userId);
    expect(code(await act(readOnly.token, id, 'submit').expect(403))).toBe('FORBIDDEN');
    expect(code(await act(sales.token, id, 'submit').expect(403))).toBe('NOT_CREATOR'); // not theirs to submit
    await act(accountant.token, id, 'submit').expect(200);
    expect(code(await act(sales.token, id, 'approve').expect(403))).toBe('FORBIDDEN');
    expect(code(await act(readOnly.token, id, 'approve').expect(403))).toBe('FORBIDDEN');
  });

  it('refuses impossible moves and says what is possible', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, accountant.userId);
    const r = await act(c.token, id, 'approve').expect(409); // still a draft
    expect(code(r)).toBe('INVALID_TRANSITION');
    expect(r.body.detail).toContain('submit');
    expect(code(await act(c.token, id, 'teleport').expect(409))).toBe('INVALID_TRANSITION');
    await http
      .post(`/workflow/instances/${id}/Not-An-Action!`)
      .set(bearer(c.token))
      .send({})
      .expect(422);
    await act(accountant.token, id, 'submit').expect(200);
    await act(c.token, id, 'approve').expect(200);
    expect(code(await act(c.token, id, 'approve').expect(409))).toBe('INVALID_TRANSITION'); // already approved
  });

  it('system steps cannot be taken through the API', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, accountant.userId, { docType: 'journal', title: 'Reclass' });
    await act(accountant.token, id, 'submit').expect(200);
    await act(c.token, id, 'approve').expect(200);
    expect(code(await act(c.token, id, 'post').expect(403))).toBe('SYSTEM_TRANSITION');
    // ...but code can, and the audit trail says it was the system
    const moved = await db.forTenant(c.tenantId, (tx) =>
      wf.transitionSystem(tx, c.tenantId, id, 'post'),
    );
    expect(moved.state).toBe('posted');
    const last = (await view(c.token, id)).history.at(-1);
    expect(last).toMatchObject({ action: 'post', by: null });
    await expect(
      db.forTenant(c.tenantId, (tx) => wf.transitionSystem(tx, c.tenantId, id, 'post')),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('people unrelated to a document cannot even see that it exists', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const sales = await person(c.tenantId, 'sales');
    const id = await doc(c, accountant.userId, { docType: 'payroll_run' });
    await http.get(`/workflow/instances/${id}`).set(bearer(sales.token)).expect(404);
    await http.get(`/workflow/instances/${id}`).set(bearer(accountant.token)).expect(200); // their own
    await http.get(`/workflow/instances/${randomUUID()}`).set(bearer(c.token)).expect(404);
  });

  it('branch-limited people cannot act on other branches', async () => {
    const c = await company();
    const [a, b] = [randomUUID(), randomUUID()];
    await db.forTenant(c.tenantId, async (tx) => {
      for (const [id, code] of [
        [a, 'KAN'],
        [b, 'KAD'],
      ] as const)
        await tx.query(`INSERT INTO branches (id, tenant_id, code, name) VALUES ($1,$2,$3,$3)`, [
          id,
          c.tenantId,
          code,
        ]);
    });
    // this test is about branches, so any holder of the approve permission may decide (requisitions default to the Owner alone)
    await http
      .put('/workflow/settings/requisition')
      .set(bearer(c.token))
      .send({ approverRoleId: null })
      .expect(204);
    const accountant = await person(c.tenantId, 'accountant');
    const kano = await person(c.tenantId, 'admin', [a]); // an Admin limited to Kano
    const inKano = await doc(c, accountant.userId, { branchId: a });
    const inKaduna = await doc(c, accountant.userId, { branchId: b });
    for (const id of [inKano, inKaduna]) await act(accountant.token, id, 'submit').expect(200);
    expect(code(await act(kano.token, inKaduna, 'approve').expect(403))).toBe('BRANCH_RESTRICTED');
    expect((await act(kano.token, inKano, 'approve').expect(200)).body.state).toBe('approved');
    const inbox = (
      await http.get('/workflow/inbox').set(bearer(kano.token)).expect(200)
    ).body.items.map((i: { id: string }) => i.id);
    expect(inbox).not.toContain(inKaduna);
  });
});

describe('rejecting, resubmitting and cancelling (PRD WF-005)', () => {
  it('a rejection needs a reason, returns to the author, who can reopen and submit again', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, accountant.userId);
    await act(accountant.token, id, 'submit').expect(200);
    expect(code(await act(c.token, id, 'reject').expect(422))).toBe('COMMENT_REQUIRED');
    expect(code(await act(c.token, id, 'reject', { comment: '   ' }).expect(422))).toBe(
      'COMMENT_REQUIRED',
    );
    expect(
      (await act(c.token, id, 'reject', { comment: 'Over budget' }).expect(200)).body.state,
    ).toBe('rejected');
    expect((await view(accountant.token, id)).history.at(-1)).toMatchObject({
      action: 'reject',
      comment: 'Over budget',
    });
    expect(code(await act(c.token, id, 'reopen').expect(403))).toBe('NOT_CREATOR');
    expect((await act(accountant.token, id, 'reopen').expect(200)).body.state).toBe('draft');
    expect((await act(accountant.token, id, 'submit').expect(200)).body).toMatchObject({
      state: 'pending_approval',
      approvals: 0,
    });
  });

  it('only the author can cancel, and must say why', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, accountant.userId);
    await act(accountant.token, id, 'submit').expect(200);
    expect(code(await act(c.token, id, 'cancel', { comment: 'no' }).expect(403))).toBe(
      'NOT_CREATOR',
    );
    expect(code(await act(accountant.token, id, 'cancel').expect(422))).toBe('COMMENT_REQUIRED');
    expect(
      (await act(accountant.token, id, 'cancel', { comment: 'No longer needed' }).expect(200)).body
        .state,
    ).toBe('cancelled');
    expect(code(await act(accountant.token, id, 'submit').expect(409))).toBe('INVALID_TRANSITION');
  });
});

describe('several approvers (PRD WF-002)', () => {
  it('two steps: needs two different people, and the same person cannot approve twice', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const admin = await person(c.tenantId, 'admin');
    await setSettings(c, 'expense_payment', { steps: 2 }).expect(204);
    const id = await doc(c, accountant.userId, { docType: 'expense_payment', amount: 1_000n });
    expect((await act(accountant.token, id, 'submit').expect(200)).body.required).toBe(2);
    const first = await act(c.token, id, 'approve').expect(200);
    expect(first.body).toMatchObject({ state: 'pending_approval', approvals: 1, required: 2 });
    expect(code(await act(c.token, id, 'approve').expect(409))).toBe('ALREADY_APPROVED');
    expect(
      (await http.get('/workflow/inbox').set(bearer(c.token)).expect(200)).body.items.map(
        (i: { id: string }) => i.id,
      ),
    ).not.toContain(id); // already done by me
    expect(
      (await http.get('/workflow/inbox').set(bearer(admin.token)).expect(200)).body.items.map(
        (i: { id: string }) => i.id,
      ),
    ).toContain(id);
    const second = await act(admin.token, id, 'approve').expect(200);
    expect(second.body).toMatchObject({ state: 'approved', approvals: 2 });
    expect(
      (await view(c.token, id)).history.filter((h: { action: string }) => h.action === 'approve'),
    ).toHaveLength(2);
  });

  it('above the threshold a second approver is needed; at or below it one is enough', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    await setSettings(c, 'expense_payment', { threshold: '5000000' }).expect(204); // ₦50,000.00
    const small = await doc(c, accountant.userId, {
      docType: 'expense_payment',
      amount: 5_000_000n,
    });
    const large = await doc(c, accountant.userId, {
      docType: 'expense_payment',
      amount: 5_000_001n,
    });
    expect((await act(accountant.token, small, 'submit').expect(200)).body.required).toBe(1);
    expect((await act(accountant.token, large, 'submit').expect(200)).body.required).toBe(2);
    expect((await act(c.token, small, 'approve').expect(200)).body.state).toBe('approved');
    expect((await act(c.token, large, 'approve').expect(200)).body.state).toBe('pending_approval');
  });

  it('changing the rules does not change documents already waiting', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, accountant.userId, { docType: 'expense_payment' });
    await act(accountant.token, id, 'submit').expect(200); // submitted under one-step rules
    await setSettings(c, 'expense_payment', { steps: 2 }).expect(204);
    expect((await act(c.token, id, 'approve').expect(200)).body.state).toBe('approved');
  });

  it('a company can restrict approvals to one role', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const admin = await person(c.tenantId, 'admin');
    await setSettings(c, 'expense_payment', { approverRoleId: await roleId(c, 'admin') }).expect(
      204,
    );
    const id = await doc(c, accountant.userId, { docType: 'expense_payment' });
    await act(accountant.token, id, 'submit').expect(200);
    expect(code(await act(c.token, id, 'approve').expect(403))).toBe('NOT_AN_APPROVER'); // even the Owner
    expect((await act(admin.token, id, 'approve').expect(200)).body.state).toBe('approved');
  });
});

describe('simultaneous actions', () => {
  it('two approvers acting at the same moment on a one-step document: exactly one approval', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const admin = await person(c.tenantId, 'admin');
    const id = await doc(c, accountant.userId);
    await act(accountant.token, id, 'submit').expect(200);
    const rs = await Promise.all([act(c.token, id, 'approve'), act(admin.token, id, 'approve')]);
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 409).map(code)).toEqual(['INVALID_TRANSITION']);
    expect(
      (await view(c.token, id)).history.filter((h: { action: string }) => h.action === 'approve'),
    ).toHaveLength(1);
  });

  it('two approvers at once on a two-step document: both count, in either order', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const admin = await person(c.tenantId, 'admin');
    await setSettings(c, 'expense_payment', { steps: 2 }).expect(204);
    const id = await doc(c, accountant.userId, { docType: 'expense_payment' });
    await act(accountant.token, id, 'submit').expect(200);
    const rs = await Promise.all([act(c.token, id, 'approve'), act(admin.token, id, 'approve')]);
    expect(rs.map((r) => r.status)).toEqual([200, 200]);
    expect(await view(c.token, id)).toMatchObject({ state: 'approved', approvalsGiven: 2 });
  });

  it('the same person clicking approve five times at once approves once', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    await setSettings(c, 'expense_payment', { steps: 2 }).expect(204);
    const id = await doc(c, accountant.userId, { docType: 'expense_payment' });
    await act(accountant.token, id, 'submit').expect(200);
    const rs = await Promise.all(Array.from({ length: 5 }, () => act(c.token, id, 'approve')));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await view(c.token, id)).approvalsGiven).toBe(1);
  });

  it('a stale version is refused when the caller sends one', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, accountant.userId);
    const v1 = (await view(accountant.token, id)).version;
    await act(accountant.token, id, 'submit', { expectedVersion: v1 }).expect(200);
    await act(accountant.token, id, 'cancel', { comment: 'stale', expectedVersion: v1 })
      .expect(409)
      .then((r) => expect(code(r)).toBe('VERSION_CONFLICT'));
  });
});

describe('company settings for approvals', () => {
  it('lists defaults, validates input, and records changes', async () => {
    const c = await company();
    const list = (await http.get('/workflow/settings').set(bearer(c.token)).expect(200)).body
      .settings as Array<Record<string, any>>;
    expect(list.map((s) => s.docType).sort()).toEqual([
      'bill',
      'expense',
      'expense_payment',
      'journal',
      'leave_request',
      'payroll_run',
      'requisition',
      'sales_invoice',
    ]);
    expect(list[0]).toMatchObject({
      steps: 1,
      threshold: null,
      approverRoleId: null,
      separationOfDuties: true,
    });
    await setSettings(c, 'payroll_run', { steps: 3 }).expect(422);
    await setSettings(c, 'payroll_run', { threshold: '12.5' }).expect(422);
    await setSettings(c, 'payroll_run', {}).expect(422);
    await setSettings(c, 'payroll_run', { approverRoleId: randomUUID() }).expect(422);
    expect(code(await setSettings(c, 'kyc', { steps: 2 }).expect(409))).toBe('NOT_CONFIGURABLE');
    expect(code(await setSettings(c, 'nope', { steps: 2 }).expect(422))).toBe('UNKNOWN_WORKFLOW');
    await setSettings(c, 'payroll_run', { steps: 2, threshold: '100' }).expect(204);
    const after = (
      await http.get('/workflow/settings').set(bearer(c.token)).expect(200)
    ).body.settings.find((s: any) => s.docType === 'payroll_run');
    expect(after).toMatchObject({ steps: 2, threshold: '100' });
    const e = (
      await http.get('/org/audit-log?action=settings_changed').set(bearer(c.token)).expect(200)
    ).body.data[0];
    expect(e.changes).toMatchObject({
      steps: { from: 1, to: 2 },
      threshold: { from: null, to: '100' },
    });
  });

  it('needs the settings permission', async () => {
    const c = await company();
    const sales = await person(c.tenantId, 'sales');
    await http.get('/workflow/settings').set(bearer(sales.token)).expect(403);
    await setSettings({ ...c, token: sales.token }, 'requisition', { steps: 2 }).expect(403);
  });
});

describe('companies are isolated', () => {
  it("another company cannot see, act on, or configure this one's documents", async () => {
    const a = await company();
    const b = await company();
    const accountant = await person(a.tenantId, 'accountant');
    const id = await doc(a, accountant.userId);
    await act(accountant.token, id, 'submit').expect(200);
    await http.get(`/workflow/instances/${id}`).set(bearer(b.token)).expect(404);
    await act(b.token, id, 'approve').expect(404);
    expect((await http.get('/workflow/inbox').set(bearer(b.token)).expect(200)).body.items).toEqual(
      [],
    );
    await setSettings(b, 'requisition', { steps: 2 }).expect(204);
    expect(
      (await http.get('/workflow/settings').set(bearer(a.token)).expect(200)).body.settings.find(
        (s: any) => s.docType === 'requisition',
      ).steps,
    ).toBe(1);
  });

  it('history cannot be edited or deleted, even by the database owner', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, accountant.userId);
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`UPDATE workflow_history SET comment='x' WHERE instance_id=$1`, [id]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`DELETE FROM workflow_history WHERE instance_id=$1`, [id]),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe('requisitions: everyone raises, the Owner decides', () => {
  it('any employee may raise and submit one, only the Owner may approve it, and a company can widen that', async () => {
    const c = await company();
    for (const role of ['sales', 'hr_officer', 'store_officer', 'accountant', 'admin']) {
      const p = await person(c.tenantId, role);
      const id = await doc(c, p.userId);
      await act(p.token, id, 'submit').expect(200);
      // not even an Admin or an Accountant can decide it
      const admin = await person(c.tenantId, 'admin');
      expect(code(await act(admin.token, id, 'approve').expect(403))).toBe('NOT_AN_APPROVER');
      expect((await act(c.token, id, 'approve').expect(200)).body.state).toBe('approved');
    }
    // the Owner can let anyone with the approve permission decide instead, and then an Accountant may
    await http
      .put('/workflow/settings/requisition')
      .set(bearer(c.token))
      .send({ approverRoleId: null })
      .expect(204);
    const sales = await person(c.tenantId, 'sales');
    const accountant = await person(c.tenantId, 'accountant');
    const id = await doc(c, sales.userId);
    await act(sales.token, id, 'submit').expect(200);
    expect((await act(accountant.token, id, 'approve').expect(200)).body.state).toBe('approved');
  });
});
