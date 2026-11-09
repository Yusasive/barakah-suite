import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import fc from 'fast-check';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { TokenService } from '../src/auth/token.service.js';
import { loadEnv } from '../src/config/env.js';
import { DbService } from '../src/db/db.service.js';
import { checkUpload, safeFileName } from '../src/files/upload-policy.js';
import { configureApp } from '../src/security/http.js';
import { RateLimiter } from '../src/security/rate-limiter.js';
import { testEnv } from './helpers.js';

const PASSWORD = 'Harmattan-wind-2026';
const mail = new MemoryEmailSender();
const logStub = { info() {}, warn() {}, error() {} } as never;
const newPrefix = () => `rl:t:${randomUUID()}:`;

async function boot(
  env: Record<string, string> = {},
): Promise<{ app: INestApplication; http: ReturnType<typeof request> }> {
  const e = testEnv(env);
  Object.assign(process.env, e);
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .compile();
  const app = mod.createNestApplication();
  configureApp(app, loadEnv(e));
  await app.init();
  return { app, http: request(app.getHttpServer()) };
}

// ======================================================================= the limiter itself
describe('rate limiter', () => {
  const make = (over: Record<string, string> = {}) =>
    new RateLimiter(
      loadEnv(testEnv({ RATE_LIMIT_SCALE: '1', RATE_LIMIT_PREFIX: newPrefix(), ...over })),
      logStub,
    );
  const limiters: RateLimiter[] = [];
  const mk = (over?: Record<string, string>) => {
    const l = make(over);
    limiters.push(l);
    return l;
  };
  beforeEach(async () => {
    /* each test awaits readiness below */
  });
  afterAll(async () => {
    await Promise.all(limiters.map((l) => l.onModuleDestroy()));
  });

  it('allows up to the limit, then blocks, and says how long to wait', async () => {
    const l = mk();
    await l.ready();
    const hits = [];
    for (let i = 0; i < 5; i++) hits.push(await l.hit('k', 3, 30));
    expect(hits.map((h) => h.allowed)).toEqual([true, true, true, false, false]);
    expect(hits.map((h) => h.remaining)).toEqual([2, 1, 0, 0, 0]);
    expect(hits[3]!.resetSeconds).toBeGreaterThan(0);
    expect(hits[3]!.resetSeconds).toBeLessThanOrEqual(30);
  });

  it('counts each key on its own', async () => {
    const l = mk();
    await l.ready();
    await l.hit('a', 1, 30);
    expect((await l.hit('a', 1, 30)).allowed).toBe(false);
    expect((await l.hit('b', 1, 30)).allowed).toBe(true);
  });

  it('starts a fresh window when the old one ends', async () => {
    const l = mk();
    await l.ready();
    expect((await l.hit('w', 1, 1)).allowed).toBe(true);
    expect((await l.hit('w', 1, 1)).allowed).toBe(false);
    await new Promise((r) => setTimeout(r, 1200));
    expect((await l.hit('w', 1, 1)).allowed).toBe(true);
  });

  it('is exact under concurrency: fifty simultaneous requests against a limit of ten let exactly ten through', async () => {
    const l = mk();
    await l.ready();
    const results = await Promise.all(Array.from({ length: 50 }, () => l.hit('race', 10, 30)));
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
  });

  it('scales limits, never below one', () => {
    expect(mk({ RATE_LIMIT_SCALE: '0.1' }).scaled(30)).toBe(3);
    expect(mk({ RATE_LIMIT_SCALE: '0.001' }).scaled(30)).toBe(1);
    expect(mk({ RATE_LIMIT_SCALE: '2' }).scaled(30)).toBe(60);
  });

  it('does nothing when switched off', async () => {
    const l = mk({ RATE_LIMIT_ENABLED: 'false' });
    for (let i = 0; i < 20; i++) expect((await l.hit('off', 1, 30)).allowed).toBe(true);
  });

  it('lets requests through, rather than failing, when the store is unreachable', async () => {
    const l = mk({ REDIS_URL: 'redis://localhost:1' });
    const h = await l.hit('down', 1, 30);
    expect(h.allowed).toBe(true);
    expect((await l.hit('down', 1, 30)).allowed).toBe(true);
  });
});

