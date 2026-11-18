import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { EmailSender, type EmailMessage, MemoryEmailSender } from '../src/auth/email-sender.js';
import { TokenService } from '../src/auth/token.service.js';
import { Clock } from '../src/common/clock.js';
import { DbService } from '../src/db/db.service.js';
import { MAX_ATTEMPTS, EmailDispatcher } from '../src/notifications/email.service.js';
import { formatNaira } from '../src/notifications/format.js';
import { NotificationHandlers } from '../src/notifications/handlers.js';
import { JobsRunner } from '../src/notifications/jobs.runner.js';
import { NotificationsService } from '../src/notifications/notifications.service.js';
import { OutboxPublisher } from '../src/notifications/outbox.publisher.js';
import { WorkflowService } from '../src/workflow/workflow.service.js';
import { migratorPool, testEnv, url } from './helpers.js';

class FakeClock extends Clock {
  t = new Date();
  override now() {
    return new Date(this.t);
  }
  advance(ms: number) {
    this.t = new Date(this.t.getTime() + ms);
  }
}
/** A mailbox whose delivery can be made to fail on demand. */
class FlakyMail extends MemoryEmailSender {
  failing = 0;
  private counter = 0;
  override async send(msg: EmailMessage) {
    if (this.failing > 0) {
      this.failing--;
      throw new Error('provider unavailable');
    }
    this.sent.push(msg);
    return { messageId: `msg-${++this.counter}-${randomUUID().slice(0, 8)}` };
  }
}

const mail = new FlakyMail();
const clock = new FakeClock();
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let tokens: TokenService;
let wf: WorkflowService;
let publisher: OutboxPublisher;
let dispatcher: EmailDispatcher;
let handlers: NotificationHandlers;
let owner: pg.Pool;
let n = 0;
const PASSWORD = 'Harmattan-wind-2026';

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .overrideProvider(Clock)
    .useValue(clock)
    .compile();
  app = mod.createNestApplication();
  await app.init();
  http = request(app.getHttpServer());
  db = app.get(DbService);
  tokens = app.get(TokenService);
  wf = app.get(WorkflowService);
  publisher = app.get(OutboxPublisher);
  dispatcher = app.get(EmailDispatcher);
  handlers = app.get(NotificationHandlers);
  owner = migratorPool();
});
afterAll(async () => {
  await app.close();
  await owner.end();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
interface Co {
  tenantId: string;
  userId: string;
  email: string;
  token: string;
}
interface Person {
  userId: string;
  email: string;
  token: string;
}

async function company(): Promise<Co> {
  const email = `nt${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Notify Co',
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
  return { tenantId: r.body.tenantId, userId: r.body.userId, email, token: l.body.accessToken };
}
async function person(tenantId: string, roleKey: string): Promise<Person> {
  const userId = randomUUID();
  const email = `${roleKey}.${userId.slice(0, 8)}@example.ng`;
  await db.run({ tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x',$3,now())`,
      [userId, email, `${roleKey} person`],
    );
    const role = await tx.query(`SELECT id FROM roles WHERE key=$1`, [roleKey]);
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
      [randomUUID(), tenantId, userId, role.rows[0].id],
    );
  });
  return {
    userId,
    email,
    token: (await tokens.signAccess({ userId, tenantId, sessionId: randomUUID() })).token,
  };
}
const makeDoc = (
  c: Co,
  creator: string,
  over: { title?: string; amount?: bigint; docType?: string } = {},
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
          amount: over.amount ?? 8_500_000n,
        },
      ),
    )
    .then((r) => r.id);
const act = (token: string, id: string, action: string, body: object = {}) =>
  http.post(`/workflow/instances/${id}/${action}`).set(bearer(token)).send(body);
const feed = async (token: string, q = '') =>
  (await http.get(`/notifications${q}`).set(bearer(token)).expect(200)).body as {
    data: Array<Record<string, any>>;
    unreadCount: number;
    nextCursor: string | null;
  };
