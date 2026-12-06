import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import fc from 'fast-check';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AuditService } from '../src/audit/audit.service.js';
import { csvCell, csvRow } from '../src/audit/csv.js';
import { diffChanges, maskAccount, redact, REDACTED } from '../src/audit/redact.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { base32Decode, totp } from '../src/auth/totp.js';
import { TokenService } from '../src/auth/token.service.js';
import { DbService } from '../src/db/db.service.js';
import { migratorPool, testEnv } from './helpers.js';

const JWT =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1rwW3-PL04GuGl8s';

describe('redaction', () => {
  it('removes secrets by key name, at any depth', () => {
    const r = redact({
      password: 'Harmattan-wind-2026',
      nested: { refreshToken: 'abc', api_key: 'k', ok: 'fine' },
      list: [{ secret: 's' }],
    }) as Record<string, any>;
    expect(r.password).toBe(REDACTED);
    expect(r.nested).toEqual({ refreshToken: REDACTED, api_key: REDACTED, ok: 'fine' });
    expect(r.list[0].secret).toBe(REDACTED);
  });
  it('removes secrets by the shape of the value, even under an innocent key', () => {
    expect(redact({ note: JWT })).toEqual({ note: REDACTED });
    expect(redact({ header: 'Bearer abcdef1234567890' })).toEqual({ header: REDACTED });
    expect(redact({ x: '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$aGFzaGhhc2hoYXNo' })).toEqual({
      x: REDACTED,
    });
    expect(redact({ x: 'k3Jf9Zx0Qv7Lw2Ns8Tb5Hc1Dr4Gy6Mp0Ua3Ee9Wq' })).toEqual({ x: REDACTED });
    expect(redact({ summary: 'Invoice INV-00128 approved by Amina' })).toEqual({
      summary: 'Invoice INV-00128 approved by Amina',
    });
  });
  it('hides BVN and card details, and masks bank account numbers to the last four digits', () => {
    expect(
      redact({ bvn: '12345678901', cardNumber: '4111111111111111', NIN: '98765432101' }),
    ).toEqual({ bvn: REDACTED, cardNumber: REDACTED, NIN: REDACTED });
    expect(redact({ accountNumber: '0123456789', bank_account_no: '0987654321' })).toEqual({
      accountNumber: '••••6789',
      bank_account_no: '••••4321',
    });
    expect(maskAccount('12')).toBe(REDACTED);
  });
  it('keeps ordinary values and normalises dates and bigints', () => {
    expect(
      redact({ n: 5, b: true, d: new Date('2026-11-07T10:00:00Z'), big: 10n ** 12n, none: null }),
    ).toEqual({ n: 5, b: true, d: '2026-11-07T10:00:00.000Z', big: '1000000000000', none: null });
  });
  it('bounds size: long text is cut, deep nesting and long arrays are capped', () => {
    expect((redact({ t: 'x '.repeat(400) }) as any).t.length).toBeLessThanOrEqual(501);
    let deep: any = { v: 1 };
    for (let i = 0; i < 12; i++) deep = { a: deep };
    expect(JSON.stringify(redact(deep))).toContain('too deep');
    expect((redact({ l: Array.from({ length: 200 }, (_, i) => i) }) as any).l).toHaveLength(50);
  });
  it('property: a secret placed anywhere in any object never appears in the output', () => {
    const secrets = [
      JWT,
      'Bearer zzzzzzzzzzzzzzzz',
      '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$aGFzaGhhc2hoYXNo',
    ];
    fc.assert(
      fc.property(
        fc.object({ maxDepth: 3 }),
        fc.constantFrom(...secrets),
        fc.string({ minLength: 1, maxLength: 8 }).filter((k) => /^[a-z]+$/.test(k)),
        (obj, secret, key) => {
          const out = JSON.stringify(
            redact({ ...obj, [key]: secret, wrapper: { inner: [secret] } }),
          );
          expect(out).not.toContain(secret);
        },
      ),
    );
  });
  it('diffChanges lists only what changed, with secrets removed', () => {
    const d = diffChanges(
      { name: 'A', phone: '1', password_hash: 'old' },
      { name: 'B', phone: '1', password_hash: 'new' },
    );
    expect(d).toEqual({
      name: { from: 'A', to: 'B' },
      password_hash: { from: REDACTED, to: REDACTED },
    });
    expect(diffChanges({ a: 1 }, { a: 1 })).toEqual({});
    expect(diffChanges(null, { a: 1 })).toEqual({ a: { from: null, to: 1 } });
  });
});

