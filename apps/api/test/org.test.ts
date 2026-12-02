import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultRolePermissions, PERMISSION_CATALOGUE } from '@barakah/contracts';
import { AppModule } from '../src/app.module.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { TokenService } from '../src/auth/token.service.js';
import { runWithContext } from '../src/common/request-context.js';
import { OrgService } from '../src/org/org.service.js';
import { DbService } from '../src/db/db.service.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let tokens: TokenService;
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
});
afterAll(async () => {
  await app.close();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const code = (r: request.Response) => r.body.code as string;

interface Co {
  email: string;
  userId: string;
  tenantId: string;
  token: string;
}
/** A new company with its owner signed in. */
async function company(planKey?: string): Promise<Co> {
  const email = `org${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Org Co',
      ownerName: 'Owner One',
      email,
      phone: '+234 803 000 0000',
      ...(planKey ? { planKey } : {}),
      password: PASSWORD,
    })
    .expect(201);
  await http
    .post('/auth/verify-email')
    .send({ token: mail.last('verify_email', email)!.token })
    .expect(204);
  const l = await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { email, userId: r.body.userId, tenantId: r.body.tenantId, token: l.body.accessToken };
}
/** A member with a default role, added straight to the database. Returns their token and membership id. */
async function member(tenantId: string, roleKey: string) {
  const userId = randomUUID();
  const membershipId = randomUUID();
  await db.run({ tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x','Member',now())`,
      [userId, `${userId}@example.ng`],
    );
    const role = await tx.query(`SELECT id FROM roles WHERE key=$1`, [roleKey]);
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
      [membershipId, tenantId, userId, role.rows[0].id],
    );
  });
  return {
    userId,
    membershipId,
    token: (await tokens.signAccess({ userId, tenantId, sessionId: randomUUID() })).token,
  };
}
const roleId = async (c: Co, key: string) =>
  (
    (await http.get('/org/roles').set(bearer(c.token)).expect(200)).body.roles as Array<{
      id: string;
      key: string;
    }>
  ).find((r) => r.key === key)!.id;
const memberships = async (c: Co) =>
  (await http.get('/org/users').set(bearer(c.token)).expect(200)).body.members as Array<
    Record<string, any>
  >;
const audit = async (c: Co, action: string) =>
  (await http.get(`/org/audit-log?action=${action}`).set(bearer(c.token)).expect(200)).body
    .data as Array<Record<string, any>>;