const titles = async (p: { token: string }) =>
  (await feed(p.token)).data.map((x) => x.title as string);
/** Empties both queues, so a test starts from a known state and counts only its own events. */
async function settle() {
  mail.failing = 0;
  for (let i = 0; i < 30; i++) {
    const p = await publisher.tick(200);
    const d = await dispatcher.tick(200);
    if (p.published + p.failed + p.dead + d.sent + d.failed + d.dead === 0) break;
  }
}
const emailsTo = (to: string) => mail.sent.filter((m) => m.to === to && m.kind === 'notification');
const pump = async () => {
  await publisher.tick();
  return dispatcher.tick();
};

describe('formatting', () => {
  it('writes naira from kobo without floating point', () => {
    expect(formatNaira('8500000')).toBe('₦85,000.00');
    expect(formatNaira(105n)).toBe('₦1.05');
    expect(formatNaira(0n)).toBe('₦0.00');
    expect(formatNaira('123456789012345678')).toBe('₦1,234,567,890,123,456.78');
    expect(formatNaira(-250n)).toBe('-₦2.50');
    expect(formatNaira(null)).toBe('');
  });
});

describe('approvals reach the right people', () => {
  beforeEach(settle);

  it('a submitted requisition notifies the approver, the Owner (not the author, nor others who could once approve), in app and by e-mail', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const admin = await person(c.tenantId, 'admin');
    const sales = await person(c.tenantId, 'sales');
    const readOnly = await person(c.tenantId, 'read_only');
    const id = await makeDoc(c, accountant.userId);
    await act(accountant.token, id, 'submit').expect(200);
    expect(await titles(c)).toEqual([]); // nothing before the worker runs
    const sentBefore = mail.sent.length;

    await publisher.tick();
    const expectedTitle = 'Approval needed: requisition "Generator fuel" (₦85,000.00)';
    expect(await titles(c)).toEqual([expectedTitle]);
    // requisitions are decided by the Owner alone, so an admin is not asked
    expect(await titles(admin)).toEqual([]);
    for (const p of [accountant, sales, readOnly]) expect(await titles(p), p.email).toEqual([]);
    const note = (await feed(c.token)).data[0]!;
    expect(note).toMatchObject({ category: 'approvals', link: '/approvals', read: false });
    expect(note.body).toContain('is waiting for your decision');

    expect(mail.sent.length).toBe(sentBefore); // e-mail is queued, not sent, until the dispatcher runs
    expect(await dispatcher.tick()).toMatchObject({ sent: 1 });
    expect(emailsTo(c.email)).toHaveLength(1);
    expect(emailsTo(admin.email)).toHaveLength(0);
    expect(emailsTo(c.email)[0]!.text).toContain('/approvals');
    const log = await owner.query(
      `SELECT status, body, provider_message_id FROM email_log WHERE tenant_id=$1 AND kind='notification'`,
      [c.tenantId],
    );
    expect(
      log.rows.every((r) => r.status === 'sent' && r.body === null && r.provider_message_id),
    ).toBe(true); // body cleared once sent
  });

  it("approval and rejection come back to the author, with the reviewer's reason", async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const a = await makeDoc(c, accountant.userId, { title: 'Toner' });
    const b = await makeDoc(c, accountant.userId, { title: 'Chairs' });
    for (const id of [a, b]) await act(accountant.token, id, 'submit').expect(200);
    await act(c.token, a, 'approve').expect(200);
    await act(c.token, b, 'reject', { comment: 'Over budget' }).expect(200);
    await pump();
    const mine = await feed(accountant.token);
    const approved = mine.data.find((x) => x.title.startsWith('Approved'))!;
    const rejected = mine.data.find((x) => x.title.startsWith('Rejected'))!;
    expect(approved.title).toBe('Approved: requisition "Toner" (₦85,000.00)');
    expect(rejected.body).toBe("Reviewer's note: Over budget");
    expect(emailsTo(accountant.email)).toHaveLength(2);
  });

  it('with two approvals, the second approvers are asked once the first has approved', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const admin = await person(c.tenantId, 'admin');
    await http
      .put('/workflow/settings/expense_payment')
      .set(bearer(c.token))
      .send({ steps: 2 })
      .expect(204);
    const id = await makeDoc(c, accountant.userId, { docType: 'expense_payment', title: 'Rent' });
    await act(accountant.token, id, 'submit').expect(200);
    await act(c.token, id, 'approve').expect(200);
    await pump();
    expect((await titles(admin)).some((t) => t.startsWith('Second approval needed'))).toBe(true);
    expect((await titles(c)).some((t) => t.startsWith('Second approval needed'))).toBe(false); // the first approver is not asked again
    expect((await titles(accountant)).some((t) => t.startsWith('Approved'))).toBe(false); // not approved yet
  });

  it("respects the company's approver-role restriction", async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const admin = await person(c.tenantId, 'admin');
    const adminRole = (
      await db.forTenant(c.tenantId, (tx) => tx.query(`SELECT id FROM roles WHERE key='admin'`))
    ).rows[0].id;
    await http
      .put('/workflow/settings/expense_payment')
      .set(bearer(c.token))
      .send({ approverRoleId: adminRole })
      .expect(204);
    const id = await makeDoc(c, accountant.userId, { docType: 'expense_payment', title: 'Fuel' });
    await act(accountant.token, id, 'submit').expect(200);
    await publisher.tick();
    expect((await titles(admin)).length).toBe(1);
    expect(await titles(c)).toEqual([]); // the Owner is not an approver for this workflow, so is not bothered
  });
});

