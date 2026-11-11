import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { loadEnv } from '../src/config/env.js';
import { configureApp } from '../src/security/http.js';
import { DbService } from '../src/db/db.service.js';
import { platformPool, testEnv } from './helpers.js';

let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let n = 0;
const reader = platformPool(); // the platform role reads what the API may only write

async function boot(over: Record<string, string> = {}) {
  const e = testEnv(over);
  Object.assign(process.env, e);
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const a = mod.createNestApplication();
  configureApp(a, loadEnv(e));
  await a.init();
  return a;
}

beforeAll(async () => {
  app = await boot();
  http = request(app.getHttpServer());
  db = app.get(DbService);
});
afterAll(async () => {
  await app.close();
  await reader.end();
});

const email = () => `enq${Date.now()}${++n}@example.ng`;
const stored = (e: string) =>
  reader.query(`SELECT * FROM enquiries WHERE email=$1`, [e.toLowerCase()]);

describe('requests from the public site', () => {
  it('stores a demo request without signing in, keeping a hash of the address and never the address', async () => {
    const e = email();
    const r = await http.post('/public/enquiries').send({
      kind: 'demo',
      name: 'Ada Obi',
      email: e.toUpperCase(),
      business: 'Obi Stores',
      phone: '0803 123 4567',
    });
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ received: true });
    const rows = (await stored(e)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'demo',
      name: 'Ada Obi',
      business: 'Obi Stores',
      handled_at: null,
    });
    expect(rows[0].ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows[0])).not.toMatch(/127\.0\.0\.1|::1|::ffff/);
  });

  it('says thanks to a robot (the hidden field is filled in) and keeps nothing', async () => {
    const e = email();
    const r = await http
      .post('/public/enquiries')
      .send({ kind: 'contact', name: 'Bot Bot', email: e, website: 'https://spam.example' });
    expect(r.status).toBe(202);
    expect((await stored(e)).rowCount).toBe(0);
  });

  it('refuses bad input with reasons, and unknown fields', async () => {
    for (const bad of [
      { kind: 'contact', name: 'A', email: email() },
      { kind: 'contact', name: 'Ada Obi', email: 'not-an-email' },
      { kind: 'sales', name: 'Ada Obi', email: email() },
      { kind: 'contact', name: 'Ada Obi', email: email(), message: 'x'.repeat(1001) },
      { kind: 'contact', name: 'Ada Obi', email: email(), isAdmin: true },
    ])
      expect((await http.post('/public/enquiries').send(bad)).status).toBe(422);
  });

  it('is limited per address, so the form cannot be used to fill the inbox', async () => {
    const strict = await boot({
      RATE_LIMIT_SCALE: '1',
      RATE_LIMIT_PREFIX: `rl:enq:${randomUUID()}:`,
    });
    try {
      const h = request(strict.getHttpServer());
      const codes: number[] = [];
      for (let i = 0; i < 7; i++)
        codes.push(
          (
            await h
              .post('/public/enquiries')
              .send({ kind: 'contact', name: 'Rate Test', email: email() })
          ).status,
        );
      expect(codes.slice(0, 5)).toEqual([202, 202, 202, 202, 202]);
      expect(codes.slice(5)).toEqual([429, 429]);
    } finally {
      await strict.close();
    }
  });

  it('may be sent from the site and from the app, and from no other website', async () => {
    for (const o of ['http://localhost:3002', 'http://localhost:3001'])
      expect(
        (
          await http.options('/public/enquiries').set({
            origin: o,
            'access-control-request-method': 'POST',
            'access-control-request-headers': 'content-type',
          })
        ).headers['access-control-allow-origin'],
      ).toBe(o);
    expect(
      (
        await http
          .options('/public/enquiries')
          .set({ origin: 'https://evil.example', 'access-control-request-method': 'POST' })
      ).headers['access-control-allow-origin'],
    ).toBeUndefined();
  });

  it('is not readable by the application role (it can only add rows)', async () => {
    await expect(
      db.withoutTenant((tx) => tx.query(`SELECT * FROM enquiries LIMIT 1`)),
    ).rejects.toThrow(/permission denied/);
  });
});