describe('roles', () => {
  it('lists the eleven default roles and the permission catalogue', async () => {
    const c = await company();
    const roles = (await http.get('/org/roles').set(bearer(c.token)).expect(200)).body.roles;
    expect(roles).toHaveLength(11);
    expect(roles.find((r: any) => r.key === 'owner')).toMatchObject({
      isSystem: true,
      permissionCount: 1,
      memberCount: 1,
    });
    expect(roles.find((r: any) => r.key === 'read_only').permissionCount).toBe(
      defaultRolePermissions('read_only').length,
    );
    expect(
      (await http.get('/org/permissions').set(bearer(c.token)).expect(200)).body.permissions,
    ).toEqual([...PERMISSION_CATALOGUE]);
  });

  it('creates a custom role from permissions, or by copying one', async () => {
    const c = await company();
    const made = await http
      .post('/org/roles')
      .set(bearer(c.token))
      .send({
        name: 'Cashier',
        permissions: [
          'accounting:quick_sale:create',
          'accounting:quick_sale:read',
          'accounting:*:read',
        ],
      })
      .expect(201);
    const got = (await http.get(`/org/roles/${made.body.id}`).set(bearer(c.token)).expect(200))
      .body;
    expect(got).toMatchObject({ name: 'Cashier', isSystem: false });
    expect(got.permissions).toContain('accounting:*:read');
    const copy = await http
      .post('/org/roles')
      .set(bearer(c.token))
      .send({ name: 'Senior sales', copyFromRoleId: await roleId(c, 'sales') })
      .expect(201);
    expect(
      (await http.get(`/org/roles/${copy.body.id}`).set(bearer(c.token)).expect(200)).body
        .permissions,
    ).toEqual(defaultRolePermissions('sales'));
  });

  it('rejects invalid permissions, empty input, and duplicate names (even against default roles)', async () => {
    const c = await company();
    await http
      .post('/org/roles')
      .set(bearer(c.token))
      .send({ name: 'Bad', permissions: ['made:up:thing'] })
      .expect(422);
    await http.post('/org/roles').set(bearer(c.token)).send({ name: 'Empty' }).expect(422);
    await http
      .post('/org/roles')
      .set(bearer(c.token))
      .send({ name: 'Two', permissions: ['accounting:invoice:read'] })
      .expect(201);
    expect(
      code(
        await http
          .post('/org/roles')
          .set(bearer(c.token))
          .send({ name: 'two', permissions: ['accounting:invoice:read'] })
          .expect(409),
      ),
    ).toBe('ROLE_NAME_TAKEN');
    expect(
      code(
        await http
          .post('/org/roles')
          .set(bearer(c.token))
          .send({ name: 'Sales', permissions: ['accounting:invoice:read'] })
          .expect(409),
      ),
    ).toBe('ROLE_NAME_TAKEN');
  });

  it('default roles are locked: they can be copied but not edited or deleted', async () => {
    const c = await company();
    const sales = await roleId(c, 'sales');
    expect(
      code(
        await http
          .patch(`/org/roles/${sales}`)
          .set(bearer(c.token))
          .send({ name: 'Hacked' })
          .expect(409),
      ),
    ).toBe('SYSTEM_ROLE_LOCKED');
    expect(code(await http.delete(`/org/roles/${sales}`).set(bearer(c.token)).expect(409))).toBe(
      'SYSTEM_ROLE_LOCKED',
    );
  });

  it('edits permissions and records exactly what was added and removed', async () => {
    const c = await company();
    const id = (
      await http
        .post('/org/roles')
        .set(bearer(c.token))
        .send({
          name: 'Clerk',
          permissions: ['accounting:invoice:read', 'accounting:invoice:create'],
        })
        .expect(201)
    ).body.id;
    await http
      .patch(`/org/roles/${id}`)
      .set(bearer(c.token))
      .send({
        permissions: ['accounting:invoice:read', 'accounting:bill:read'],
        description: 'Front desk',
      })
      .expect(200);
    const role = (await http.get(`/org/roles/${id}`).set(bearer(c.token)).expect(200)).body;
    expect(role.permissions).toEqual(['accounting:bill:read', 'accounting:invoice:read']);
    const entry = (await audit(c, 'role_updated'))[0]!;
    expect(entry).toMatchObject({ category: 'security', entityId: id });
    expect(entry.changes.permissions).toEqual({
      added: ['accounting:bill:read'],
      removed: ['accounting:invoice:create'],
    });
  });

  it('a role in use cannot be deleted; an unused one can', async () => {
    const c = await company();
    const id = (
      await http
        .post('/org/roles')
        .set(bearer(c.token))
        .send({ name: 'Temp', permissions: ['accounting:invoice:read'] })
        .expect(201)
    ).body.id;
    const m = await member(c.tenantId, 'sales');
    await http
      .patch(`/org/users/${m.membershipId}`)
      .set(bearer(c.token))
      .send({ roleId: id })
      .expect(200);
    expect(code(await http.delete(`/org/roles/${id}`).set(bearer(c.token)).expect(409))).toBe(
      'ROLE_IN_USE',
    );
    await http
      .patch(`/org/users/${m.membershipId}`)
      .set(bearer(c.token))
      .send({ roleId: await roleId(c, 'sales') })
      .expect(200);
    await http.delete(`/org/roles/${id}`).set(bearer(c.token)).expect(204);
    await http.get(`/org/roles/${id}`).set(bearer(c.token)).expect(404);
    expect((await audit(c, 'role_deleted')).length).toBe(1);
  });
});