describe('queue handling is exact: no duplicates, no losses', () => {
  beforeEach(settle);

  it('handling the same event twice notifies and e-mails once', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const id = await makeDoc(c, accountant.userId);
    await act(accountant.token, id, 'submit').expect(200);
    await publisher.tick();
    const count = async () => ({
      notes: (
        await owner.query(`SELECT count(*)::int n FROM notifications WHERE tenant_id=$1`, [
          c.tenantId,
        ])
      ).rows[0].n,
      mails: (
        await owner.query(
          `SELECT count(*)::int n FROM email_log WHERE tenant_id=$1 AND kind='notification'`,
          [c.tenantId],
        )
      ).rows[0].n,
    });
    const first = await count();
    expect(first.notes).toBeGreaterThan(0);
    await owner.query(
      `UPDATE outbox_events SET published_at=NULL, locked_until=NULL WHERE tenant_id=$1`,
      [c.tenantId],
    ); // pretend a crash lost the "published" mark
    expect(await publisher.tick()).toMatchObject({ published: 1, failed: 0 }); // handled cleanly, not failed
    expect(await count()).toEqual(first);
    expect(
      (
        await owner.query(
          `SELECT count(*)::int n FROM outbox_events WHERE tenant_id=$1 AND published_at IS NULL`,
          [c.tenantId],
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it('two workers running at once handle every event exactly once', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    for (let i = 0; i < 12; i++)
      await act(
        accountant.token,
        await makeDoc(c, accountant.userId, { title: `Doc ${i}` }),
        'submit',
      ).expect(200);
    const results = await Promise.all([publisher.tick(), publisher.tick(), publisher.tick()]);
    expect(results.reduce((s, r) => s + r.published, 0)).toBe(12);
    expect((await feed(c.token, '?limit=100')).data).toHaveLength(12); // the owner was asked about each, once
    expect(
      (
        await owner.query(
          `SELECT count(*)::int n FROM outbox_events WHERE tenant_id=$1 AND published_at IS NULL`,
          [c.tenantId],
        )
      ).rows[0].n,
    ).toBe(0);
  });

  it('a worker skips rows another worker is holding, instead of waiting for them or taking them', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    await act(
      accountant.token,
      await makeDoc(c, accountant.userId, { title: 'Held' }),
      'submit',
    ).expect(200);
    await publisher.tick(500); // settle other tests' leftovers, leaving this company's event... handled below
    await act(
      accountant.token,
      await makeDoc(c, accountant.userId, { title: 'Held again' }),
      'submit',
    ).expect(200);
    const w = new pg.Pool({ connectionString: url('barakah_worker', 'worker_dev') });
    const holder = await w.connect();
    const quick = (p: Promise<unknown>) =>
      Promise.race([p, new Promise((r) => setTimeout(() => r('BLOCKED'), 2000))]);
    try {
      // Phase 1: another worker is part-way through claiming the pending events.
      await holder.query('BEGIN');
      await holder.query(
        `SELECT id FROM outbox_events WHERE published_at IS NULL AND NOT dead FOR UPDATE`,
      );
      expect(await quick(publisher.tick())).toMatchObject({ published: 0 }); // returns at once, taking nothing
      await holder.query('ROLLBACK');
      expect((await publisher.tick()).published).toBeGreaterThan(0); // released: the work gets done

      // Phase 2: the same for queued e-mail.
      await dispatcher.tick(500);
      await act(
        accountant.token,
        await makeDoc(c, accountant.userId, { title: 'Held mail' }),
        'submit',
      ).expect(200);
      await publisher.tick();
      await holder.query('BEGIN');
      await holder.query(`SELECT id FROM email_log WHERE status IN ('queued','failed') FOR UPDATE`);
      expect(await quick(dispatcher.tick())).toMatchObject({ sent: 0 });
      await holder.query('ROLLBACK');
      expect((await dispatcher.tick()).sent).toBeGreaterThan(0);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
      await w.end();
    }
  });

  it('a failing handler is retried later, and one poison event never blocks the others', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    const poison = await makeDoc(c, accountant.userId, { title: 'Poison' });
    const fine = await makeDoc(c, accountant.userId, { title: 'Fine' });
    await act(accountant.token, poison, 'submit').expect(200);
    await act(accountant.token, fine, 'submit').expect(200);

    const original = handlers.handle.bind(handlers);
    let failing = true;
    handlers.handle = async (tx, e) => {
      if (failing && e.payload.title === 'Poison') throw new Error('handler exploded');
      return original(tx, e);
    };
    try {
      expect(await publisher.tick()).toMatchObject({ published: 1, failed: 1 });
      expect((await titles(c)).some((t) => t.includes('Fine'))).toBe(true);
      expect((await titles(c)).some((t) => t.includes('Poison'))).toBe(false);
      expect(await publisher.tick()).toMatchObject({ published: 0, failed: 0 }); // leased: not retried straight away
      failing = false;
      clock.advance(61_000);
      expect(await publisher.tick()).toMatchObject({ published: 1 });
      expect((await titles(c)).some((t) => t.includes('Poison'))).toBe(true);
    } finally {
      handlers.handle = original;
    }
  });

  it('after five failures an event is parked as dead, with the reason', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    await act(
      accountant.token,
      await makeDoc(c, accountant.userId, { title: 'Hopeless' }),
      'submit',
    ).expect(200);
    const original = handlers.handle.bind(handlers);
    handlers.handle = async () => {
      throw new Error('always broken');
    };
    try {
      let dead = 0;
      for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
        dead += (await publisher.tick()).dead;
        clock.advance(13 * 3_600_000);
      }
      expect(dead).toBe(1);
    } finally {
      handlers.handle = original;
    }
    const row = (
      await owner.query(
        `SELECT dead, attempts, last_error, published_at FROM outbox_events WHERE tenant_id=$1`,
        [c.tenantId],
      )
    ).rows[0];
    expect(row).toMatchObject({
      dead: true,
      attempts: MAX_ATTEMPTS,
      last_error: 'always broken',
      published_at: null,
    });
    expect(await publisher.tick()).toMatchObject({ published: 0, failed: 0, dead: 0 }); // never picked up again
  });
});