describe('csv', () => {
  it('quotes fields and defuses spreadsheet formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    for (const bad of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tx'])
      expect(csvCell(bad).replace(/^"/, '')).toMatch(/^'/);
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
    expect(csvRow(['a', null, 3])).toBe('a,,3\r\n');
  });

  it('leaves plain numbers alone, so amounts stay numbers in a spreadsheet [SEC-02]', () => {
    for (const n of ['-500', '+12', '-1,250.00', '-0.5']) expect(csvCell(n)).not.toMatch(/^'/);
    expect(csvCell('-2+3')).toMatch(/^'/);
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
  });

  it('every export uses the one shared encoder [SEC-02]', async () => {
    const shared = (await import('../src/common/csv.js')).csvCell;
    expect((await import('../src/crm/crm.logic.js')).csvCell).toBe(shared);
    expect((await import('../src/platform/admin/platform-companies.service.js')).csvCell).toBe(
      shared,
    );
  });
});

// ------------------------------------------------------------------ against the database
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let audit: AuditService;
let tokens: TokenService;
let owner: pg.Pool;
const mail = new MemoryEmailSender();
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
  audit = app.get(AuditService);
  tokens = app.get(TokenService);
  owner = migratorPool();
});
afterAll(async () => {
  await app.close();
  await owner.end();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const cookieOf = (r: request.Response) =>
  (r.headers['set-cookie'] as unknown as string[] | undefined)
    ?.find((c) => c.startsWith('refresh_token='))
    ?.split(';')[0];

const secretsSeen: string[] = [];
async function company() {
  const email = `audit${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Audit Co',
      ownerName: 'Owner',
      email,
      phone: '+234 803 000 0000',
      password: PASSWORD,
    })
    .expect(201);
  const verify = mail.last('verify_email', email)!.token;
  secretsSeen.push(verify);
  await http.post('/auth/verify-email').send({ token: verify }).expect(204);
  const l = await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  secretsSeen.push(l.body.accessToken, cookieOf(l)!.split('=')[1]!);
  return {
    email,
    userId: r.body.userId as string,
    tenantId: r.body.tenantId as string,
    token: l.body.accessToken as string,
  };
}
async function member(tenantId: string, roleKey: string) {
  const userId = randomUUID();
  await db.run({ tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, email_verified_at) VALUES ($1,$2,'x',now())`,
      [userId, `${userId}@example.ng`],
    );
    const role = await tx.query(`SELECT id FROM roles WHERE key=$1`, [roleKey]);
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
      [randomUUID(), tenantId, userId, role.rows[0].id],
    );
  });
  return (await tokens.signAccess({ userId, tenantId, sessionId: randomUUID() })).token;
}
const seed = (
  tenantId: string,
  count: number,
  over: Partial<Parameters<AuditService['record']>[1]> = {},
) =>
  db.forTenant(tenantId, async (tx) => {
    for (let i = 0; i < count; i++)
      await audit.record(tx, {
        module: 'accounting',
        action: 'create',
        entityType: 'invoice',
        entityId: randomUUID(),
        summary: `Invoice ${i}`,
        ...over,
      });
  });

describe('the log is append-only (PRD AUD-003)', () => {
  it('the application cannot update or delete an entry, and the owner of the table is stopped by triggers', async () => {
    const c = await company();
    await seed(c.tenantId, 1, { summary: 'original' });
    const upd = () =>
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`UPDATE audit_log SET summary='tampered' WHERE tenant_id=$1`, [c.tenantId]),
      );
    const del = () =>
      db.forTenant(c.tenantId, (tx) =>
        tx.query(`DELETE FROM audit_log WHERE tenant_id=$1`, [c.tenantId]),
      );
    await expect(upd()).rejects.toThrow(/permission denied/);
    await expect(del()).rejects.toThrow(/permission denied/);
    await expect(
      owner.query(`UPDATE audit_log SET summary='tampered' WHERE tenant_id=$1`, [c.tenantId]),
    ).rejects.toThrow(/append-only/);
    await expect(
      owner.query(`DELETE FROM audit_log WHERE tenant_id=$1`, [c.tenantId]),
    ).rejects.toThrow(/append-only/);
  });
});