describe('no privilege escalation', () => {
  it('an Admin cannot create a role holding permissions the Admin lacks, however it is phrased', async () => {
    const c = await company();
    const admin = await member(c.tenantId, 'admin'); // Admin has payroll create/edit/export but not approve
    const post = (body: object) => http.post('/org/roles').set(bearer(admin.token)).send(body);
    expect(
      code(await post({ name: 'Mine1', permissions: ['payroll:run:approve'] }).expect(403)),
    ).toBe('PRIVILEGE_ESCALATION');
    expect(code(await post({ name: 'Mine2', permissions: ['*:*:*'] }).expect(403))).toBe(
      'PRIVILEGE_ESCALATION',
    );
    expect(
      code(await post({ name: 'Mine3', permissions: ['payroll:*:approve'] }).expect(403)),
    ).toBe('PRIVILEGE_ESCALATION');
    expect(
      code(await post({ name: 'Mine4', copyFromRoleId: await roleId(c, 'owner') }).expect(403)),
    ).toBe('PRIVILEGE_ESCALATION');
    await post({
      name: 'Fine',
      permissions: ['payroll:run:read', 'accounting:invoice:create'],
    }).expect(201); // within the Admin's own rights
  });

  it('adding permissions to a role is limited to your own, taking them away is not', async () => {
    const c = await company();
    const admin = await member(c.tenantId, 'admin');
    const id = (
      await http
        .post('/org/roles')
        .set(bearer(c.token))
        .send({ name: 'Wide', permissions: ['payroll:run:approve', 'accounting:invoice:read'] })
        .expect(201)
    ).body.id;
    expect(
      code(
        await http
          .patch(`/org/roles/${id}`)
          .set(bearer(admin.token))
          .send({
            permissions: [
              'payroll:run:approve',
              'payroll:run:approve',
              'billing:subscription:approve',
            ],
          })
          .expect(403),
      ),
    ).toBe('PRIVILEGE_ESCALATION');
    await http
      .patch(`/org/roles/${id}`)
      .set(bearer(admin.token))
      .send({ permissions: ['accounting:invoice:read'] })
      .expect(200); // removing is fine
  });

  it('an Admin cannot hand out the Owner role, or change or deactivate an Owner', async () => {
    const c = await company();
    const admin = await member(c.tenantId, 'admin');
    const sales = await member(c.tenantId, 'sales');
    const owners = (await memberships(c)).filter((m) => m.role.key === 'owner');
    const ownerRole = await roleId(c, 'owner');
    expect(
      code(
        await http
          .patch(`/org/users/${sales.membershipId}`)
          .set(bearer(admin.token))
          .send({ roleId: ownerRole })
          .expect(403),
      ),
    ).toBe('PRIVILEGE_ESCALATION');
    expect(
      code(
        await http
          .patch(`/org/users/${owners[0]!.id}`)
          .set(bearer(admin.token))
          .send({ roleId: await roleId(c, 'sales') })
          .expect(403),
      ),
    ).toBe('PRIVILEGE_ESCALATION');
    expect(
      code(
        await http
          .post(`/org/users/${owners[0]!.id}/deactivate`)
          .set(bearer(admin.token))
          .expect(403),
      ),
    ).toBe('PRIVILEGE_ESCALATION');
    await http
      .patch(`/org/users/${sales.membershipId}`)
      .set(bearer(admin.token))
      .send({ roleId: await roleId(c, 'read_only') })
      .expect(200); // a role within the Admin's own rights
    // The default Accountant holds journal approval and export, which the default Admin does not, so an Admin cannot hand it out either.
    expect(
      code(
        await http
          .patch(`/org/users/${sales.membershipId}`)
          .set(bearer(admin.token))
          .send({ roleId: await roleId(c, 'accountant') })
          .expect(403),
      ),
    ).toBe('PRIVILEGE_ESCALATION');
  });

  it('an Admin cannot promote themselves', async () => {
    const c = await company();
    const admin = await member(c.tenantId, 'admin');
    expect(
      code(
        await http
          .patch(`/org/users/${admin.membershipId}`)
          .set(bearer(admin.token))
          .send({ roleId: await roleId(c, 'owner') })
          .expect(403),
      ),
    ).toBe('PRIVILEGE_ESCALATION');
  });

  it('people without the permission cannot manage users or roles at all', async () => {
    const c = await company();
    const acc = await member(c.tenantId, 'accountant');
    await http.get('/org/users').set(bearer(acc.token)).expect(403);
    await http
      .post('/org/roles')
      .set(bearer(acc.token))
      .send({ name: 'X', permissions: ['accounting:invoice:read'] })
      .expect(403);
    await http
      .post('/org/invitations')
      .set(bearer(acc.token))
      .send({ email: 'a@b.ng', roleId: randomUUID() })
      .expect(403);
  });
});