describe('e-mail delivery', () => {
  beforeEach(settle);

  /** The dispatcher works one global queue, so leftovers from other tests are delivered first. */
  async function drain() {
    mail.failing = 0;
    for (let i = 0; i < 20; i++) if ((await dispatcher.tick(100)).sent === 0) break;
  }
  async function queueOne() {
    await drain();
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    await act(accountant.token, await makeDoc(c, accountant.userId), 'submit').expect(200);
    await publisher.tick();
    return c;
  }
  const row = async (c: Co) =>
    (
      await owner.query(
        `SELECT status, attempts, next_attempt_at, last_error, body FROM email_log WHERE tenant_id=$1 AND kind='notification'`,
        [c.tenantId],
      )
    ).rows[0];

  it('a failed send is retried with growing delays, then parked as dead', async () => {
    const c = await queueOne();
    mail.failing = 100;
    try {
      expect(await dispatcher.tick()).toMatchObject({ failed: 1 });
      let r = await row(c);
      expect(r).toMatchObject({
        status: 'failed',
        attempts: 1,
        last_error: 'provider unavailable',
      });
      expect(r.body).not.toBeNull(); // still needed for the retry
      expect(await dispatcher.tick()).toMatchObject({ sent: 0, failed: 0 }); // not due yet
      const delays: number[] = [];
      for (let i = 2; i <= MAX_ATTEMPTS; i++) {
        const before = clock.now().getTime();
        clock.advance(13 * 3_600_000);
        await dispatcher.tick();
        r = await row(c);
        delays.push(new Date(r.next_attempt_at).getTime() - clock.now().getTime());
        expect(r.attempts).toBe(i);
        void before;
      }
      expect(r.status).toBe('dead');
      expect(delays.slice(0, 3).every((d, i, a) => i === 0 || d > a[i - 1]!)).toBe(true); // delays grow
    } finally {
      mail.failing = 0;
    }
  });

  it('recovers when the provider comes back', async () => {
    const c = await queueOne();
    mail.failing = 1;
    await dispatcher.tick();
    expect((await row(c)).status).toBe('failed');
    clock.advance(61_000);
    expect(await dispatcher.tick()).toMatchObject({ sent: 1 });
    expect(await row(c)).toMatchObject({ status: 'sent', body: null, last_error: null });
  });

  it('two dispatchers at once never send the same message twice', async () => {
    const c = await queueOne();
    const before = emailsTo(c.email).length;
    await Promise.all([dispatcher.tick(), dispatcher.tick(), dispatcher.tick()]);
    expect(emailsTo(c.email).length - before).toBe(1);
  });

  it('a bounce flags the message', async () => {
    const c = await queueOne();
    await dispatcher.tick();
    const id = (
      await owner.query(
        `SELECT provider_message_id FROM email_log WHERE tenant_id=$1 AND status='sent' LIMIT 1`,
        [c.tenantId],
      )
    ).rows[0].provider_message_id;
    expect(await dispatcher.markBounced(id)).toBe(true);
    expect(await dispatcher.markBounced('no-such-message')).toBe(false);
    expect(
      (
        await owner.query(`SELECT 1 FROM email_log WHERE tenant_id=$1 AND status='bounced'`, [
          c.tenantId,
        ])
      ).rowCount,
    ).toBe(1);
  });

  it('mail with a secret link is logged without its body, and a failure never breaks sign-up', async () => {
    mail.failing = 1;
    const email = `fail${Date.now()}${++n}@example.ng`;
    await http
      .post('/auth/register')
      .send({
        businessName: 'Mailless Co',
        ownerName: 'Owner',
        email,
        phone: '+234 803 000 0000',
        password: PASSWORD,
      })
      .expect(201);
    const failed = await owner.query(
      `SELECT status, body, last_error FROM email_log WHERE to_email=$1`,
      [email],
    );
    expect(failed.rows[0]).toMatchObject({
      status: 'failed',
      body: null,
      last_error: 'provider unavailable',
    });
    await http.post('/auth/resend-verification').send({ email }).expect(202);
    const token = mail.last('verify_email', email)!.token;
    const logs = (await owner.query(`SELECT * FROM email_log`)).rows
      .map((r) => JSON.stringify(r))
      .join('\n');
    expect(logs).not.toContain(token); // no secret ever reaches the delivery log
    expect(logs).not.toMatch(/verify-email\?token/);
  });

  it('the company can see its delivery status, and only with the settings permission', async () => {
    const c = await queueOne();
    await dispatcher.tick();
    const r = await http.get('/org/email-log').set(bearer(c.token)).expect(200);
    expect(r.body.data[0]).toMatchObject({ kind: 'notification', status: 'sent' });
    expect(JSON.stringify(r.body)).not.toMatch(/body/);
    await http
      .get('/org/email-log?status=dead')
      .set(bearer(c.token))
      .expect(200)
      .then((x) => expect(x.body.data).toEqual([]));
    await http
      .get('/org/email-log')
      .set(bearer((await person(c.tenantId, 'sales')).token))
      .expect(403);
  });
});