describe('what callers pass is cleaned before it is stored', () => {
  it('secrets in an event are redacted in the stored row, whatever the caller meant', async () => {
    const c = await company();
    await db.forTenant(c.tenantId, (tx) =>
      audit.record(tx, {
        module: 'org',
        action: 'update',
        entityType: 'user',
        summary: 'Changed profile',
        changes: {
          name: { from: 'A', to: 'B' },
          password: 'Harmattan-wind-2026',
          note: JWT,
          bankAccountNumber: '0123456789',
          bvn: '12345678901',
        },
      }),
    );
    const row = (
      await owner.query(`SELECT changes FROM audit_log WHERE tenant_id=$1 AND action='update'`, [
        c.tenantId,
      ])
    ).rows[0].changes;
    expect(row.name).toEqual({ from: 'A', to: 'B' });
    expect(row.password).toBe(REDACTED);
    expect(row.note).toBe(REDACTED);
    expect(row.bvn).toBe(REDACTED);
    expect(row.bankAccountNumber).toBe('••••6789');
  });
  it('an entry takes its company from the transaction, even outside a web request', async () => {
    const c = await company();
    await db.forTenant(c.tenantId, (tx) =>
      audit.record(tx, {
        module: 'jobs',
        action: 'depreciation_run',
        actorType: 'system',
        actorId: null,
      }),
    );
    const rows = await db.forTenant(c.tenantId, (tx) =>
      audit.list(tx, { module: 'jobs', limit: 10 }),
    );
    expect(rows.data).toHaveLength(1);
    expect(rows.data[0]).toMatchObject({ actorType: 'system', actorId: null });
  });
});