describe('members', () => {
  it('lists members with their role and changes a role', async () => {
    const c = await company();
    const m = await member(c.tenantId, 'sales');
    const list = await memberships(c);
    expect(list).toHaveLength(2);
    expect(list.find((x) => x.id === m.membershipId)).toMatchObject({
      status: 'active',
      role: { key: 'sales' },
      branchIds: null,
      twoFactorEnabled: false,
    });
    expect(JSON.stringify(list)).not.toMatch(/password|hash/i);
    await http
      .patch(`/org/users/${m.membershipId}`)
      .set(bearer(c.token))
      .send({ roleId: await roleId(c, 'accountant') })
      .expect(200);
    const entry = (await audit(c, 'user_role_changed'))[0]!;
    expect(entry.changes.role).toEqual({ from: 'Sales', to: 'Accountant' });
  });

  it('limits a person to branches, validates them, and clears the limit', async () => {
    const c = await company();
    const m = await member(c.tenantId, 'accountant');
    const main = (await http.get('/org/branches').set(bearer(c.token)).expect(200)).body.branches[0]
      .id;
    await http
      .patch(`/org/users/${m.membershipId}`)
      .set(bearer(c.token))
      .send({ branchIds: [main] })
      .expect(200);
    expect((await memberships(c)).find((x) => x.id === m.membershipId)!.branchIds).toEqual([main]);
    expect(
      code(
        await http
          .patch(`/org/users/${m.membershipId}`)
          .set(bearer(c.token))
          .send({ branchIds: [randomUUID()] })
          .expect(422),
      ),
    ).toBe('BRANCH_NOT_FOUND');
    await http
      .patch(`/org/users/${m.membershipId}`)
      .set(bearer(c.token))
      .send({ branchIds: [] })
      .expect(200);
    expect((await memberships(c)).find((x) => x.id === m.membershipId)!.branchIds).toBeNull();
  });

  it('deactivating locks the person out on their very next request; reactivating restores it', async () => {
    const c = await company();
    const m = await member(c.tenantId, 'admin'); // an Admin can reach /org/branches, so the lock-out is observable
    await http.get('/org/branches').set(bearer(m.token)).expect(200);
    await http.post(`/org/users/${m.membershipId}/deactivate`).set(bearer(c.token)).expect(204);
    expect((await memberships(c)).find((x) => x.id === m.membershipId)!.status).toBe('deactivated');
    expect(code(await http.get('/org/branches').set(bearer(m.token)).expect(403))).toBe(
      'FORBIDDEN',
    );
    await http.post(`/org/users/${m.membershipId}/reactivate`).set(bearer(c.token)).expect(204);
    expect((await memberships(c)).find((x) => x.id === m.membershipId)!.status).toBe('active');
    expect((await audit(c, 'user_deactivated')).length).toBe(1);
  });

  it('nobody can deactivate themselves', async () => {
    const c = await company();
    const me = (await memberships(c))[0]!;
    expect(
      code(await http.post(`/org/users/${me.id}/deactivate`).set(bearer(c.token)).expect(409)),
    ).toBe('CANNOT_DEACTIVATE_SELF');
  });

  it('a company always keeps an active Owner', async () => {
    const c = await company();
    const me = (await memberships(c))[0]!;
    expect(
      code(
        await http
          .patch(`/org/users/${me.id}`)
          .set(bearer(c.token))
          .send({ roleId: await roleId(c, 'admin') })
          .expect(409),
      ),
    ).toBe('LAST_OWNER');
    const second = await member(c.tenantId, 'owner');
    await http
      .patch(`/org/users/${me.id}`)
      .set(bearer(c.token))
      .send({ roleId: await roleId(c, 'admin') })
      .expect(200); // now allowed
    expect(
      code(
        await http
          .patch(`/org/users/${second.membershipId}`)
          .set(bearer(second.token))
          .send({ roleId: await roleId(c, 'admin') })
          .expect(409),
      ),
    ).toBe('LAST_OWNER');
    await http.post(`/org/users/${me.id}/deactivate`).set(bearer(second.token)).expect(204); // the remaining Owner can still deactivate the Admin
  });

  it('two Owners demoting each other at the same moment cannot leave the company with none', async () => {
    const c = await company();
    const a = (await memberships(c))[0]!;
    const b = await member(c.tenantId, 'owner');
    const admin = await roleId(c, 'admin');
    const rs = await Promise.all([
      http.patch(`/org/users/${b.membershipId}`).set(bearer(c.token)).send({ roleId: admin }),
      http.patch(`/org/users/${a.id}`).set(bearer(b.token)).send({ roleId: admin }),
    ]);
    expect(rs.filter((r) => r.status === 200).length).toBeLessThan(2); // never both
    const owners = (await memberships(c)).filter(
      (m) => m.role.key === 'owner' && m.status === 'active',
    );
    expect(owners.length).toBeGreaterThanOrEqual(1);
  });

  it('even when both requests are already past the permission check, the Owner rows are locked so one must fail', async () => {
    const c = await company();
    const a = (await memberships(c))[0]!;
    const b = await member(c.tenantId, 'owner');
    const admin = await roleId(c, 'admin');
    const all = new Set(PERMISSION_CATALOGUE);
    const as = (userId: string, membershipId: string) => ({
      requestId: randomUUID(),
      actor: 'tenant_user' as const,
      userId,
      tenantId: c.tenantId,
      membershipId,
      branchScope: 'all' as const,
      permissions: all,
      roleKey: 'owner',
    });
    const org = app.get(OrgService);
    const results = await Promise.allSettled([
      runWithContext(as(c.userId, a.id), () => org.updateMember(b.membershipId, { roleId: admin })),
      runWithContext(as(b.userId, b.membershipId), () => org.updateMember(a.id, { roleId: admin })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason.code).toBe('LAST_OWNER');
    expect(
      (await memberships(c)).filter((m) => m.role.key === 'owner' && m.status === 'active'),
    ).toHaveLength(1);
  });
});

describe('invitations', () => {
  const invite = (c: Co, email: string, role: string, extra: object = {}) =>
    roleId(c, role).then((id) =>
      http
        .post('/org/invitations')
        .set(bearer(c.token))
        .send({ email, roleId: id, ...extra }),
    );

  it('invites a new person, who accepts, signs in, and holds exactly the invited role', async () => {
    const c = await company();
    const email = `new${Date.now()}${++n}@example.ng`;
    await invite(c, email, 'accountant').then((r) => expect(r.status).toBe(201));
    const msg = mail.last('invitation', email)!;
    expect(msg.token.startsWith(`${c.tenantId}.`)).toBe(true);
    expect(msg.text).toContain('/accept-invitation?token=');
    expect(
      (await http.get('/org/invitations').set(bearer(c.token)).expect(200)).body.invitations,
    ).toHaveLength(1);

    await http
      .post('/org/invitations/accept')
      .send({ token: msg.token, name: 'Bashir Musa', password: 'password123' })
      .expect(422); // weak
    await http
      .post('/org/invitations/accept')
      .send({ token: msg.token, password: PASSWORD })
      .expect(422); // name missing
    const ok = await http
      .post('/org/invitations/accept')
      .send({ token: msg.token, name: 'Bashir Musa', password: PASSWORD })
      .expect(201);
    expect(ok.body).toMatchObject({ tenantId: c.tenantId, email });

    const login = await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200); // already verified by the invitation
    expect(login.body.tenant).toMatchObject({ id: c.tenantId, role: 'accountant' });
    await http.get('/org/users').set(bearer(login.body.accessToken)).expect(403); // an accountant manages no users
    expect(
      (await http.get('/org/invitations').set(bearer(c.token)).expect(200)).body.invitations,
    ).toHaveLength(0);
    expect((await audit(c, 'invitation_accepted'))[0]).toMatchObject({ category: 'security' });
  });

  it('a link works once, expires, can be cancelled, and a new invitation replaces the old', async () => {
    const c = await company();
    const e1 = `a${Date.now()}${++n}@example.ng`;
    await invite(c, e1, 'sales').then((r) => expect(r.status).toBe(201));
    const t1 = mail.last('invitation', e1)!.token;
    await http
      .post('/org/invitations/accept')
      .send({ token: t1, name: 'Abu Ali', password: PASSWORD })
      .expect(201);
    expect(
      code(
        await http
          .post('/org/invitations/accept')
          .send({ token: t1, name: 'Abu Ali', password: PASSWORD })
          .expect(400),
      ),
    ).toBe('TOKEN_INVALID');

    const e2 = `b${Date.now()}${++n}@example.ng`;
    const inv2 = (await invite(c, e2, 'sales')).body.id;
    const t2 = mail.last('invitation', e2)!.token;
    await http.delete(`/org/invitations/${inv2}`).set(bearer(c.token)).expect(204);
    await http
      .post('/org/invitations/accept')
      .send({ token: t2, name: 'Bala Ibrahim', password: PASSWORD })
      .expect(400);

    const e3 = `c${Date.now()}${++n}@example.ng`;
    await invite(c, e3, 'sales');
    const old = mail.last('invitation', e3)!.token;
    await invite(c, e3, 'accountant');
    const fresh = mail.last('invitation', e3)!.token;
    await http
      .post('/org/invitations/accept')
      .send({ token: old, name: 'Chidi Okafor', password: PASSWORD })
      .expect(400);
    await http
      .post('/org/invitations/accept')
      .send({ token: fresh, name: 'Chidi Okafor', password: PASSWORD })
      .expect(201);

    const e4 = `d${Date.now()}${++n}@example.ng`;
    await invite(c, e4, 'sales');
    const t4 = mail.last('invitation', e4)!.token;
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(
        `UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE lower(email)=$1`,
        [e4],
      ),
    );
    await http
      .post('/org/invitations/accept')
      .send({ token: t4, name: 'Dauda Musa', password: PASSWORD })
      .expect(400);
  });

  it('five people accepting the same link at once: exactly one wins', async () => {
    const c = await company();
    const email = `race${Date.now()}${++n}@example.ng`;
    await invite(c, email, 'sales');
    const token = mail.last('invitation', email)!.token;
    const rs = await Promise.all(
      Array.from({ length: 5 }, () =>
        http.post('/org/invitations/accept').send({ token, name: 'Racer', password: PASSWORD }),
      ),
    );
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await memberships(c)).filter((m) => m.email === email)).toHaveLength(1);
  });

  it('an existing person joins a second company with their current password', async () => {
    const a = await company();
    const b = await company();
    await invite(b, a.email, 'read_only').then((r) => expect(r.status).toBe(201));
    const token = mail.last('invitation', a.email)!.token;
    expect(
      code(
        await http
          .post('/org/invitations/accept')
          .send({ token, password: 'Wrong-password-1' })
          .expect(401),
      ),
    ).toBe('INVALID_CREDENTIALS');
    await http.post('/org/invitations/accept').send({ token, password: PASSWORD }).expect(201);
    const me = (
      await http.post('/auth/login').send({ email: a.email, password: PASSWORD }).expect(200)
    ).body;
    expect(me.tenants.map((t: { id: string }) => t.id).sort()).toEqual(
      [a.tenantId, b.tenantId].sort(),
    );
  });

  it('refuses people who are already members, deactivated members, and roles above your own', async () => {
    const c = await company();
    const m = await member(c.tenantId, 'sales');
    const email = (
      await db.forTenant(c.tenantId, (tx) =>
        tx.query(`SELECT email FROM users WHERE id=$1`, [m.userId]),
      )
    ).rows[0].email;
    expect(code(await invite(c, email, 'sales'))).toBe('ALREADY_MEMBER');
    await http.post(`/org/users/${m.membershipId}/deactivate`).set(bearer(c.token)).expect(204);
    expect(code(await invite(c, email, 'sales'))).toBe('MEMBER_DEACTIVATED');
    const admin = await member(c.tenantId, 'admin');
    const asAdmin = await http
      .post('/org/invitations')
      .set(bearer(admin.token))
      .send({ email: `x${Date.now()}@example.ng`, roleId: await roleId(c, 'owner') })
      .expect(403);
    expect(code(asAdmin)).toBe('PRIVILEGE_ESCALATION');
  });

  it('a link cannot be redirected to another company, forged, or guessed', async () => {
    const a = await company();
    const b = await company();
    const email = `x${Date.now()}${++n}@example.ng`;
    await invite(a, email, 'sales');
    const token = mail.last('invitation', email)!.token;
    const secret = token.split('.')[1]!;
    await http
      .post('/org/invitations/accept')
      .send({ token: `${b.tenantId}.${secret}`, name: 'Xavier Obi', password: PASSWORD })
      .expect(400);
    await http
      .post('/org/invitations/accept')
      .send({ token: `${randomUUID()}.${secret}`, name: 'Xavier Obi', password: PASSWORD })
      .expect(400);
    await http
      .post('/org/invitations/accept')
      .send({ token: `not-a-uuid.${secret}${secret}`, name: 'Xavier Obi', password: PASSWORD })
      .expect(400);
    await http
      .post('/org/invitations/accept')
      .send({ token: `${a.tenantId}.${'z'.repeat(43)}`, name: 'Xavier Obi', password: PASSWORD })
      .expect(400);
  });
});