describe('what people see', () => {
  it('lists newest first with an unread count, marks read, and pages with a cursor', async () => {
    const c = await company();
    const svc = app.get(NotificationsService);
    await db.forTenant(c.tenantId, async (tx) => {
      for (let i = 0; i < 25; i++)
        await svc.create(tx, c.tenantId, {
          userId: c.userId,
          email: c.email,
          category: 'system',
          title: `Note ${i}`,
        });
    });
    const first = await feed(c.token, '?limit=10');
    expect(first.data).toHaveLength(10);
    expect(first.unreadCount).toBe(25);
    expect(first.nextCursor).toBeTruthy();
    const seen: string[] = first.data.map((x) => x.id);
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await feed(c.token, `?limit=10&cursor=${cursor}`);
      seen.push(...page.data.map((x) => x.id));
      cursor = page.nextCursor;
    }
    expect(new Set(seen).size).toBe(25);

    expect(
      (
        await http
          .post('/notifications/read')
          .set(bearer(c.token))
          .send({ ids: seen.slice(0, 5) })
          .expect(200)
      ).body.updated,
    ).toBe(5);
    expect(
      (await http.get('/notifications/unread-count').set(bearer(c.token)).expect(200)).body
        .unreadCount,
    ).toBe(20);
    expect((await feed(c.token, '?unread=true&limit=100')).data).toHaveLength(20);
    expect(
      (await http.post('/notifications/read-all').set(bearer(c.token)).expect(200)).body.updated,
    ).toBe(20);
    expect((await feed(c.token)).unreadCount).toBe(0);
    await http.get('/notifications?cursor=bm90LWEtY3Vyc29y').set(bearer(c.token)).expect(422);
  });

  it("a colleague cannot read, count or mark anyone else's notifications", async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    await act(accountant.token, await makeDoc(c, accountant.userId), 'submit').expect(200);
    await publisher.tick();
    const mine = await feed(c.token);
    expect(mine.data).toHaveLength(1);
    expect((await feed(accountant.token)).data).toEqual([]);
    expect(
      (await http.get('/notifications/unread-count').set(bearer(accountant.token)).expect(200)).body
        .unreadCount,
    ).toBe(0);
    expect(
      (
        await http
          .post('/notifications/read')
          .set(bearer(accountant.token))
          .send({ ids: [mine.data[0]!.id] })
          .expect(200)
      ).body.updated,
    ).toBe(0);
    expect((await feed(c.token)).unreadCount).toBe(1); // untouched
  });

  it('another company sees nothing of this one', async () => {
    const a = await company();
    const b = await company();
    const accountant = await person(a.tenantId, 'accountant');
    await act(accountant.token, await makeDoc(a, accountant.userId), 'submit').expect(200);
    await publisher.tick();
    expect((await feed(b.token)).data).toEqual([]);
    expect(
      (
        await owner.query(`SELECT count(*)::int n FROM notifications WHERE tenant_id=$1`, [
          a.tenantId,
        ])
      ).rows[0].n,
    ).toBeGreaterThan(0);
  });

  it('links must stay inside the app', async () => {
    const c = await company();
    await expect(
      db.forTenant(c.tenantId, (tx) =>
        app.get(NotificationsService).create(tx, c.tenantId, {
          userId: c.userId,
          email: c.email,
          category: 'system',
          title: 'x',
          link: 'https://evil.example',
        }),
      ),
    ).rejects.toThrow(/in-app paths/);
  });
});