// =============================================================== limits on real routes
describe('rate limits on the API', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let db: DbService;
  let tokens: TokenService;
  let n = 0;
  // Scale 0.1: login 10/min per e-mail becomes 1, 30/min per address becomes 3, register 20/hour becomes 2, per user 300/min becomes 30.
  beforeAll(async () => {
    ({ app, http } = await boot({
      RATE_LIMIT_SCALE: '0.1',
      RATE_LIMIT_PREFIX: newPrefix(),
      TRUST_PROXY_HOPS: '1',
    }));
    db = app.get(DbService);
    tokens = app.get(TokenService);
  });
  afterAll(async () => {
    await app.close();
  });

  const login = (email: string, ip: string) =>
    http
      .post('/auth/login')
      .set('x-forwarded-for', ip)
      .send({ email, password: 'Wrong-password-1' });
  const email = () => `rl${Date.now()}${++n}@example.ng`;
  const ipAddr = () =>
    `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${++n % 250}`;

  it('limits sign-in attempts per account, whatever address they come from', async () => {
    const e = email();
    expect((await login(e, ipAddr())).status).toBe(401);
    const blocked = await login(e, ipAddr()); // a different address, the same account
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(blocked.headers['content-type']).toContain('application/problem+json');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.body.requestId).toBe(blocked.headers['x-request-id']);
    expect((await login(email(), ipAddr())).status).toBe(401); // another account is unaffected
  });

  it('limits sign-in attempts per address, but one address never affects another', async () => {
    const ip = ipAddr();
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await login(email(), ip)).status);
    expect(codes).toEqual([401, 401, 401, 429]);
    expect((await login(email(), ipAddr())).status).toBe(401);
  });

  it('tells clients where they stand', async () => {
    const r = await login(email(), ipAddr());
    expect(Number(r.headers['ratelimit-limit'])).toBeGreaterThan(0);
    expect(r.headers['ratelimit-remaining']).toBeDefined();
    expect(Number(r.headers['ratelimit-reset'])).toBeGreaterThan(0);
  });

  it('limits password-reset requests per account, and sign-ups per address', async () => {
    const e = email();
    await http
      .post('/auth/forgot-password')
      .set('x-forwarded-for', ipAddr())
      .send({ email: e })
      .expect(202);
    expect(
      (await http.post('/auth/forgot-password').set('x-forwarded-for', ipAddr()).send({ email: e }))
        .status,
    ).toBe(429);

    const ip = ipAddr();
    const reg = (i: number) =>
      http
        .post('/auth/register')
        .set('x-forwarded-for', ip)
        .send({
          businessName: 'Limit Co',
          ownerName: 'Owner',
          email: `lim${Date.now()}${i}${++n}@example.ng`,
          phone: '+234 803 000 0000',
          password: PASSWORD,
        });
    expect((await reg(1)).status).toBe(201);
    expect((await reg(2)).status).toBe(201);
    expect((await reg(3)).status).toBe(429);
  });

  it('limits each signed-in person, and each company, separately from other people', async () => {
    const ip = ipAddr();
    const reg = await http
      .post('/auth/register')
      .set('x-forwarded-for', ip)
      .send({
        businessName: 'Busy Co',
        ownerName: 'Owner',
        email: email(),
        phone: '+234 803 000 0000',
        password: PASSWORD,
      })
      .expect(201);
    const tenantId = reg.body.tenantId as string;
    const mint = async (u: string) =>
      (await tokens.signAccess({ userId: u, tenantId, sessionId: randomUUID() })).token;
    const member = async () => {
      const userId = randomUUID();
      await db.run({ tenantId, userId }, async (tx) => {
        await tx.query(
          `INSERT INTO users (id, email, password_hash, email_verified_at) VALUES ($1,$2,'x',now())`,
          [userId, `${userId}@example.ng`],
        );
        const role = await tx.query(`SELECT id FROM roles WHERE key='sales'`);
        await tx.query(
          `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
          [randomUUID(), tenantId, userId, role.rows[0].id],
        );
      });
      return mint(userId);
    };
    const get = (t: string, i: string) =>
      http
        .get('/notifications/unread-count')
        .set({ authorization: `Bearer ${t}`, 'x-forwarded-for': i });

    const a = await member();
    const b = await member();
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await get(a, ipAddr())).status); // many addresses: only the per-person limit can trip
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
    expect((await get(b, ipAddr())).status).toBe(200); // a colleague is unaffected

    // A company limit of 150 a minute: six more people at 25 each stays under their own limit, then the company trips.
    const crowd = await Promise.all(Array.from({ length: 7 }, member));
    let tripped = 0;
    for (let i = 0; i < 25; i++)
      for (const t of crowd.slice(0, 6)) if ((await get(t, ipAddr())).status === 429) tripped++;
    const last = await get(crowd[6]!, ipAddr());
    expect(tripped + (last.status === 429 ? 1 : 0)).toBeGreaterThan(0);
    expect(last.body.code ?? 'ok').toMatch(/RATE_LIMITED|ok/);
  }, 60000);

  it('never throttles the health checks', async () => {
    for (let i = 0; i < 80; i++)
      expect((await http.get('/health/live').set('x-forwarded-for', '10.9.9.9')).status).toBe(200);
  });
});

describe('client addresses cannot be spoofed', () => {
  it('without a trusted proxy, a forged X-Forwarded-For does not buy a fresh allowance', async () => {
    const { app, http } = await boot({
      RATE_LIMIT_SCALE: '0.1',
      RATE_LIMIT_PREFIX: newPrefix(),
      TRUST_PROXY_HOPS: '0',
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 4; i++)
        codes.push(
          (
            await http
              .post('/auth/login')
              .set('x-forwarded-for', `203.0.113.${i + 1}`)
              .send({ email: `spoof${Date.now()}${i}@example.ng`, password: 'x' })
          ).status,
        );
      expect(codes).toEqual([401, 401, 401, 429]);
    } finally {
      await app.close();
    }
  });

  it('with the store down, sign-in still works (and the account lockout in the database still protects it)', async () => {
    const { app, http } = await boot({
      RATE_LIMIT_SCALE: '0.1',
      RATE_LIMIT_PREFIX: newPrefix(),
      REDIS_URL: 'redis://localhost:1',
    });
    try {
      for (let i = 0; i < 5; i++)
        expect(
          (
            await http
              .post('/auth/login')
              .send({ email: `down${Date.now()}@example.ng`, password: 'x' })
          ).status,
        ).toBe(401);
    } finally {
      await app.close();
    }
  });
});

// ================================================================= headers, CORS, bodies
describe('HTTP hardening', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  beforeAll(async () => {
    ({ app, http } = await boot());
  });
  afterAll(async () => {
    await app.close();
  });
  const login = (body: string | object, type = 'application/json') =>
    http
      .post('/auth/login')
      .set('content-type', type)
      .send(typeof body === 'string' ? body : JSON.stringify(body));

  it('sends the security headers on every response, including errors', async () => {
    for (const r of [
      await http.get('/health/live'),
      await http.get('/me'),
      await http.get('/nope'),
    ]) {
      expect(r.headers['strict-transport-security']).toMatch(/max-age=63072000.*includeSubDomains/);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['content-security-policy']).toContain("default-src 'none'");
      expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(r.headers['referrer-policy']).toBe('no-referrer');
      expect(r.headers['x-powered-by']).toBeUndefined();
      expect(r.headers['cache-control']).toBe('no-store');
    }
  });

  it("answers cross-origin requests only for the app's own origin", async () => {
    const ok = await http.get('/health/live').set('origin', 'http://localhost:3001');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3001');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    // The app reads a download's file name from this header; without it a browser shows only "download.pdf".
    expect(ok.headers['access-control-expose-headers']).toContain('content-disposition');
    expect(
      (await http.get('/health/live').set('origin', 'https://evil.example')).headers[
        'access-control-allow-origin'
      ],
    ).toBeUndefined();
    const pre = await http.options('/auth/login').set({
      origin: 'http://localhost:3001',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type,authorization',
    });
    expect(pre.status).toBe(204);
    expect(pre.headers['access-control-allow-methods']).toContain('POST');
    const bad = await http
      .options('/auth/login')
      .set({ origin: 'https://evil.example', 'access-control-request-method': 'POST' });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    expect(ok.headers['access-control-expose-headers']).toContain('retry-after');
  });

  it('requires a body to be JSON', async () => {
    for (const type of [
      'application/x-www-form-urlencoded',
      'text/plain',
      'multipart/form-data; boundary=x',
    ]) {
      const r = await login('email=a@b.ng&password=x', type);
      expect(r.status, type).toBe(415);
      expect(r.body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    }
    expect((await login({ email: 'nobody@example.ng', password: 'x' })).status).toBe(401);
    expect(
      (
        await login(
          { email: 'nobody@example.ng', password: 'x' },
          'application/json; charset=utf-8',
        )
      ).status,
    ).toBe(401);
    expect((await http.post('/auth/logout')).status).toBe(204); // no body, no type needed
  });

  it('refuses oversized and malformed bodies with a proper problem response', async () => {
    const big = await login({ email: 'a@b.ng', password: 'x'.repeat(1_200_000) });
    expect(big.status).toBe(413);
    expect(big.body).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    expect(big.headers['content-type']).toContain('application/problem+json');
    const bad = await login('{"email": "a@b.ng", ');
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_JSON');
    expect(JSON.stringify(bad.body)).not.toMatch(/Unexpected|at JSON|node_modules/); // no parser internals
  });
});

// ===================================================================== uploads
describe('upload policy', () => {
  const zip = (inner: string) =>
    Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0]), Buffer.from(inner)]);
  const samples = {
    pdf: Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF'),
    png: Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('IHDR....'),
    ]),
    jpeg: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF....')]),
    webp: Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')]),
    xlsx: zip('[Content_Types].xml xl/workbook.xml xl/worksheets/sheet1.xml'),
    docx: zip('[Content_Types].xml word/document.xml'),
    csv: Buffer.from('date,description,amount\n2026-11-07,Sales,125000.00\n'),
    exe: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100, 7)]),
    svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  };
  const file = (name: string, content: Buffer) => ({ name, size: content.length, content });
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return (e as { code: string }).code;
    }
    return 'ACCEPTED';
  };

  it('accepts genuine files of each allowed type and reports the real type', () => {
    expect(
      checkUpload('document', file('Certificate of Incorporation.pdf', samples.pdf)),
    ).toMatchObject({
      mime: 'application/pdf',
      ext: 'pdf',
      safeName: 'Certificate of Incorporation.pdf',
    });
    expect(checkUpload('image', file('logo.PNG', samples.png)).mime).toBe('image/png');
    expect(checkUpload('image', file('photo.jpeg', samples.jpeg)).ext).toBe('jpg');
    expect(checkUpload('image', file('pic.webp', samples.webp)).mime).toBe('image/webp');
    expect(checkUpload('statement', file('Nov statement.csv', samples.csv)).mime).toBe('text/csv');
    expect(checkUpload('statement', file('statement.xlsx', samples.xlsx)).ext).toBe('xlsx');
    expect(checkUpload('document', file('contract.docx', samples.docx)).ext).toBe('docx');
  });

  it('trusts the content, not the name: a program or script renamed to something harmless is refused', () => {
    expect(code(() => checkUpload('document', file('invoice.pdf', samples.exe)))).toBe(
      'TYPE_NOT_ALLOWED',
    );
    expect(code(() => checkUpload('document', file('photo.png', samples.pdf)))).toBe(
      'TYPE_NOT_ALLOWED',
    );
    expect(code(() => checkUpload('image', file('x.png', samples.svg)))).toBe('TYPE_NOT_ALLOWED');
    expect(code(() => checkUpload('document', file('scan.pdf', samples.png)))).toBe(
      'TYPE_NOT_ALLOWED',
    );
    expect(
      code(() =>
        checkUpload(
          'statement',
          file('data.csv', Buffer.concat([Buffer.from('a,b\n'), Buffer.alloc(50, 0)])),
        ),
      ),
    ).toBe('TYPE_NOT_ALLOWED'); // binary posing as CSV
  });

  it('refuses dangerous names whatever the content', () => {
    for (const n of [
      'invoice.pdf.exe',
      'run.js',
      'page.html',
      'logo.svg',
      'x.php.png',
      'setup.msi',
    ])
      expect(
        code(() => checkUpload('attachment', file(n, samples.pdf))),
        n,
      ).toBe('DANGEROUS_FILE');
    expect(code(() => checkUpload('document', file('noextension', samples.pdf)))).toBe(
      'NO_EXTENSION',
    );
    expect(
      code(() =>
        checkUpload('document', file('gpj.' + String.fromCodePoint(0x202e) + 'fdp', samples.pdf)),
      ),
    ).toBe('BAD_NAME'); // right-to-left override disguises an extension
    expect(code(() => checkUpload('document', file('a\u0000.pdf', samples.pdf)))).toBe('BAD_NAME');
  });

  it('applies the type list and size limit of each kind', () => {
    expect(code(() => checkUpload('image', file('a.pdf', samples.pdf)))).toBe('TYPE_NOT_ALLOWED');
    expect(code(() => checkUpload('statement', file('a.png', samples.png)))).toBe(
      'TYPE_NOT_ALLOWED',
    );
    const bigPng = Buffer.concat([samples.png, Buffer.alloc(2 * 1024 * 1024)]);
    expect(code(() => checkUpload('image', file('big.png', bigPng)))).toBe('FILE_TOO_LARGE');
    expect(code(() => checkUpload('document', file('big.png', bigPng)))).toBe('ACCEPTED'); // documents may be larger
    expect(code(() => checkUpload('document', file('empty.pdf', Buffer.alloc(0))))).toBe(
      'EMPTY_FILE',
    );
    expect(
      code(() => checkUpload('document', { name: 'lie.pdf', size: 5, content: samples.pdf })),
    ).toBe('SIZE_MISMATCH');
  });

  it('tells a spreadsheet from a word document even though both are zip files', () => {
    expect(code(() => checkUpload('attachment', file('a.docx', samples.xlsx)))).toBe(
      'TYPE_NOT_ALLOWED',
    );
    expect(code(() => checkUpload('attachment', file('a.xlsx', samples.docx)))).toBe(
      'TYPE_NOT_ALLOWED',
    );
  });

  it('makes names safe: no paths, no traversal, no hidden characters', () => {
    expect(checkUpload('document', file('../../etc/passwd.pdf', samples.pdf)).safeName).toBe(
      'passwd.pdf',
    );
    expect(
      checkUpload('document', file('C:\\Users\\Amina\\scan 1.pdf', samples.pdf)).safeName,
    ).toBe('scan 1.pdf');
    expect(checkUpload('document', file('...hidden...pdf', samples.pdf)).safeName).toBe(
      'hidden.pdf',
    );
    expect(
      checkUpload('document', file('Ibrahim’s <bank> "statement".pdf', samples.pdf)).safeName,
    ).toBe('Ibrahims bank statement.pdf');
    expect(safeFileName('', 'pdf')).toBe('file.pdf');
  });

  it('property: a safe name never has a path separator or control character, one extension, and a bounded length', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (name) => {
        const s = safeFileName(name, 'pdf');
        expect(s).toMatch(/\.pdf$/);
        expect(s).not.toMatch(/[\\/]/);
        expect(s).not.toMatch(/[\u0000-\u001f\u007f\u202a-\u202e]/);
        expect(s.length).toBeLessThanOrEqual(84);
        expect(s.startsWith('.')).toBe(false);
      }),
      { numRuns: 500 },
    );
  });
});
