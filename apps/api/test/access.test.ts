import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Controller, Get, type INestApplication, Module, Post } from '@nestjs/common';
import { ModulesContainer, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccessService } from '../src/access/access.service.js';
import { CatalogueSyncService } from '../src/access/catalogue-sync.service.js';
import { EntitlementsService } from '../src/access/entitlements.service.js';
import {
  AUTHENTICATED_ONLY,
  PERMISSIONS_KEY,
  RequireModule,
  RequirePermission,
  TENANT_MEMBER,
} from '../src/access/require.decorators.js';
import { AppModule } from '../src/app.module.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { TokenService } from '../src/auth/token.service.js';
import { currentContext } from '../src/common/request-context.js';
import { IS_PUBLIC } from '../src/common/public.decorator.js';
import { DbService } from '../src/db/db.service.js';
import { isPermission, PERMISSION_CATALOGUE } from '@barakah/contracts';
import { testEnv } from './helpers.js';

const PATH_METADATA = 'path'; // Nest stores a route's path under this metadata key

// Test-only routes that exercise every rule of the guard.
@Controller('probe')
class SecureProbe {
  @Get('invoices') @RequirePermission('accounting:invoice:read') list() {
    return { ok: true };
  }
  @Post('invoices') @RequirePermission('accounting:invoice:create') create() {
    return { ok: true };
  }
  @Get('bills') @RequirePermission('accounting:bill:read') bills() {
    return { ok: true };
  }
  @Get('both') @RequirePermission('accounting:invoice:read', 'payroll:run:read') both() {
    return { ok: true };
  }
  @Get('hr') @RequireModule('hr') @RequirePermission('hr:employee:read') hr() {
    return { ok: true };
  }
  @Get('scope') @RequirePermission('dashboard:overview:read') scope() {
    const c = currentContext();
    return { roleKey: c?.roleKey, branchScope: c?.branchScope };
  }
  @Get('undeclared') undeclared() {
    return { ok: true };
  }
}
@Module({ controllers: [SecureProbe] })
class ProbeModule {}

const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let tokens: TokenService;
let n = 0;
const entitlements = { modules: 'all' as 'all' | Set<string> };
const snap = () => ({
  planKey: 'test',
  modules: entitlements.modules === 'all' ? { has: () => true } : entitlements.modules,
  features: {},
  userLimit: null,
  state: 'active',
  readOnly: false,
});

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule, ProbeModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .overrideProvider(EntitlementsService)
    .useValue({
      modulesFor: async () => entitlements.modules,
      snapshot: async () => snap(),
      snapshotInTx: async () => snap(),
    })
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

/** A new company whose owner is signed in. */
async function owner() {
  const email = `access${Date.now()}${++n}@example.ng`;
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
    email,
    userId: r.body.userId as string,
    tenantId: r.body.tenantId as string,
    token: l.body.accessToken as string,
  };
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

/** Puts a second person into the company with the given default role, and returns their access token. */
async function member(o: { tenantId: string }, roleKey: string, branchIds: string[] | null = null) {
  const userId = randomUUID();
  await db.run({ tenantId: o.tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, email_verified_at) VALUES ($1,$2,'x',now())`,
      [userId, `${userId}@example.ng`],
    );
    const role = await tx.query(`SELECT id FROM roles WHERE key=$1`, [roleKey]);
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id, branch_ids) VALUES ($1,$2,$3,$4,$5)`,
      [randomUUID(), o.tenantId, userId, role.rows[0].id, branchIds],
    );
  });
  const token = (await tokens.signAccess({ userId, tenantId: o.tenantId, sessionId: randomUUID() }))
    .token;
  return { userId, token };
}
const code = (r: request.Response) => r.body.code as string;