describe('e-mail preferences (PRD NOTIF-003)', () => {
  it('defaults to e-mail on, can be switched off per category, and in-app notifications continue', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    expect(
      (await http.get('/notifications/preferences').set(bearer(c.token)).expect(200)).body,
    ).toMatchObject({
      email: { approvals: true, invoices: true, reminders: true, security: true, billing: true },
      alwaysOn: ['security', 'billing'],
    });
    await http
      .put('/notifications/preferences')
      .set(bearer(c.token))
      .send({ email: { approvals: false } })
      .expect(204);
    expect(
      (await http.get('/notifications/preferences').set(bearer(c.token)).expect(200)).body.email
        .approvals,
    ).toBe(false);
    const sentBefore = emailsTo(c.email).length;
    await act(accountant.token, await makeDoc(c, accountant.userId), 'submit').expect(200);
    await pump();
    expect((await feed(c.token)).data).toHaveLength(1); // still told in the app
    expect(emailsTo(c.email).length).toBe(sentBefore); // but not by e-mail
    await http
      .put('/notifications/preferences')
      .set(bearer(c.token))
      .send({ email: { approvals: true } })
      .expect(204);
  });

  it('security and billing e-mails cannot be turned off, and unknown categories are refused', async () => {
    const c = await company();
    const r = await http
      .put('/notifications/preferences')
      .set(bearer(c.token))
      .send({ email: { security: false } })
      .expect(422);
    expect(r.body.code).toBe('CANNOT_DISABLE');
    await http
      .put('/notifications/preferences')
      .set(bearer(c.token))
      .send({ email: { billing: false } })
      .expect(422);
    await http
      .put('/notifications/preferences')
      .set(bearer(c.token))
      .send({ email: { marketing: false } })
      .expect(422);
    await http
      .put('/notifications/preferences')
      .set(bearer(c.token))
      .send({ email: { security: true } })
      .expect(204); // saying "on" is fine
  });

  it('preferences are per person', async () => {
    const c = await company();
    const admin = await person(c.tenantId, 'admin');
    await http
      .put('/notifications/preferences')
      .set(bearer(admin.token))
      .send({ email: { approvals: false } })
      .expect(204);
    expect(
      (await http.get('/notifications/preferences').set(bearer(c.token)).expect(200)).body.email
        .approvals,
    ).toBe(true);
  });
});