describe('branches', () => {
  it('has a default branch, adds more, and protects the default', async () => {
    const c = await company('enterprise-basic');
    const list = (await http.get('/org/branches').set(bearer(c.token)).expect(200)).body.branches;
    expect(list).toEqual([
      expect.objectContaining({ code: 'MAIN', isDefault: true, isActive: true }),
    ]);
    const made = await http
      .post('/org/branches')
      .set(bearer(c.token))
      .send({ code: 'kaduna', name: 'Kaduna' })
      .expect(201);
    expect(
      code(
        await http
          .post('/org/branches')
          .set(bearer(c.token))
          .send({ code: 'KADUNA', name: 'Again' })
          .expect(409),
      ),
    ).toBe('BRANCH_CODE_TAKEN');
    await http
      .patch(`/org/branches/${made.body.id}`)
      .set(bearer(c.token))
      .send({ isActive: false, name: 'Kaduna North' })
      .expect(204);
    expect(
      code(
        await http
          .patch(`/org/branches/${list[0].id}`)
          .set(bearer(c.token))
          .send({ isActive: false })
          .expect(409),
      ),
    ).toBe('DEFAULT_BRANCH');
    await http
      .post('/org/branches')
      .set(bearer(c.token))
      .send({ code: '!', name: 'x' })
      .expect(422);
  });
});

