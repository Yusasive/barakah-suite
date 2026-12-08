import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { TokenService } from '../src/auth/token.service.js';
import { BillingJobs } from '../src/billing/billing.jobs.js';
import { BillingService } from '../src/billing/billing.service.js';
import { FakeGateway } from '../src/billing/fake.gateway.js';
import { PaymentGateway } from '../src/billing/payment-gateway.js';
import { loadEnv } from '../src/config/env.js';
import { configureApp } from '../src/security/http.js';
import { EntitlementsService } from '../src/access/entitlements.service.js';
import { DbService } from '../src/db/db.service.js';
import { EmailDispatcher } from '../src/notifications/email.service.js';
import { OutboxPublisher } from '../src/notifications/outbox.publisher.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
const gateway = new FakeGateway();
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let tokens: TokenService;
let jobs: BillingJobs;
let publisher: OutboxPublisher;
let dispatcher: EmailDispatcher;
let n = 0;
const PASSWORD = 'Harmattan-wind-2026';
const DAY = 86_400_000;

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .overrideProvider(PaymentGateway)
    .useValue(gateway)
    .compile();
  app = mod.createNestApplication();
  configureApp(app, loadEnv(testEnv())); // as in production: this is what keeps the exact webhook bytes
  await app.init();
  http = request(app.getHttpServer());
  db = app.get(DbService);
  tokens = app.get(TokenService);
  jobs = app.get(BillingJobs);
  publisher = app.get(OutboxPublisher);
  dispatcher = app.get(EmailDispatcher);
});
afterAll(async () => {
  await app.close();
});
beforeEach(() => {
  gateway.failInitialize = false;
  gateway.failVerify = false;
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
interface Co {
  tenantId: string;
  userId: string;
  email: string;
  token: string;
}

async function company(planKey?: string): Promise<Co> {
  const email = `bl${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Billing Co',
      ownerName: 'Owner One',
      email,
      phone: '+234 803 000 0000',
      password: PASSWORD,
      ...(planKey ? { planKey } : {}),
    })
    .expect(201);
  await http
    .post('/auth/verify-email')
    .send({ token: mail.last('verify_email', email)!.token })
    .expect(204);
  const l = await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { tenantId: r.body.tenantId, userId: r.body.userId, email, token: l.body.accessToken };
}

const checkout = (c: Co, planKey: string, period: 'monthly' | 'yearly', key?: string) => {
  const r = http.post('/billing/checkout').set(bearer(c.token));
  if (key) r.set('Idempotency-Key', key);
  return r.send({ planKey, period });
};
const sub = async (c: Co) =>
  (await http.get('/billing/subscription').set(bearer(c.token)).expect(200)).body;
const deliver = (reference: string, signature?: string) => {
  const w = gateway.webhookFor(reference);
  return http
    .post('/webhooks/paystack')
    .set('content-type', 'application/json')
    .set('x-paystack-signature', signature ?? w.signature)
    .send(w.body.toString());
};

async function pay(c: Co, planKey: string, period: 'monthly' | 'yearly') {
  const out = (await checkout(c, planKey, period).expect(200)).body;
  const ref = out.invoice.reference as string;
  gateway.succeed(ref);
  await deliver(ref).expect(200);
  return out;
}
const rows = <T = any>(c: Co, sql: string, args: unknown[] = []) =>
  db.forTenant(c.tenantId, async (tx) => (await tx.query(sql, args)).rows as T[]);
const setSub = (c: Co, set: string, args: unknown[] = []) =>
  db.forTenant(c.tenantId, (tx) => tx.query(`UPDATE subscriptions SET ${set}`, args));
async function addUsers(c: Co, count: number) {
  for (let i = 0; i < count; i++) {
    const userId = randomUUID();
    await db.run({ tenantId: c.tenantId, userId }, async (tx) => {
      await tx.query(
        `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x','Extra',now())`,
        [userId, `x${userId.slice(0, 8)}@example.ng`],
      );
      const role = await tx.query(`SELECT id FROM roles WHERE key='read_only'`);
      await tx.query(
        `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
        [randomUUID(), c.tenantId, userId, role.rows[0].id],
      );
    });
  }
}

describe('plans and the trial', () => {
  it('lists plans publicly, in kobo, without partner prices', async () => {
    const r = await http.get('/billing/plans').expect(200);
    expect(r.body.plans).toHaveLength(11);
    const g = r.body.plans.find((p: any) => p.key === 'growth-standard');
    expect(g.monthlyPrice).toBe('2175600');
    expect(g.yearlyPrice).toBe('23496480');
    expect(g.yearlySavings).toBe('2610720');
    expect(JSON.stringify(r.body)).not.toMatch(/partner/i);
  });

  it('a new company starts a trial on the chosen plan, or the default', async () => {
    const a = await company();
    const sa = await sub(a);
    expect(sa.status).toBe('trialing');
    expect(sa.plan.key).toBe('growth-standard');
    expect(sa.daysLeft).toBeGreaterThan(12);
    const b = await company('starter-basic');
    expect((await sub(b)).plan.key).toBe('starter-basic');
  });

  it('an unknown plan is refused at registration and nothing is created', async () => {
    const email = `bl${Date.now()}${++n}@example.ng`;
    const r = await http.post('/auth/register').send({
      businessName: 'No Plan Co',
      ownerName: 'Owner One',
      email,
      phone: '+234 803 000 0000',
      password: PASSWORD,
      planKey: 'nope',
    });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('UNKNOWN_PLAN');
  });
});

describe('paying', () => {
  it('charges exactly the plan price, and activates only when the signed webhook arrives', async () => {
    const c = await company();
    const out = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body;
    expect(out.invoice.total).toBe('2175600');
    expect(out.authorizationUrl).toContain(out.invoice.reference);
    expect((await sub(c)).status).toBe('trialing'); // raising an invoice changes nothing
    gateway.succeed(out.invoice.reference);
    await deliver(out.invoice.reference).expect(200);
    const s = await sub(c);
    expect(s.status).toBe('active');
    expect(s.billingPeriod).toBe('monthly');
    const days = (new Date(s.currentPeriodEnd).getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(27);
    expect(days).toBeLessThan(32);
  });

  it('a yearly plan is charged the yearly price, not twelve months', async () => {
    const c = await company();
    const out = await pay(c, 'growth-standard', 'yearly');
    expect(out.invoice.total).toBe('23496480');
    const s = await sub(c);
    expect((new Date(s.currentPeriodEnd).getTime() - Date.now()) / DAY).toBeGreaterThan(360);
  });

  it('the same Idempotency-Key returns the same invoice, however many times it is sent', async () => {
    const c = await company();
    const key = `key-${randomUUID()}`;
    const rs = await Promise.all(
      [1, 2, 3].map(() => checkout(c, 'growth-standard', 'monthly', key)),
    );
    // Concurrent first sends may race to the unique index; whichever lost must not have made a second invoice.
    const ok = rs.filter((r) => r.status === 200);
    expect(ok.length).toBeGreaterThan(0);
    expect(new Set(ok.map((r) => r.body.invoice.id)).size).toBe(1);
    expect(await rows(c, `SELECT 1 FROM billing_invoices`)).toHaveLength(1);
  });

  it('invoice numbers are sequential, formatted BSB-######', async () => {
    const c = await company();
    const a = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body.invoice.number;
    const b = (await checkout(c, 'growth-premium', 'monthly').expect(200)).body.invoice.number;
    expect(a).toMatch(/^BSB-\d{6}$/);
    expect(Number(b.slice(4))).toBeGreaterThan(Number(a.slice(4)));
  });

  it('a payment provider outage voids the invoice and says nothing was charged', async () => {
    const c = await company();
    gateway.failInitialize = true;
    const r = await checkout(c, 'growth-standard', 'monthly');
    expect(r.status).toBe(502);
    expect(r.body.code).toBe('PAYMENT_UNAVAILABLE');
    expect((await rows(c, `SELECT status FROM billing_invoices`)).map((x) => x.status)).toEqual([
      'void',
    ]);
    expect((await sub(c)).status).toBe('trialing');
  });

  it('an unknown plan or a bad period is refused', async () => {
    const c = await company();
    expect((await checkout(c, 'nope', 'monthly')).body.code).toBe('PLAN_NOT_FOUND');
    expect((await checkout(c, 'growth-standard', 'weekly' as any)).status).toBe(422);
  });
});

describe('webhooks', () => {
  it('rejects a bad or missing signature, and changes nothing', async () => {
    const c = await company();
    const out = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body;
    gateway.succeed(out.invoice.reference);
    expect((await deliver(out.invoice.reference, 'f'.repeat(128))).status).toBe(401);
    const w = gateway.webhookFor(out.invoice.reference);
    expect(
      (
        await http
          .post('/webhooks/paystack')
          .set('content-type', 'application/json')
          .send(w.body.toString())
      ).status,
    ).toBe(401);
    expect((await sub(c)).status).toBe('trialing');
  });

  it('a signature over different bytes does not authenticate a tampered body', async () => {
    const c = await company();
    const out = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body;
    gateway.succeed(out.invoice.reference);
    const w = gateway.webhookFor(out.invoice.reference);
    const tampered = Buffer.from(w.body.toString().replace('charge.success', 'charge.success ')); // one extra space
    const r = await http
      .post('/webhooks/paystack')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', w.signature)
      .send(tampered.toString());
    expect(r.status).toBe(401);
  });

  it('ten concurrent deliveries of one event activate exactly once', async () => {
    const c = await company();
    const out = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body;
    gateway.succeed(out.invoice.reference);
    const rs = await Promise.all(Array.from({ length: 10 }, () => deliver(out.invoice.reference)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(await rows(c, `SELECT 1 FROM billing_payments`)).toHaveLength(1);
    expect(await rows(c, `SELECT 1 FROM settlements`)).toHaveLength(1);
    expect(await rows(c, `SELECT 1 FROM audit_log WHERE action='payment_succeeded'`)).toHaveLength(
      1,
    );
    const first = (await sub(c)).currentPeriodEnd;
    await deliver(out.invoice.reference).expect(200); // a late replay changes nothing
    expect((await sub(c)).currentPeriodEnd).toBe(first);
  });

  it('a payment of the wrong amount activates nothing and is recorded for a human', async () => {
    const c = await company();
    const out = (await checkout(c, 'growth-premium', 'monthly').expect(200)).body;
    gateway.succeed(out.invoice.reference, { amountKobo: 100n });
    const r = await deliver(out.invoice.reference).expect(200);
    expect(r.body.status).toBe('rejected');
    expect((await sub(c)).status).toBe('trialing');
    expect((await rows(c, `SELECT status FROM billing_invoices`))[0]!.status).toBe('open');
    expect(await rows(c, `SELECT 1 FROM audit_log WHERE action='payment_mismatch'`)).toHaveLength(
      1,
    );
  });

  it('a webhook for an unknown or foreign reference is acknowledged and ignored', async () => {
    const c = await company();
    const out = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body;
    const ghost = `bsb-${randomUUID()}-${'a'.repeat(12)}`;
    gateway.transactions.set(ghost, {
      ...gateway.transactions.get(out.invoice.reference)!,
      providerId: String(Math.floor(Math.random() * 1e9) + 5000),
      status: 'success',
    });
    const r = await deliver(ghost).expect(200);
    expect(r.body.status).toBe('ignored');
    const junk = 'not-our-reference';
    gateway.transactions.set(junk, {
      ...gateway.transactions.get(out.invoice.reference)!,
      providerId: String(Math.floor(Math.random() * 1e9) + 5000),
      status: 'success',
    });
    expect((await deliver(junk).expect(200)).body.status).toBe('ignored');
  });

  it('a failed payment event does not activate, and a later successful one does', async () => {
    const c = await company();
    const out = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body;
    gateway.fail(out.invoice.reference);
    const r = await deliver(out.invoice.reference).expect(200);
    expect(r.body.status).toBe('not_paid');
    expect((await sub(c)).status).toBe('trialing');
    gateway.succeed(out.invoice.reference);
    await http
      .post('/webhooks/paystack')
      .set('content-type', 'application/json')
      .set('x-paystack-signature', gateway.webhookFor(out.invoice.reference).signature)
      .send(gateway.webhookFor(out.invoice.reference).body.toString())
      .expect(200);
    expect((await sub(c)).status).toBe('active');
  });

  it('when the provider cannot be asked, the webhook is answered 503 so the provider retries, then succeeds', async () => {
    const c = await company();
    const out = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body;
    gateway.succeed(out.invoice.reference);
    gateway.failVerify = true;
    expect((await deliver(out.invoice.reference)).status).toBe(503);
    expect((await sub(c)).status).toBe('trialing');
    gateway.failVerify = false;
    await deliver(out.invoice.reference).expect(200);
    expect((await sub(c)).status).toBe('active');
  });

  it('a lost webhook is repaired by reconciliation', async () => {
    const c = await company();
    const out = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body;
    gateway.succeed(out.invoice.reference); // paid, but no webhook ever arrives
    await jobs.tick();
    expect((await sub(c)).status).toBe('trialing'); // too soon: the webhook may still be on its way
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(`UPDATE billing_invoices SET created_at = now() - interval '20 minutes'`),
    );
    const r = await jobs.tick();
    expect(r.reconciled).toBeGreaterThanOrEqual(1);
    expect((await sub(c)).status).toBe('active');
  });

  it('an invoice nobody paid for a week is voided', async () => {
    const c = await company();
    await checkout(c, 'growth-standard', 'monthly').expect(200);
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(`UPDATE billing_invoices SET created_at = now() - interval '8 days'`),
    );
    await jobs.tick();
    expect((await rows(c, `SELECT status FROM billing_invoices`))[0]!.status).toBe('void');
  });
});

describe('settlement snapshot', () => {
  it('freezes what the partner is owed at the moment of payment', async () => {
    const c = await company();
    await pay(c, 'growth-standard', 'monthly');
    const [s] = await rows(
      c,
      `SELECT amount_paid, partner_amount, net_amount, referral_code FROM settlements`,
    );
    const [pv] = await rows(
      c,
      `SELECT partner_monthly_price FROM plan_versions pv JOIN plans p ON p.id=pv.plan_id WHERE p.key='growth-standard'`,
    );
    expect(s.partner_amount).toBe(pv.partner_monthly_price);
    expect(BigInt(s.net_amount)).toBe(BigInt(s.amount_paid) - BigInt(s.partner_amount));
    // A later price change must not alter it: the rows are immutable to the application.
    await expect(
      db.forTenant(c.tenantId, (tx) => tx.query(`UPDATE settlements SET partner_amount = 1`)),
    ).rejects.toThrow();
  });
});

describe('changing plan', () => {
  it('an upgrade charges only the difference and keeps the period', async () => {
    const c = await company();
    await pay(c, 'growth-standard', 'monthly');
    const before = (await sub(c)).currentPeriodEnd;
    const out = (await checkout(c, 'growth-premium', 'monthly').expect(200)).body;
    expect(out.invoice.total).toBe('470400'); // 26,460 - 21,756
    gateway.succeed(out.invoice.reference);
    await deliver(out.invoice.reference).expect(200);
    const s = await sub(c);
    expect(s.plan.key).toBe('growth-premium');
    expect(s.currentPeriodEnd).toBe(before);
  });

  it('a downgrade is scheduled for renewal, not applied now, and costs nothing now', async () => {
    const c = await company();
    await pay(c, 'growth-premium', 'monthly');
    const r = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body;
    expect(r.scheduled).toBe(true);
    const s = await sub(c);
    expect(s.plan.key).toBe('growth-premium');
    expect(s.pendingChange.planKey).toBe('growth-standard');
    expect(await rows(c, `SELECT 1 FROM billing_invoices WHERE status='open'`)).toHaveLength(0);
  });

  it('a plan with fewer seats than the company has is refused', async () => {
    const c = await company();
    await addUsers(c, 2); // owner + 2 = 3
    const r = await checkout(c, 'growth-basic', 'monthly');
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('OVER_PLAN_LIMIT');
  });

  it('cancelling ends the subscription at the period end, and can be withdrawn', async () => {
    const c = await company();
    await pay(c, 'growth-standard', 'monthly');
    await http.post('/billing/cancel').set(bearer(c.token)).expect(204);
    expect((await sub(c)).cancelAtPeriodEnd).toBe(true);
    await http.post('/billing/resume').set(bearer(c.token)).expect(204);
    expect((await sub(c)).cancelAtPeriodEnd).toBe(false);
  });

  it('a trial cannot be cancelled', async () => {
    const c = await company();
    expect((await http.post('/billing/cancel').set(bearer(c.token))).body.code).toBe(
      'NOT_CANCELLABLE',
    );
  });
});

describe('what a lapsed company can do', () => {
  it('a paid plan past its grace is paused, not downgraded: only billing works, and paying restores it', async () => {
    const c = await company();
    await pay(c, 'growth-standard', 'monthly');
    await http
      .post('/org/roles')
      .set(bearer(c.token))
      .send({ name: 'Before Lapse', permissions: ['org:role:read'] })
      .expect(201);
    // The paid period and the grace period are over. No job has run.
    await setSub(c, `current_period_end = now() - interval '30 days'`);
    const blocked = await http
      .post('/org/roles')
      .set(bearer(c.token))
      .send({ name: 'After Lapse', permissions: ['org:role:read'] });
    expect(blocked.status).toBe(402);
    expect(blocked.body.code).toBe('SUBSCRIPTION_PAUSED');
    // paused, so even looking is closed
    const looked = await http.get('/org/roles').set(bearer(c.token));
    expect(looked.status).toBe(402);
    expect(looked.body.code).toBe('SUBSCRIPTION_PAUSED');
    const s = await sub(c); // billing stays open
    expect(s.status).toBe('expired');
    expect(s.paused).toBe(true);
    expect(s.plan.key).toBe('growth-standard'); // the plan is kept
    await http.get('/billing/plans').set(bearer(c.token)).expect(200);
    await pay(c, 'growth-standard', 'monthly'); // renew themselves
    expect((await sub(c)).paused).toBe(false);
    await http.get('/org/roles').set(bearer(c.token)).expect(200);
  });

  it('a paused company can downgrade itself to the free plan and carry on with its books', async () => {
    const c = await company();
    await pay(c, 'growth-standard', 'monthly');
    await setSub(c, `current_period_end = now() - interval '30 days'`);
    expect((await sub(c)).paused).toBe(true);
    await checkout(c, 'free-bookkeeping', 'monthly').expect(200);
    const s = await sub(c);
    expect(s.plan.key).toBe('free-bookkeeping');
    expect(s.paused).toBe(false);
    expect(s.status).toBe('active');
    await http.get('/org/roles').set(bearer(c.token)).expect(200);
  });

  it('inside the grace period it is past due: read-only, and paying restores everything', async () => {
    const c = await company();
    await pay(c, 'growth-standard', 'monthly');
    await setSub(c, `current_period_end = now() - interval '2 days'`);
    expect((await sub(c)).status).toBe('past_due');
    expect(
      (
        await http
          .post('/org/roles')
          .set(bearer(c.token))
          .send({ name: 'Nope', permissions: ['org:role:read'] })
      ).status,
    ).toBe(402);
    await pay(c, 'growth-standard', 'monthly'); // a lapsed company can still reach billing and pay
    expect((await sub(c)).status).toBe('active');
    await http
      .post('/org/roles')
      .set(bearer(c.token))
      .send({ name: 'Back Again', permissions: ['org:role:read'] })
      .expect(201);
  });

  it('an ended trial drops to Free Bookkeeping at once, the job records it, and its first payment is the full price', async () => {
    const c = await company();
    await setSub(c, `trial_ends_at = now() - interval '1 day'`);
    // before any job runs, the company already works on the free plan
    const before = await sub(c);
    expect(before.status).toBe('active');
    expect(before.trialEnded).toBe(true);
    expect(before.plan.key).toBe('free-bookkeeping');
    expect(before.paused).toBe(false);
    await http
      .post('/org/roles')
      .set(bearer(c.token))
      .send({ name: 'Still Working', permissions: ['org:role:read'] })
      .expect(201);
    await jobs.tick();
    const stored = (
      await rows(
        c,
        `SELECT s.status, s.current_period_end, p.key FROM subscriptions s JOIN plan_versions pv ON pv.id = s.plan_version_id JOIN plans p ON p.id = pv.plan_id`,
      )
    )[0]!;
    expect(stored.status).toBe('active');
    expect(stored.key).toBe('free-bookkeeping');
    expect(stored.current_period_end).toBeNull();
    expect(
      await rows(c, `SELECT 1 FROM audit_log WHERE action='trial_ended_downgraded'`),
    ).toHaveLength(1);
    const out = await pay(c, 'growth-premium', 'monthly');
    expect(out.invoice.total).toBe('2646000');
    expect((await sub(c)).status).toBe('active');
  });

  it('free bookkeeping plan activates immediately without calling the payment provider', async () => {
    const c = await company();
    const res = (await checkout(c, 'free-bookkeeping', 'monthly').expect(200)).body;
    expect(res).toEqual({ applied: true, planName: 'Free Bookkeeping' });
    const s = await sub(c);
    expect(s.status).toBe('active');
    expect(s.plan.key).toBe('free-bookkeeping');
    expect(s.currentPeriodEnd).toBeNull(); // the free plan never runs out
    expect(await rows(c, `SELECT 1 FROM billing_invoices`)).toHaveLength(0);
  });

  it('the job records the change once, audits it, and tells the people who manage billing', async () => {
    const c = await company();
    await pay(c, 'growth-standard', 'monthly');
    await setSub(c, `current_period_end = now() - interval '2 days'`);
    const r1 = await jobs.tick();
    expect(r1.transitions).toBeGreaterThanOrEqual(1);
    expect((await rows(c, `SELECT status FROM subscriptions`))[0]!.status).toBe('past_due');
    await jobs.tick();
    expect(await rows(c, `SELECT 1 FROM audit_log WHERE action='status_changed'`)).toHaveLength(1);
    // The queue is shared with every other test file, so drain it rather than assume one pass is enough.
    for (let i = 0; i < 30; i++) {
      const p = await publisher.tick(200);
      const d = await dispatcher.tick(200);
      if (p.published + p.failed + p.dead + d.sent + d.failed + d.dead === 0) break;
    }
    const mine = (await http.get('/notifications').set(bearer(c.token)).expect(200)).body;
    expect(JSON.stringify(mine)).toContain('overdue');
  });
});

describe('reminders', () => {
  it('sends each reminder once, however often the job runs', async () => {
    const c = await company();
    await setSub(c, `trial_ends_at = now() + interval '2 days'`);
    await jobs.tick();
    await jobs.tick();
    await jobs.tick();
    const sent = await rows(c, `SELECT kind FROM billing_reminders`);
    expect(sent.map((x) => x.kind)).toEqual(['before_3']);
    expect(
      await rows(c, `SELECT 1 FROM outbox_events WHERE event_type='billing.reminder'`),
    ).toHaveLength(1);
  });

  it('a long-dead trial is not reminded about', async () => {
    const c = await company();
    await setSub(c, `trial_ends_at = now() - interval '90 days'`);
    await jobs.tick();
    expect(await rows(c, `SELECT 1 FROM billing_reminders`)).toHaveLength(0);
  });
});

describe('user limits', () => {
  it('a plan with one seat refuses a second person, and an upgrade lifts it', async () => {
    const c = await company('starter-basic');
    const roleId = (await rows(c, `SELECT id FROM roles WHERE key='read_only'`))[0]!.id;
    const r = await http
      .post('/org/invitations')
      .set(bearer(c.token))
      .send({ email: `inv${Date.now()}@example.ng`, roleId });
    expect(r.status).toBe(402);
    expect(r.body.code).toBe('USER_LIMIT_REACHED');
    await pay(c, 'starter-standard', 'monthly');
    await http
      .post('/org/invitations')
      .set(bearer(c.token))
      .send({ email: `inv${Date.now()}b@example.ng`, roleId })
      .expect(201);
  });

  it('pending invitations count against the limit', async () => {
    const c = await company('growth-basic'); // 2 seats
    const roleId = (await rows(c, `SELECT id FROM roles WHERE key='read_only'`))[0]!.id;
    await http
      .post('/org/invitations')
      .set(bearer(c.token))
      .send({ email: `a${Date.now()}@example.ng`, roleId })
      .expect(201);
    expect(
      (
        await http
          .post('/org/invitations')
          .set(bearer(c.token))
          .send({ email: `b${Date.now()}@example.ng`, roleId })
      ).status,
    ).toBe(402);
  });

  it('concurrent invitations cannot both take the last seat', async () => {
    const c = await company('growth-basic'); // 2 seats, 1 used
    const roleId = (await rows(c, `SELECT id FROM roles WHERE key='read_only'`))[0]!.id;
    const rs = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        http
          .post('/org/invitations')
          .set(bearer(c.token))
          .send({ email: `r${Date.now()}${i}@example.ng`, roleId }),
      ),
    );
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
  });
});

describe('seat lock', () => {
  it('holds the last seat for whoever checked first, even when the check and the insert are far apart', async () => {
    const c = await company('growth-basic'); // 2 seats, 1 used
    const entitlements = app.get(EntitlementsService);
    const roleId = (await rows(c, `SELECT id FROM roles WHERE key='read_only'`))[0]!.id;
    const attempt = (i: number) =>
      db.forTenant(c.tenantId, async (tx) => {
        await entitlements.assertCanAddUser(tx);
        await tx.query(`SELECT pg_sleep(0.3)`); // the window in which an unlocked check would be stale
        await tx.query(
          `INSERT INTO invitations (id, tenant_id, email, role_id, token_hash, invited_by, expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + interval '1 day')`,
          [
            randomUUID(),
            c.tenantId,
            `seat${i}@example.ng`,
            roleId,
            `h${i}${randomUUID()}`,
            c.userId,
          ],
        );
      });
    const results = await Promise.allSettled([1, 2, 3, 4].map(attempt));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await rows(c, `SELECT 1 FROM invitations`)).toHaveLength(1);
  });
});

describe('isolation and access', () => {
  it('one company never sees another company’s invoices', async () => {
    const a = await company();
    const b = await company();
    const out = (await checkout(a, 'growth-standard', 'monthly').expect(200)).body;
    expect(
      (await http.get('/billing/invoices').set(bearer(b.token)).expect(200)).body.invoices,
    ).toHaveLength(0);
    await http.get(`/billing/invoices/${out.invoice.id}`).set(bearer(b.token)).expect(404);
    await http.get(`/billing/invoices/${out.invoice.id}`).set(bearer(a.token)).expect(200);
  });

  it('billing needs sign-in, except the plan list and the provider’s webhook', async () => {
    await http.get('/billing/subscription').expect(401);
    await http
      .post('/billing/checkout')
      .send({ planKey: 'growth-standard', period: 'monthly' })
      .expect(401);
    await http.get('/billing/plans').expect(200);
  });

  it('the invoice reference carries the company, and a forged one for another company changes nothing', async () => {
    const a = await company();
    const b = await company();
    const out = (await checkout(a, 'growth-standard', 'monthly').expect(200)).body;
    const forged = out.invoice.reference.replace(a.tenantId, b.tenantId);
    gateway.transactions.set(forged, {
      ...gateway.transactions.get(out.invoice.reference)!,
      providerId: String(Math.floor(Math.random() * 1e9) + 5000),
      status: 'success',
    });
    expect((await deliver(forged).expect(200)).body.status).toBe('ignored');
    expect((await sub(b)).status).toBe('trialing');
    expect((await sub(a)).status).toBe('trialing');
  });
});

describe('the stand-in payment page (development only)', () => {
  it('points checkout at the web app’s stand-in page, and paying there activates the plan through the signed-webhook path', async () => {
    const c = await company();
    const out = (await checkout(c, 'growth-standard', 'monthly').expect(200)).body;
    expect(out.authorizationUrl).toBe(
      `http://localhost:3001/dev/fake-pay?reference=${encodeURIComponent(out.invoice.reference)}`,
    );
    const info = (await http.get(`/dev/fake-gateway/${out.invoice.reference}`).expect(200)).body;
    expect(info).toMatchObject({ amount: '2175600', currency: 'NGN', status: 'pending' });
    expect((await sub(c)).status).toBe('trialing');
    const paid = (await http.post(`/dev/fake-gateway/${out.invoice.reference}/pay`).expect(201))
      .body;
    expect(paid).toEqual({ ok: true, outcome: 'applied' });
    expect((await sub(c)).status).toBe('active');
    expect(await rows(c, `SELECT 1 FROM billing_payments`)).toHaveLength(1);
    // paying the same reference again changes nothing
    await http.post(`/dev/fake-gateway/${out.invoice.reference}/pay`).expect(201);
    expect(await rows(c, `SELECT 1 FROM billing_payments`)).toHaveLength(1);
  });

  it('knows nothing of a reference it never issued', async () => {
    await http.get('/dev/fake-gateway/bsb-nope').expect(404);
    await http.post('/dev/fake-gateway/bsb-nope/pay').expect(404);
  });

  it('does not exist in production, or with a real provider', async () => {
    const { DevGatewayController } = await import('../src/billing/dev.controller.js');
    const gw = app.get(PaymentGateway);
    const svc = app.get(BillingService);
    const live = new DevGatewayController(gw, svc, { NODE_ENV: 'production' } as never);
    expect(() => live.info('x')).toThrow(/Not Found/);
    await expect(live.pay('x')).rejects.toThrow(/Not Found/);
    const paystackLike = new DevGatewayController({ name: 'paystack' } as never, svc, {
      NODE_ENV: 'development',
    } as never);
    expect(() => paystackLike.info('x')).toThrow(/Not Found/);
  });
});