describe('isolation', () => {
  it('a company sees only its own entries', async () => {
    const a = await company();
    const b = await company();
    await seed(a.tenantId, 3, { summary: 'only-a' });
    await seed(b.tenantId, 2, { summary: 'only-b' });
    const rows = await db.forTenant(a.tenantId, (tx) => audit.list(tx, { limit: 200 }));
    expect(rows.data.some((r) => r.summary === 'only-b')).toBe(false);
    expect(rows.data.filter((r) => r.summary === 'only-a')).toHaveLength(3);
  });
  it('events with no company can be written but never read back by the application', async () => {
    const marker = randomUUID();
    await audit.recordStandalone({
      tenantId: null,
      actorType: 'anonymous',
      actorId: null,
      module: 'auth',
      action: 'probe',
      summary: marker,
    });
    const c = await company();
    const visible = await db.forTenant(c.tenantId, (tx) =>
      tx.query(`SELECT 1 FROM audit_log WHERE summary=$1`, [marker]),
    );
    expect(visible.rowCount).toBe(0);
    expect((await owner.query(`SELECT 1 FROM audit_log WHERE summary=$1`, [marker])).rowCount).toBe(
      1,
    );
  });
  it('a company cannot write an entry for another company', async () => {
    const a = await company();
    const b = await company();
    await expect(
      db.forTenant(a.tenantId, (tx) =>
        audit.record(tx, { tenantId: b.tenantId, module: 'x', action: 'y' }),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});

describe('monthly partitions', () => {
  it('routes by month, falls back to the default partition, and creating a partition twice is harmless', async () => {
    const c = await company();
    const nextMonth = new Date();
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1, 15);
    const ids = { near: randomUUID(), far: randomUUID() };
    await owner.query(
      `INSERT INTO audit_log (id, tenant_id, actor_type, module, action, source, created_at) VALUES ($1,$2,'system','t','near','system',$3)`,
      [ids.near, c.tenantId, nextMonth.toISOString()],
    );
    await owner.query(
      `INSERT INTO audit_log (id, tenant_id, actor_type, module, action, source, created_at) VALUES ($1,$2,'system','t','far','system','2041-06-01')`,
      [ids.far, c.tenantId],
    );
    const where = async (id: string) =>
      (await owner.query(`SELECT tableoid::regclass::text AS t FROM audit_log WHERE id=$1`, [id]))
        .rows[0].t;
    expect(await where(ids.near)).toMatch(/^audit_log_\d{4}_\d{2}$/);
    expect(await where(ids.far)).toBe('audit_log_default');
    // The job fell behind: rows for June 2041 already sit in the default partition. Creating the partition must move them.
    await owner.query(`SELECT ensure_audit_partition('2041-06-15')`);
    await owner.query(`SELECT ensure_audit_partition('2041-06-20')`); // second call does nothing
    expect(
      (await owner.query(`SELECT to_regclass('audit_log_2041_06')::text AS t`)).rows[0].t,
    ).toBe('audit_log_2041_06');
    expect(await where(ids.far)).toBe('audit_log_2041_06');
    expect(
      (await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE id=$1`, [ids.far])).rows[0]
        .n,
    ).toBe(1); // moved, not copied
    // Immutability is back on after the move, and the application can never run the function.
    await expect(
      owner.query(`UPDATE audit_log SET summary='x' WHERE id=$1`, [ids.far]),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.withoutTenant((tx) => tx.query(`SELECT ensure_audit_partition('2042-01-01')`)),
    ).rejects.toThrow(/permission denied/);
  });
});

describe('reading the log', () => {
  it('needs the audit permission: owner and admin yes; accountant and read-only no', async () => {
    const c = await company();
    await http.get('/org/audit-log').set(bearer(c.token)).expect(200);
    await http
      .get('/org/audit-log')
      .set(bearer(await member(c.tenantId, 'admin')))
      .expect(200);
    await http
      .get('/org/audit-log')
      .set(bearer(await member(c.tenantId, 'accountant')))
      .expect(403);
    await http
      .get('/org/audit-log')
      .set(bearer(await member(c.tenantId, 'read_only')))
      .expect(403);
    await http.get('/org/audit-log').expect(401);
  });

  it('filters by module, action, actor, record and date', async () => {
    const c = await company();
    const entity = randomUUID();
    await seed(c.tenantId, 2, { module: 'inventory', action: 'update' });
    await seed(c.tenantId, 1, {
      module: 'payroll',
      action: 'approve',
      entityId: entity,
      entityType: 'payroll_run',
    });
    const get = (q: string) =>
      http
        .get(`/org/audit-log?${q}`)
        .set(bearer(c.token))
        .expect(200)
        .then((r) => r.body.data as Array<Record<string, any>>);
    expect((await get('module=inventory')).every((r) => r.module === 'inventory')).toBe(true);
    expect(await get(`entityId=${entity}`)).toHaveLength(1);
    expect((await get('action=approve')).map((r) => r.module)).toEqual(['payroll']);
    expect((await get(`actorId=${c.userId}&module=payroll`)).length).toBeLessThanOrEqual(1);
    expect(await get('from=2000-01-01&to=2000-01-02')).toEqual([]);
    const today = new Date().toISOString().slice(0, 10);
    expect((await get(`from=${today}&to=${today}`)).length).toBeGreaterThan(0);
  });

  it('pages newest-first with a cursor, with no gaps or repeats', async () => {
    const c = await company();
    await seed(c.tenantId, 130);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const r: request.Response = await http
        .get(`/org/audit-log?limit=50${cursor ? `&cursor=${cursor}` : ''}`)
        .set(bearer(c.token))
        .expect(200);
      seen.push(...r.body.data.map((x: { id: string }) => x.id));
      const times = r.body.data.map((x: { createdAt: string }) => x.createdAt);
      expect([...times].sort().reverse()).toEqual(times);
      cursor = r.body.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBeGreaterThanOrEqual(130);
    expect(pages).toBeGreaterThanOrEqual(3);
  });

  it('rejects bad input: tampered cursor, impossible limit, bad date', async () => {
    const c = await company();
    expect(
      (await http.get('/org/audit-log?cursor=bm90LWEtY3Vyc29y').set(bearer(c.token)).expect(422))
        .body.code,
    ).toBe('VALIDATION_FAILED');
    await http.get('/org/audit-log?limit=100000').set(bearer(c.token)).expect(422);
    await http.get('/org/audit-log?from=yesterday').set(bearer(c.token)).expect(422);
    await http.get("/org/audit-log?module=x'%3B drop").set(bearer(c.token)).expect(422);
  });
});

describe('export (PRD AUD-005)', () => {
  const day = new Date().toISOString().slice(0, 10);
  it('downloads a CSV, protects against formula injection, and is itself recorded', async () => {
    const c = await company();
    await seed(c.tenantId, 1, { summary: '=HYPERLINK("http://evil","x")' });
    const r = await http
      .get(`/org/audit-log/export?from=${day}&to=${day}`)
      .set(bearer(c.token))
      .expect(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toContain(`audit-log-${day}-to-${day}.csv`);
    const lines = r.text.split('\r\n');
    expect(lines[0]).toBe(
      'time,actor type,actor id,role,module,action,category,record type,record id,summary,changes,ip,source,request id',
    );
    expect(r.text).toContain(`'=HYPERLINK`);
    expect(r.text).not.toMatch(/,=HYPERLINK/);
    const after = await http.get('/org/audit-log?action=export').set(bearer(c.token)).expect(200);
    expect(after.body.data[0]).toMatchObject({
      module: 'org',
      action: 'export',
      category: 'security',
    });
  });
  it('needs a bounded range and the export permission', async () => {
    const c = await company();
    await http.get('/org/audit-log/export').set(bearer(c.token)).expect(422);
    await http
      .get('/org/audit-log/export?from=2020-01-01&to=2026-01-01')
      .set(bearer(c.token))
      .expect(422);
    await http
      .get('/org/audit-log/export?from=2026-02-01&to=2026-01-01')
      .set(bearer(c.token))
      .expect(422);
    await http
      .get(`/org/audit-log/export?from=${day}&to=${day}`)
      .set(bearer(await member(c.tenantId, 'sales')))
      .expect(403);
  });
});

describe('sign-in and security events are recorded (PRD AUD-001)', () => {
  const actions = async (tenantId: string, token: string) =>
    (await http.get('/org/audit-log?limit=200').set(bearer(token)).expect(200)).body.data.map(
      (r: { action: string }) => r.action,
    );

  it('records company creation, e-mail confirmation and sign-in with who, where and how', async () => {
    const c = await company();
    const rows = (await http.get('/org/audit-log?limit=200').set(bearer(c.token)).expect(200)).body
      .data as Array<Record<string, any>>;
    const create = rows.find((r) => r.action === 'create' && r.entityType === 'tenant')!;
    expect(create).toMatchObject({
      actorId: c.userId,
      actorRole: 'owner',
      module: 'org',
      category: 'security',
      entityId: c.tenantId,
    });
    const login = rows.find((r) => r.action === 'login')!;
    expect(login).toMatchObject({
      actorId: c.userId,
      actorRole: 'owner',
      module: 'auth',
      source: 'api',
    });
    expect(login.changes).toEqual({ method: 'password' });
    expect(login.requestId).toBeTruthy();
  });

  it('failed sign-ins and lockouts are recorded without a company, so only staff can see them', async () => {
    const c = await company();
    for (let i = 0; i < 5; i++)
      await http
        .post('/auth/login')
        .send({ email: c.email, password: 'Wrong-password-1' })
        .expect(401);
    const r = await owner.query(
      `SELECT action FROM audit_log WHERE actor_id=$1 AND tenant_id IS NULL ORDER BY created_at`,
      [c.userId],
    );
    expect(r.rows.filter((x) => x.action === 'login_failed')).toHaveLength(5);
    expect(r.rows.filter((x) => x.action === 'account_locked')).toHaveLength(1);
    expect(await actions(c.tenantId, c.token)).not.toContain('login_failed');
    await http
      .post('/auth/login')
      .send({ email: `ghost${Date.now()}@example.ng`, password: 'x' })
      .expect(401);
    expect(
      (
        await owner.query(
          `SELECT 1 FROM audit_log WHERE action='login_failed' AND summary LIKE '%unknown e-mail%'`,
        )
      ).rowCount,
    ).toBeGreaterThan(0);
  });

  it('records two-factor changes, password resets and session endings', async () => {
    const c = await company();
    const setup = await http.post('/me/2fa/enable').set(bearer(c.token)).expect(200);
    secretsSeen.push(setup.body.secret);
    const code = totp(base32Decode(setup.body.secret), Date.now() / 1000);
    const conf = await http.post('/me/2fa/confirm').set(bearer(c.token)).send({ code }).expect(200);
    secretsSeen.push(...conf.body.recoveryCodes);
    await http.post('/auth/forgot-password').send({ email: c.email }).expect(202);
    const reset = mail.last('reset_password', c.email)!.token;
    secretsSeen.push(reset);
    await http
      .post('/auth/reset-password')
      .send({ token: reset, password: 'Savannah-dusk-2027' })
      .expect(204);
    const rows = await owner.query(`SELECT action FROM audit_log WHERE actor_id=$1`, [c.userId]);
    const got = new Set(rows.rows.map((x) => x.action));
    for (const a of [
      'two_factor_enabled',
      'password_reset_requested',
      'password_changed',
      'email_verified',
      'login',
    ])
      expect(got, a).toContain(a);
  });

  it('never writes a password, token, secret or recovery code (PRD AUD-004)', async () => {
    const dump = (
      await owner.query(
        `SELECT summary, changes::text AS changes, actor_role, entity_type FROM audit_log`,
      )
    ).rows
      .map((r) => JSON.stringify(r))
      .join('\n');
    expect(secretsSeen.length).toBeGreaterThan(5);
    for (const s of secretsSeen) expect(dump, `leaked: ${s.slice(0, 12)}…`).not.toContain(s);
    for (const pw of [PASSWORD, 'Savannah-dusk-2027', 'Wrong-password-1'])
      expect(dump).not.toContain(pw);
    expect(dump).not.toMatch(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/);
    expect(dump).not.toMatch(/\$argon2/);
  });
});