describe('permissions are enforced', () => {
  it('the owner can do everything declared; a read-only member can read but not create', async () => {
    const o = await owner();
    await http.get('/probe/invoices').set(bearer(o.token)).expect(200);
    await http.post('/probe/invoices').set(bearer(o.token)).expect(201);
    const ro = await member(o, 'read_only');
    await http.get('/probe/invoices').set(bearer(ro.token)).expect(200);
    expect(code(await http.post('/probe/invoices').set(bearer(ro.token)).expect(403))).toBe(
      'FORBIDDEN',
    );
  });

  it('each role sees only its own areas', async () => {
    const o = await owner();
    const sales = await member(o, 'sales');
    await http.post('/probe/invoices').set(bearer(sales.token)).expect(201);
    await http.get('/probe/bills').set(bearer(sales.token)).expect(403);
    const payroll = await member(o, 'payroll_officer');
    await http.get('/probe/invoices').set(bearer(payroll.token)).expect(403);
  });

  it('a route needing several permissions requires all of them', async () => {
    const o = await owner();
    const accountant = await member(o, 'accountant'); // has both invoice:read and payroll:run:read
    const sales = await member(o, 'sales'); // invoice only
    await http.get('/probe/both').set(bearer(accountant.token)).expect(200);
    await http.get('/probe/both').set(bearer(sales.token)).expect(403);
  });

  it('changing a role takes effect on the very next request, with no new login', async () => {
    const o = await owner();
    const sales = await member(o, 'sales');
    await http.get('/probe/bills').set(bearer(sales.token)).expect(403);
    await db.forTenant(o.tenantId, (tx) =>
      tx.query(
        `INSERT INTO role_permissions (tenant_id, role_id, permission) SELECT $1, id, 'accounting:bill:read' FROM roles WHERE key='sales'`,
        [o.tenantId],
      ),
    );
    await http.get('/probe/bills').set(bearer(sales.token)).expect(200);
    await db.forTenant(o.tenantId, (tx) =>
      tx.query(
        `DELETE FROM role_permissions WHERE permission='accounting:bill:read' AND role_id=(SELECT id FROM roles WHERE key='sales')`,
      ),
    );
    await http.get('/probe/bills').set(bearer(sales.token)).expect(403);
  });

  it('wildcard grants work', async () => {
    const o = await owner();
    const sales = await member(o, 'sales');
    await db.forTenant(o.tenantId, (tx) =>
      tx.query(
        `INSERT INTO role_permissions (tenant_id, role_id, permission) SELECT $1, id, 'accounting:*:read' FROM roles WHERE key='sales'`,
        [o.tenantId],
      ),
    );
    await http.get('/probe/bills').set(bearer(sales.token)).expect(200);
    await http.post('/probe/invoices').set(bearer(sales.token)).expect(201); // from the default sales grant
  });

  it('a deactivated member is locked out at once, even with a valid token', async () => {
    const o = await owner();
    const m = await member(o, 'accountant');
    await http.get('/probe/invoices').set(bearer(m.token)).expect(200);
    await db.forTenant(o.tenantId, (tx) =>
      tx.query(`UPDATE tenant_users SET status='deactivated' WHERE user_id=$1`, [m.userId]),
    );
    expect(code(await http.get('/probe/invoices').set(bearer(m.token)).expect(403))).toBe(
      'FORBIDDEN',
    );
  });

  it('a suspended company is locked, for everyone including the owner', async () => {
    const o = await owner();
    await db.forTenant(o.tenantId, (tx) =>
      tx.query(`UPDATE tenants SET status='suspended' WHERE id=$1`, [o.tenantId]),
    );
    expect(code(await http.get('/probe/invoices').set(bearer(o.token)).expect(403))).toBe(
      'TENANT_SUSPENDED',
    );
  });

  it('a token for a company the person does not belong to gets nothing', async () => {
    const a = await owner();
    const b = await owner();
    const forged = (
      await tokens.signAccess({ userId: a.userId, tenantId: b.tenantId, sessionId: randomUUID() })
    ).token;
    expect(code(await http.get('/probe/invoices').set(bearer(forged)).expect(403))).toBe(
      'FORBIDDEN',
    );
  });

  it('a token with no company selected is told to choose one', async () => {
    const o = await owner();
    const t = (await tokens.signAccess({ userId: o.userId, sessionId: randomUUID() })).token;
    expect(code(await http.get('/probe/invoices').set(bearer(t)).expect(403))).toBe(
      'NO_COMPANY_SELECTED',
    );
  });
});

describe('plan modules', () => {
  it('a module outside the plan is refused with 402, even for the owner', async () => {
    const o = await owner();
    entitlements.modules = new Set(['accounting']);
    try {
      expect(code(await http.get('/probe/hr').set(bearer(o.token)).expect(402))).toBe(
        'MODULE_NOT_IN_PLAN',
      );
      await http.get('/probe/invoices').set(bearer(o.token)).expect(200);
    } finally {
      entitlements.modules = 'all';
    }
    await http.get('/probe/hr').set(bearer(o.token)).expect(200);
  });
});