describe('organisation events', () => {
  it("changing someone's role tells them, and the e-mail goes out whatever their preferences say", async () => {
    const c = await company();
    const sales = await person(c.tenantId, 'sales');
    await http
      .put('/notifications/preferences')
      .set(bearer(sales.token))
      .send({ email: { approvals: false, invoices: false, reminders: false } })
      .expect(204);
    const roles = (await http.get('/org/roles').set(bearer(c.token)).expect(200)).body.roles;
    const members = (await http.get('/org/users').set(bearer(c.token)).expect(200)).body.members;
    const target = members.find((m: any) => m.userId === sales.userId);
    await http
      .patch(`/org/users/${target.id}`)
      .set(bearer(c.token))
      .send({ roleId: roles.find((r: any) => r.key === 'read_only').id })
      .expect(200);
    await pump();
    const note = (await feed(sales.token)).data[0]!;
    expect(note).toMatchObject({ category: 'security', title: 'Your access changed' });
    expect(note.body).toBe('Your role is now Read-only (it was Sales).');
    expect(emailsTo(sales.email)).toHaveLength(1);
  });

  it('an accepted invitation tells whoever sent it', async () => {
    const c = await company();
    const roleId = (await http.get('/org/roles').set(bearer(c.token)).expect(200)).body.roles.find(
      (r: any) => r.key === 'sales',
    ).id;
    const invitee = `inv${Date.now()}${++n}@example.ng`;
    await http
      .post('/org/invitations')
      .set(bearer(c.token))
      .send({ email: invitee, roleId })
      .expect(201);
    await http
      .post('/org/invitations/accept')
      .send({
        token: mail.last('invitation', invitee)!.token,
        name: 'Bashir Musa',
        password: PASSWORD,
      })
      .expect(201);
    await publisher.tick();
    expect(await titles(c)).toContain(`${invitee} accepted your invitation`);
  });
});

