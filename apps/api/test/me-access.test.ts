import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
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
async function owner() {
  const email = `ma${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Access Co',
      ownerName: 'Owner One',
      email,
      phone: '+234 803 000 0000',
      password: 'Harmattan-wind-2026',
    })
    .expect(201);
  await http
    .post('/auth/verify-email')
    .send({ token: mail.last('verify_email', email)!.token })
    .expect(204);
  const l = await http
    .post('/auth/login')
    .send({ email, password: 'Harmattan-wind-2026' })
    .expect(200);
  return {
    tenantId: r.body.tenantId as string,
    userId: r.body.userId as string,
    token: l.body.accessToken as string,
  };
}

describe('GET /me/access', () => {
  it('tells the app who the person is here: role, permissions, plan modules and subscription state', async () => {
    const o = await owner();
    const a = (await http.get('/me/access').set(bearer(o.token)).expect(200)).body;
    expect(a.company).toEqual({ id: o.tenantId, name: 'Access Co' });
    expect(a.role).toEqual({ key: 'owner', name: 'Owner' });
    expect(a.permissions).toContain('accounting:invoice:create');
    expect(a.permissions).toEqual([...a.permissions].sort());
    expect(a.plan.modules).toEqual(expect.arrayContaining(['accounting', 'dashboard', 'billing']));
    expect(a.plan.key).toBe('growth-standard');
    expect(a.subscription).toMatchObject({ status: 'trialing', readOnly: false });
    expect(a.subscription.daysLeft).toBeGreaterThan(12);
    expect(a.branchScope).toBe('all');
  });

  it('shows a person with a smaller role only what that role holds', async () => {
    const o = await owner();
    const userId = randomUUID();
    await db.run({ tenantId: o.tenantId, userId }, async (tx) => {
      await tx.query(
        `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x','Viewer',now())`,
        [userId, `viewer.${userId.slice(0, 8)}@example.ng`],
      );
      const role = await tx.query(`SELECT id FROM roles WHERE key='read_only'`);
      await tx.query(
        `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
        [randomUUID(), o.tenantId, userId, role.rows[0].id],
      );
    });
    const t = (await tokens.signAccess({ userId, tenantId: o.tenantId, sessionId: randomUUID() }))
      .token;
    const a = (await http.get('/me/access').set(bearer(t)).expect(200)).body;
    expect(a.role.key).toBe('read_only');
    expect(a.permissions).toContain('accounting:invoice:read');
    expect(a.permissions).not.toContain('accounting:invoice:create');
    // may look and export, never change; the one thing they do is their own HR self-service
    expect(
      a.permissions
        .filter((p: string) => !p.startsWith('hr:self:'))
        .every((p: string) => /:(read|export)$/.test(p)),
    ).toBe(true);
  });

  it('an ended trial shows as the free plan, still working', async () => {
    const o = await owner();
    await db.forTenant(o.tenantId, (tx) =>
      tx.query(`UPDATE subscriptions SET trial_ends_at = now() - interval '1 day'`),
    );
    const a = (await http.get('/me/access').set(bearer(o.token)).expect(200)).body;
    expect(a.plan.key).toBe('free-bookkeeping');
    expect(a.subscription).toMatchObject({ status: 'active', readOnly: false, paused: false });
  });

  it('says when a lapsed paid plan has access paused', async () => {
    const o = await owner();
    await db.forTenant(o.tenantId, (tx) =>
      tx.query(
        `UPDATE subscriptions SET status='active', trial_ends_at=NULL, current_period_start = now() - interval '60 days', current_period_end = now() - interval '30 days'`,
      ),
    );
    const a = (await http.get('/me/access').set(bearer(o.token)).expect(200)).body;
    expect(a.subscription).toMatchObject({ status: 'expired', readOnly: true, paused: true });
  });

  it('needs a signed-in person with a company chosen', async () => {
    const o = await owner();
    await http.get('/me/access').expect(401);
    const noCompany = (await tokens.signAccess({ userId: o.userId, sessionId: randomUUID() }))
      .token;
    const r = await http.get('/me/access').set(bearer(noCompany));
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('NO_COMPANY_SELECTED');
  });
});