describe('company profile and settings', () => {
  it('reads and updates the profile, recording only what changed', async () => {
    const c = await company();
    expect((await http.get('/org/profile').set(bearer(c.token)).expect(200)).body).toMatchObject({
      name: 'Org Co',
      baseCurrency: 'NGN',
      country: 'NG',
      status: 'active',
    });
    await http
      .patch('/org/profile')
      .set(bearer(c.token))
      .send({ address: '12 Zaria Road, Kano', state: 'Kano' })
      .expect(204);
    await http.patch('/org/profile').set(bearer(c.token)).send({ phone: 'abc' }).expect(422);
    expect((await http.get('/org/profile').set(bearer(c.token)).expect(200)).body).toMatchObject({
      address: '12 Zaria Road, Kano',
      state: 'Kano',
      name: 'Org Co',
    });
    const entry = (await audit(c, 'company_updated'))[0]!;
    expect(Object.keys(entry.changes).sort()).toEqual(['address', 'state']);
  });

  it('changing the negative stock policy is recorded as a financial event', async () => {
    const c = await company();
    expect(
      (await http.get('/org/settings').set(bearer(c.token)).expect(200)).body.negativeStockPolicy,
    ).toBe('block');
    await http
      .patch('/org/settings')
      .set(bearer(c.token))
      .send({ negativeStockPolicy: 'allow' })
      .expect(204);
    await http
      .patch('/org/settings')
      .set(bearer(c.token))
      .send({ negativeStockPolicy: 'allow' })
      .expect(204); // no change, no second entry
    await http
      .patch('/org/settings')
      .set(bearer(c.token))
      .send({ negativeStockPolicy: 'nonsense' })
      .expect(422);
    const entries = await audit(c, 'setting_changed');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ category: 'financial' });
    expect(entries[0]!.changes.negativeStockPolicy).toEqual({ from: 'block', to: 'allow' });
  });

  it('only roles with settings access can read or change them', async () => {
    const c = await company();
    for (const key of ['accountant', 'sales', 'read_only']) {
      const m = await member(c.tenantId, key);
      await http.get('/org/settings').set(bearer(m.token)).expect(403);
      await http.patch('/org/profile').set(bearer(m.token)).send({ state: 'X' }).expect(403);
    }
    await http
      .get('/org/settings')
      .set(bearer((await member(c.tenantId, 'admin')).token))
      .expect(200);
  });
});

