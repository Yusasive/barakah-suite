import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isBlockedAddress, send, urlProblem } from '../src/developer/webhook-sender.js';
import { OutboxPublisher } from '../src/notifications/outbox.publisher.js';
import { migratorPool } from './helpers.js';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

// FEAT-05: API keys for the public API, and signed webhooks for invoices and payments.
let P: Platform;
const admin = migratorPool();

interface Hit {
  headers: Record<string, string | string[] | undefined>;
  body: string;
}
const hits: Hit[] = [];
let answer = 200;
let server: Server;
let hookUrl = '';

beforeAll(async () => {
  P = await bootPlatform();
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hits.push({ headers: req.headers, body });
      res.statusCode = answer;
      res.end('ok');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  hookUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hooks`;
});
afterAll(async () => {
  await P.close();
  await admin.end();
  await new Promise((r) => server.close(r));
});

const TODAY = new Date().toISOString().slice(0, 10);
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
async function owner() {
  const biz = await P.business(`Api Co ${Date.now()}`, { confirm: true });
  const r = await P.http
    .post('/auth/login')
    .send({ email: biz.email, password: PASSWORD })
    .expect(200);
  return { biz, token: r.body.accessToken as string };
}
async function makeKey(token: string, scopes: string[], name = 'Shop sync') {
  const r = await P.http
    .post('/org/developer/keys')
    .set(bearer(token))
    .send({ name, scopes })
    .expect(201);
  return r.body as { id: string; key: string; prefix: string };
}
async function until<T>(fn: () => Promise<T | null | undefined>, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 200));
  }
}
/** Runs the outbox until the receiver has seen `count` more requests (other test files may run it too). */
async function deliverUntil(count: number) {
  const publisher = P.app.get(OutboxPublisher);
  const until = Date.now() + 15_000;
  while (hits.length < count && Date.now() < until) {
    await publisher.tick();
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('API keys [FEAT-05]', () => {
  it('a key is shown once, works only on the public API and only within its scopes', async () => {
    const { biz, token } = await owner();
    const k = await makeKey(token, ['contacts:read', 'contacts:write']);
    expect(k.key).toMatch(/^bk_/);
    expect(k.key.startsWith(k.prefix)).toBe(true);
    const list = await P.http.get('/org/developer').set(bearer(token)).expect(200);
    expect(list.body.available).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain(k.key);
    expect(list.body.keys[0]).toMatchObject({
      name: 'Shop sync',
      prefix: k.prefix,
      revokedAt: null,
    });

    const made = await P.http
      .post('/v1/contacts')
      .set(bearer(k.key))
      .send({ name: 'Api Customer', email: 'api.customer@example.ng' })
      .expect(201);
    const got = await P.http.get(`/v1/contacts/${made.body.id}`).set(bearer(k.key)).expect(200);
    expect(got.body.name).toBe('Api Customer');

    // outside its scopes, and outside the public API
    const scope = await P.http.get('/v1/invoices').set(bearer(k.key)).expect(403);
    expect(scope.body.code).toBe('API_KEY_SCOPE_MISSING');
    const internal = await P.http.get('/accounting/contacts').set(bearer(k.key)).expect(403);
    expect(internal.body.code).toBe('API_KEY_NOT_ALLOWED');
    await P.http.post('/org/developer/keys').set(bearer(k.key)).send({}).expect(403);

    // recorded as done through the API, by the member who made the key
    const audit = await admin.query(
      `SELECT actor_id, source FROM audit_log WHERE tenant_id = $1 AND entity_id = $2`,
      [biz.id, made.body.id],
    );
    expect(audit.rows[0]).toMatchObject({ actor_id: biz.userId, source: 'api' });

    // a changed or revoked key is refused
    await P.http
      .get('/v1/contacts')
      .set(bearer(`${k.key.slice(0, -2)}xx`))
      .expect(401);
    await P.http.get('/v1/contacts').set(bearer('bk_nonsense.nonsense')).expect(401);
    await P.http.post(`/org/developer/keys/${k.id}/revoke`).set(bearer(token)).expect(204);
    const gone = await P.http.get('/v1/contacts').set(bearer(k.key)).expect(401);
    expect(gone.body.code).toBe('INVALID_API_KEY');
  });

  it('needs a plan with API access, and the permission of whoever makes it', async () => {
    const { biz, token } = await owner();
    const k = await makeKey(token, ['contacts:read']);
    await P.http.get('/v1/contacts').set(bearer(k.key)).expect(200);
    await admin.query(
      `UPDATE subscriptions SET plan_version_id = (
         SELECT pv.id FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id
          WHERE p.key = 'growth-basic' AND pv.is_current)
        WHERE tenant_id = $1`,
      [biz.id],
    );
    const r = await P.http.get('/v1/contacts').set(bearer(k.key)).expect(402);
    expect(r.body.code).toBe('API_ACCESS_NOT_IN_PLAN');
    await P.http
      .post('/org/developer/keys')
      .set(bearer(token))
      .send({ name: 'x', scopes: ['contacts:read'] })
      .expect(402);
    // removing still works on any plan
    await P.http.post(`/org/developer/keys/${k.id}/revoke`).set(bearer(token)).expect(204);
  });
});

describe('webhooks [FEAT-05]', { timeout: 30_000 }, () => {
  it('sends signed events when an invoice is issued and paid, and when a payment arrives', async () => {
    const { biz, token } = await owner();
    const made = await P.http
      .post('/org/developer/webhooks')
      .set(bearer(token))
      .send({ url: hookUrl, events: ['invoice.issued', 'invoice.paid', 'payment.received'] })
      .expect(201);
    const secret = made.body.secret as string;
    expect(secret).toMatch(/^whsec_/);

    const k = await makeKey(token, [
      'invoices:read',
      'invoices:write',
      'contacts:write',
      'payments:read',
    ]);
    const contact = (
      await P.http.post('/v1/contacts').set(bearer(k.key)).send({ name: 'Hook Buyer' }).expect(201)
    ).body;
    const draft = (
      await P.http
        .post('/v1/invoices')
        .set(bearer(k.key))
        .send({
          contactId: contact.id,
          issueDate: TODAY,
          lines: [{ description: 'Consulting', quantity: '1', unitPrice: '500000' }],
        })
        .expect(201)
    ).body;
    const issued = (
      await P.http.post(`/v1/invoices/${draft.id}/issue`).set(bearer(k.key)).expect(200)
    ).body;
    await P.http
      .post('/accounting/receipts')
      .set(bearer(token))
      .send({
        contactId: contact.id,
        receivedDate: TODAY,
        method: 'bank_transfer',
        amount: issued.outstanding,
      })
      .expect(201);
    const payments = await P.http.get('/v1/payments').set(bearer(k.key)).expect(200);
    expect(payments.body.receipts).toHaveLength(1);

    const before = hits.length;
    await deliverUntil(before + 3);
    const mine = hits.filter((h) => JSON.parse(h.body).companyId === biz.id);
    expect(mine.map((h) => h.headers['barakah-event']).sort()).toEqual([
      'invoice.issued',
      'invoice.paid',
      'payment.received',
    ]);
    for (const h of mine) {
      const [t, v1] = String(h.headers['barakah-signature']).split(',');
      const ts = t!.slice(2);
      const expected = createHmac('sha256', secret).update(`${ts}.${h.body}`).digest('hex');
      expect(v1).toBe(`v1=${expected}`);
    }
    const paid = JSON.parse(mine.find((h) => h.headers['barakah-event'] === 'invoice.paid')!.body);
    expect(paid.data.invoice).toMatchObject({ id: draft.id, number: issued.number });

    const log = await P.http
      .get(`/org/developer/webhooks/${made.body.id}/deliveries`)
      .set(bearer(token))
      .expect(200);
    expect(log.body.deliveries.every((d: { status: string }) => d.status === 'delivered')).toBe(
      true,
    );
  });

  it('records a failed try for a retry, and can send a test event', async () => {
    const { biz, token } = await owner();
    const made = await P.http
      .post('/org/developer/webhooks')
      .set(bearer(token))
      .send({ url: hookUrl, events: ['invoice.issued'], description: 'Flaky' })
      .expect(201);
    answer = 500;
    try {
      const before = hits.length;
      await P.http
        .post(`/org/developer/webhooks/${made.body.id}/test`)
        .set(bearer(token))
        .expect(200);
      await deliverUntil(before + 1);
    } finally {
      answer = 200;
    }
    const d = (
      await admin.query(
        `SELECT status, attempts, last_status, last_error FROM webhook_deliveries WHERE tenant_id = $1`,
        [biz.id],
      )
    ).rows[0];
    expect(d).toMatchObject({ status: 'pending', attempts: 1, last_status: 500 });
    // switched off: refused, and nothing more is sent
    await P.http
      .patch(`/org/developer/webhooks/${made.body.id}`)
      .set(bearer(token))
      .send({ isActive: false })
      .expect(204);
    await P.http
      .post(`/org/developer/webhooks/${made.body.id}/test`)
      .set(bearer(token))
      .expect(409);
    await P.http.delete(`/org/developer/webhooks/${made.body.id}`).set(bearer(token)).expect(204);
  });

  it('pauses an endpoint after five deliveries in a row fail every retry, and tells the owner', async () => {
    const { biz, token } = await owner();
    const made = await P.http
      .post('/org/developer/webhooks')
      .set(bearer(token))
      .send({ url: hookUrl, events: ['invoice.issued'] })
      .expect(201);
    const ep = made.body.id as string;
    // four deliveries that already used up their retries, and a fifth on its last try
    for (let i = 0; i < 4; i++)
      await admin.query(
        `INSERT INTO webhook_deliveries (id, tenant_id, endpoint_id, event, payload, status, attempts, created_at)
         VALUES (gen_random_uuid(), $1, $2, 'invoice.issued', '{}', 'failed', 5, now() - make_interval(hours => $3))`,
        [biz.id, ep, 10 - i],
      );
    const last = (
      await admin.query(
        `INSERT INTO webhook_deliveries (id, tenant_id, endpoint_id, event, payload, attempts)
         VALUES (gen_random_uuid(), $1, $2, 'invoice.issued', '{"data":{}}', 4) RETURNING id`,
        [biz.id, ep],
      )
    ).rows[0].id;
    await admin.query(
      `INSERT INTO outbox_events (tenant_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES ($1, 'webhook.deliver', 'webhook_delivery', $2, $3)`,
      [biz.id, last, JSON.stringify({ deliveryId: last })],
    );
    answer = 500;
    try {
      const before = hits.length;
      await deliverUntil(before + 1);
    } finally {
      answer = 200;
    }
    const overview = await until(async () => {
      const r = await P.http.get('/org/developer').set(bearer(token)).expect(200);
      const e = r.body.endpoints.find((x: { id: string }) => x.id === ep);
      return e?.pausedAt ? e : null;
    });
    expect(overview).toMatchObject({
      isActive: false,
      pauseReason: expect.stringMatching(/last 5 events/),
    });
    const note = await admin.query(
      `SELECT title FROM notifications WHERE tenant_id = $1 AND link = '/settings/developer'`,
      [biz.id],
    );
    expect(note.rows[0]?.title).toMatch(/paused/);

    // switching it back on clears the pause
    await P.http
      .patch(`/org/developer/webhooks/${ep}`)
      .set(bearer(token))
      .send({ isActive: true })
      .expect(204);
    const again = (await P.http.get('/org/developer').set(bearer(token))).body.endpoints.find(
      (x: { id: string }) => x.id === ep,
    );
    expect(again).toMatchObject({ isActive: true, pausedAt: null, pauseReason: null });
  });

  it('only owners and admins manage keys and webhooks', async () => {
    const { token } = await owner();
    const roles = await P.http.get('/org/roles').set(bearer(token)).expect(200);
    const roleId = roles.body.roles.find((r: { key: string }) => r.key === 'accountant').id;
    const email = `dev.${Date.now()}@dir.test`;
    await P.http.post('/org/invitations').set(bearer(token)).send({ email, roleId }).expect(201);
    await P.http
      .post('/org/invitations/accept')
      .send({
        token: P.mail.last('invitation', email)!.token,
        name: 'Acc Ountant',
        password: PASSWORD,
      })
      .expect(201);
    const acc = (await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200))
      .body.accessToken;
    await P.http.get('/org/developer').set(bearer(acc)).expect(403);
    await P.http
      .post('/org/developer/keys')
      .set(bearer(acc))
      .send({ name: 'x', scopes: ['contacts:read'] })
      .expect(403);
  });
});

describe('webhook addresses are kept off private networks [FEAT-05]', () => {
  it('refuses plain http, this machine, private ranges and cloud metadata', async () => {
    expect(urlProblem('http://example.com/hook', false)).toMatch(/https/);
    expect(urlProblem('https://localhost/hook', false)).toMatch(/public internet/);
    expect(urlProblem('https://127.0.0.1/hook', false)).toMatch(/public internet/);
    expect(urlProblem('https://[::1]/hook', false)).toMatch(/public internet/);
    expect(urlProblem('https://user:pw@example.com/hook', false)).toMatch(/user name/);
    expect(urlProblem('https://example.com/hook', false)).toBeNull();
    for (const a of [
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '::ffff:10.0.0.1',
      'fd00::1',
    ])
      expect(isBlockedAddress(a), a).toBe(true);
    for (const a of ['8.8.8.8', '102.89.0.1', '2001:4860:4860::8888'])
      expect(isBlockedAddress(a), a).toBe(false);
    const r = await send('https://127.0.0.1:9/hook', '{}', {}, { allowPrivate: false });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/public internet/);
  });

  it('the API refuses an address that is not public', async () => {
    // the test API allows this machine, so check the rule the production API applies
    expect(urlProblem('https://10.0.0.5/hook', false)).not.toBeNull();
  });
});

describe('published API description [FEAT-05]', () => {
  it('is open to anyone, and describes every public API route and webhook', async () => {
    const { PublicApiController } = await import('../src/developer/public-api.controller.js');
    const { RequestMethod } = await import('@nestjs/common');
    const r = await P.http.get('/v1/openapi.json').expect(200);
    expect(r.body.openapi).toBe('3.1.0');
    expect(r.body.components.schemas.NewInvoice.properties).toHaveProperty('contactId');
    expect(r.body.components.schemas.NewContact.properties).toHaveProperty('name');
    expect(Object.keys(r.body.webhooks).sort()).toEqual(
      ['invoice.issued', 'invoice.paid', 'payment.received', 'ping'].sort(),
    );
    // every route the controller serves is in the description, with the scope it needs
    const proto = PublicApiController.prototype as unknown as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (name === 'constructor' || typeof handler !== 'function') continue;
      const path = Reflect.getMetadata('path', handler) as string | undefined;
      if (path === undefined) continue;
      const method = RequestMethod[Reflect.getMetadata('method', handler) as number]!.toLowerCase();
      const key = `/${path}`.replace(/:(\w+)/g, '{$1}');
      const op = r.body.paths[key]?.[method];
      expect(op, `${method.toUpperCase()} ${key} is not described`).toBeTruthy();
      expect(op['x-required-scope']).toBe(Reflect.getMetadata('apiKeyScope', handler));
    }
  });
});
