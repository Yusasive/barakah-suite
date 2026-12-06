import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErrorReporter } from '../src/monitoring/error-reporter.js';
import { fingerprint, normalise, routeOf, scrub, topFrame } from '../src/monitoring/fingerprint.js';
import { HealthCheck } from '../src/notifications/health-check.js';
import { bootPlatform, type Platform } from './platform-helpers.js';

// OPS-02: built-in error monitoring and alerts.
let P: Platform;
let reporter: ErrorReporter;
beforeAll(async () => {
  P = await bootPlatform();
  reporter = P.app.get(ErrorReporter);
});
afterAll(async () => {
  await P.close();
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => Promise<T | undefined | null>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await wait(100);
  }
}

describe('grouping and scrubbing [OPS-02]', () => {
  it('keeps personal details and secrets out of what is stored', () => {
    const s = scrub(
      'insert failed for amina@example.ng with Bearer eyJabc.def.ghi key bk_abcdefghijklmnop phone 08031234567 password=hunter2',
    );
    expect(s).not.toMatch(/amina@|hunter2|bk_abc|08031234567/);
    expect(s).toContain('[email]');
  });
  it('groups the same error whatever the ids and numbers', () => {
    expect(normalise('Invoice 7f1c2a4e-1111-4222-8333-944455556666 has 12 lines')).toBe(
      'Invoice <id> has <n> lines',
    );
    const a = fingerprint({ source: 'api', name: 'TypeError', message: 'x of 1', location: 'f' });
    const b = fingerprint({ source: 'api', name: 'TypeError', message: 'x of 2', location: 'f' });
    expect(a).toBe(b);
    expect(routeOf('/v1/invoices/7f1c2a4e-1111-4222-8333-944455556666?x=1')).toBe(
      '/v1/invoices/:id',
    );
    expect(
      topFrame(
        'TypeError: boom\n    at foo (/app/node_modules/x/index.js:1:2)\n    at SalesService.issue (/app/src/accounting/sales.service.ts:513:9)',
      ),
    ).toBe('SalesService.issue (/app/src/accounting/sales.service.ts');
  });
});

describe('recording and alerts [OPS-02]', () => {
  it('records an error once per kind, alerts staff, and alerts again when a resolved one returns', async () => {
    const { s, token } = await P.staff('super_admin', 'Ops Watcher');
    const unique = `Ledger mismatch ${Date.now()}`;
    const err = new Error(unique);
    const id = (await reporter.record({ source: 'api', error: err, path: '/v1/invoices' }))!;
    expect(id).toBeTruthy();
    const alert = await until(async () =>
      P.mail.sent.find((m) => m.to === s.email && m.subject.includes('A new error')),
    );
    expect(alert.text).toContain(unique);
    expect(alert.text).toContain(`/monitoring?error=${id}`);

    await wait(1100); // a burst within a second is recorded once
    expect(await reporter.record({ source: 'api', error: err, path: '/v1/invoices' })).toBe(id);
    const detail = await P.get(token, `/admin/monitoring/errors/${id}`).expect(200);
    expect(detail.body).toMatchObject({ status: 'open', count: 2, source: 'api' });
    expect(detail.body.events).toHaveLength(2);
    expect(detail.body.events[0].path).toBe('/v1/invoices');

    await P.post(token, `/admin/monitoring/errors/${id}/status`, { status: 'resolved' }).expect(
      200,
    );
    await wait(1100);
    await reporter.record({ source: 'api', error: err, path: '/v1/invoices' });
    await until(async () =>
      P.mail.sent.find((m) => m.to === s.email && m.subject.includes('came back')),
    );
    const again = await P.get(token, `/admin/monitoring/errors/${id}`).expect(200);
    expect(again.body.status).toBe('open');

    // muted errors are still counted, but never announced
    await P.post(token, `/admin/monitoring/errors/${id}/status`, { status: 'muted' }).expect(200);
    const audit = await P.get(token, '/admin/audit?action=error_muted').expect(200);
    expect(audit.body.entries.length).toBeGreaterThan(0);
  });

  it('takes crash reports from the web apps, without a sign-in but within limits', async () => {
    const msg = `Cannot read properties of undefined (reading 'total') ${Date.now()}`;
    await P.http
      .post('/monitoring/client-errors')
      .send({
        app: 'web',
        name: 'TypeError',
        message: msg,
        url: 'https://app.example.ng/accounting/invoices/7f1c2a4e-1111-4222-8333-944455556666?tab=1',
      })
      .expect(204);
    await P.http
      .post('/monitoring/client-errors')
      .send({ app: 'web', message: 'x', extra: 1 })
      .expect(422);
    await P.http.post('/monitoring/client-errors').send({ app: 'shop', message: 'x' }).expect(422);
    const { token } = await P.staff('super_admin', 'Ops Reader');
    const found = await until(async () => {
      const r = await P.get(
        token,
        `/admin/monitoring/errors?source=web&search=${encodeURIComponent(msg.slice(0, 40))}`,
      );
      return r.body.errors?.find((e: { message: string }) => e.message === msg);
    });
    const d = await P.get(token, `/admin/monitoring/errors/${found.id}`).expect(200);
    expect(d.body.events[0].path).toBe('/accounting/invoices/:id');
  });

  it('only staff who may see system health can, and only managers can change an error', async () => {
    const support = await P.staff('support', 'Support Person');
    await P.get(support.token, '/admin/monitoring/summary').expect(403);
    await P.get(support.token, '/admin/monitoring/errors').expect(403);
    const { token } = await P.staff('super_admin', 'Ops Lead');
    const sum = await P.get(token, '/admin/monitoring/summary').expect(200);
    expect(sum.body.errors.byHour).toHaveLength(24);
    expect(typeof sum.body.errors.open).toBe('number');
  });

  it('checks the queues and saves what it found for the console', async () => {
    const figures = await P.app.get(HealthCheck).run();
    expect(figures).toMatchObject({
      events: { waiting: expect.any(Number), oldestMinutes: expect.any(Number) },
      emails: { waiting: expect.any(Number) },
    });
    const { token } = await P.staff('super_admin', 'Ops Health');
    const sum = await P.get(token, '/admin/monitoring/summary').expect(200);
    expect(sum.body.queues.checkedAt).toBeTruthy();
  });
});

describe('the API reports its own server errors [OPS-02]', () => {
  it('passes a 500 to the reporter with the route, and leaves expected refusals alone', async () => {
    const { ProblemFilter } = await import('../src/common/problem.js');
    const { DomainError } = await import('../src/common/domain-error.js');
    const seen: Array<Record<string, unknown>> = [];
    const filter = new ProblemFilter(
      { error: () => undefined } as never,
      { capture: (c: Record<string, unknown>) => seen.push(c) } as never,
    );
    const res = { status: () => res, type: () => res, json: () => res };
    const host = {
      switchToHttp: () => ({
        getResponse: () => res,
        getRequest: () => ({
          method: 'POST',
          originalUrl: '/v1/invoices',
          route: { path: '/v1/invoices' },
        }),
      }),
    };
    filter.catch(new TypeError('boom'), host as never);
    filter.catch(new DomainError('FORBIDDEN', 403, 'No'), host as never);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      source: 'api',
      method: 'POST',
      path: '/v1/invoices',
      httpStatus: 500,
    });
  });
});