describe('companies are isolated from each other', () => {
  it("one company cannot see or change another company's roles, members, branches or invitations", async () => {
    const a = await company();
    const b = await company();
    const aRole = (
      await http
        .post('/org/roles')
        .set(bearer(a.token))
        .send({ name: 'Private', permissions: ['accounting:invoice:read'] })
        .expect(201)
    ).body.id;
    const aMember = (await memberships(a))[0]!;
    const aBranch = (await http.get('/org/branches').set(bearer(a.token)).expect(200)).body
      .branches[0].id;
    const inv = (
      await http
        .post('/org/invitations')
        .set(bearer(a.token))
        .send({ email: `iso${Date.now()}@example.ng`, roleId: await roleId(a, 'sales') })
        .expect(201)
    ).body.id;

    await http.get(`/org/roles/${aRole}`).set(bearer(b.token)).expect(404);
    await http
      .patch(`/org/roles/${aRole}`)
      .set(bearer(b.token))
      .send({ name: 'Stolen' })
      .expect(404);
    await http.delete(`/org/roles/${aRole}`).set(bearer(b.token)).expect(404);
    await http
      .patch(`/org/users/${aMember.id}`)
      .set(bearer(b.token))
      .send({ roleId: await roleId(b, 'sales') })
      .expect(404);
    await http.post(`/org/users/${aMember.id}/deactivate`).set(bearer(b.token)).expect(404);
    await http
      .patch(`/org/branches/${aBranch}`)
      .set(bearer(b.token))
      .send({ name: 'Stolen' })
      .expect(404);
    await http.delete(`/org/invitations/${inv}`).set(bearer(b.token)).expect(404);
    expect((await memberships(b)).map((m) => m.userId)).not.toContain(aMember.userId);
    expect(
      (await http.get('/org/invitations').set(bearer(b.token)).expect(200)).body.invitations,
    ).toHaveLength(0);
    // and a role from another company cannot be used in this one
    expect(
      (
        await http
          .patch(`/org/users/${(await memberships(b))[0]!.id}`)
          .set(bearer(b.token))
          .send({ roleId: aRole })
          .expect(404)
      ).body.code,
    ).toBe('ROLE_NOT_FOUND');
  });
});