describe('branch scope', () => {
  it('is all branches by default, or the assigned branches when limited', async () => {
    const o = await owner();
    const branch = (
      await db.forTenant(o.tenantId, (tx) => tx.query(`SELECT id FROM branches WHERE is_default`))
    ).rows[0].id as string;
    const free = await member(o, 'accountant');
    const limited = await member(o, 'accountant', [branch]);
    expect((await http.get('/probe/scope').set(bearer(free.token)).expect(200)).body).toEqual({
      roleKey: 'accountant',
      branchScope: 'all',
    });
    expect(
      (await http.get('/probe/scope').set(bearer(limited.token)).expect(200)).body.branchScope,
    ).toEqual([branch]);
  });
});

describe('what a new company starts with', () => {
  it('gets every default role with the PRD grants, and a default branch', async () => {
    const o = await owner();
    const rows = await db.forTenant(o.tenantId, (tx) =>
      tx.query(
        `SELECT r.key, count(rp.permission)::int AS n FROM roles r LEFT JOIN role_permissions rp ON rp.role_id=r.id GROUP BY r.key`,
      ),
    );
    const by = Object.fromEntries(rows.rows.map((r) => [r.key, r.n]));
    expect(Object.keys(by)).toHaveLength(11);
    expect(by.owner).toBe(1); // one wildcard
    expect(by.read_only).toBeGreaterThan(20);
    expect(by.accountant).toBeGreaterThan(by.read_only);
    const b = await db.forTenant(o.tenantId, (tx) =>
      tx.query(`SELECT code, is_default FROM branches`),
    );
    expect(b.rows).toEqual([{ code: 'MAIN', is_default: true }]);
  });

  it('the owner resolves to the entire catalogue', async () => {
    const o = await owner();
    const a = await app.get(AccessService).resolve(o.userId, o.tenantId);
    expect(a!.permissions.size).toBe(PERMISSION_CATALOGUE.length);
    expect(a!.roleKey).toBe('owner');
  });

  it('the permissions table matches the catalogue in code', async () => {
    await app.get(CatalogueSyncService).sync();
    const r = await db.withoutTenant((tx) => tx.query(`SELECT key FROM permissions`));
    expect(r.rows.map((x) => x.key).sort()).toEqual([...PERMISSION_CATALOGUE]);
  });
});

describe('every route declares its access (deny by default, checked in the build)', () => {
  type Route = { controller: string; method: string; verdict: string };
  function routes(): Route[] {
    const reflector = app.get(Reflector);
    const out: Route[] = [];
    for (const mod of app.get(ModulesContainer).values()) {
      for (const wrapper of mod.controllers.values()) {
        const proto = wrapper.metatype?.prototype;
        if (!proto || !Reflect.getMetadata(PATH_METADATA, wrapper.metatype!)) continue;
        for (const name of Object.getOwnPropertyNames(proto)) {
          const handler = proto[name];
          if (
            name === 'constructor' ||
            typeof handler !== 'function' ||
            Reflect.getMetadata(PATH_METADATA, handler) === undefined
          )
            continue;
          const targets = [handler, wrapper.metatype!];
          const perms = reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, targets) ?? [];
          const verdict = reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)
            ? 'public'
            : reflector.getAllAndOverride<boolean>(AUTHENTICATED_ONLY, targets)
              ? 'authenticated'
              : reflector.getAllAndOverride<boolean>(TENANT_MEMBER, targets)
                ? 'member'
                : perms.length
                  ? perms.every(isPermission)
                    ? 'permission'
                    : 'unknown-permission'
                  : 'UNDECLARED';
          out.push({ controller: wrapper.metatype!.name, method: name, verdict });
        }
      }
    }
    return out;
  }
  it('no application route is undeclared, and every permission named exists', () => {
    const bad = routes().filter(
      (r) =>
        r.controller !== 'SecureProbe' && ['UNDECLARED', 'unknown-permission'].includes(r.verdict),
    );
    expect(bad).toEqual([]);
    expect(routes().filter((r) => r.controller !== 'SecureProbe').length).toBeGreaterThan(15);
  });
  it('the check itself works: it flags a route that declares nothing', () => {
    expect(
      routes()
        .filter((r) => r.controller === 'SecureProbe' && r.verdict === 'UNDECLARED')
        .map((r) => r.method),
    ).toEqual(['undeclared']);
  });
  it('an undeclared route is refused at run time rather than left open', async () => {
    const o = await owner();
    expect(code(await http.get('/probe/undeclared').set(bearer(o.token)).expect(500))).toBe(
      'ROUTE_NOT_DECLARED',
    );
  });
});