describe('the background worker has the least privilege it needs', () => {
  const as = (role: string, pass: string) => new pg.Pool({ connectionString: url(role, pass) });

  it('can see and update the two queues across companies, and nothing else', async () => {
    const w = as('barakah_worker', 'worker_dev');
    try {
      expect(
        (await w.query(`SELECT count(*)::int n FROM outbox_events`)).rows[0].n,
      ).toBeGreaterThan(0);
      expect((await w.query(`SELECT count(*)::int n FROM email_log`)).rows[0].n).toBeGreaterThan(0);
      for (const table of [
        'users',
        'accounts',
        'journal_lines',
        'tenant_users',
        'notifications',
        'audit_log',
        'refresh_tokens',
      ]) {
        await expect(w.query(`SELECT 1 FROM ${table} LIMIT 1`), table).rejects.toThrow(
          /permission denied/,
        );
      }
      await expect(
        w.query(
          `INSERT INTO outbox_events (tenant_id, event_type, aggregate_type, aggregate_id) VALUES ($1,'x','x',$1)`,
          [randomUUID()],
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(w.query(`DELETE FROM outbox_events`)).rejects.toThrow(/permission denied/);
    } finally {
      await w.end();
    }
  });

  it("the application role sees only its own company's queue entries, and none with no company", async () => {
    const a = await company();
    const b = await company();
    const accountant = await person(a.tenantId, 'accountant');
    await act(accountant.token, await makeDoc(a, accountant.userId), 'submit').expect(200);
    const seen = (
      await db.forTenant(b.tenantId, (tx) => tx.query(`SELECT tenant_id FROM outbox_events`))
    ).rows.map((r) => r.tenant_id);
    expect(seen.every((t) => t === b.tenantId)).toBe(true);
    expect((await db.withoutTenant((tx) => tx.query(`SELECT 1 FROM outbox_events`))).rowCount).toBe(
      0,
    );
    expect((await db.withoutTenant((tx) => tx.query(`SELECT 1 FROM email_log`))).rowCount).toBe(0); // company-less mail is write-only
  });

  it('the runner does both jobs in one pass, and the API process does not poll by default', async () => {
    const c = await company();
    const accountant = await person(c.tenantId, 'accountant');
    await act(accountant.token, await makeDoc(c, accountant.userId), 'submit').expect(200);
    const before = emailsTo(c.email).length;
    await app.get(JobsRunner).runOnce();
    expect((await feed(c.token)).data).toHaveLength(1);
    expect(emailsTo(c.email).length).toBe(before + 1);
    expect(process.env.JOBS_ENABLED ?? 'false').not.toBe('true'); // set only by src/worker.ts
  });
});
