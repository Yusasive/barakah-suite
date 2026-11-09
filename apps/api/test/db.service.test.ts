import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../src/db/db.service.js';
import { loadEnv } from '../src/config/env.js';
import { url, testEnv } from './helpers.js';

let db: DbService;
const A = randomUUID();
const B = randomUUID();

beforeAll(async () => {
  db = new DbService(loadEnv(testEnv()));
  for (const [id, name] of [
    [A, 'Tenant A'],
    [B, 'Tenant B'],
  ] as const) {
    await db.forTenant(id, async (tx) => {
      await tx.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [id, name]);
      await tx.query(
        `INSERT INTO accounts (id, tenant_id, code, name, type) VALUES ($1,$2,'1000','Cash','asset')`,
        [randomUUID(), id],
      );
    });
  }
});
afterAll(async () => {
  await db.onModuleDestroy();
});

describe('DbService tenant transactions', () => {
  it('forTenant sees only that tenant', async () => {
    const rows = await db.forTenant(A, (tx) => tx.query('SELECT tenant_id FROM accounts'));
    expect(rows.rows.map((r) => r.tenant_id)).toEqual([A]);
  });
  it('withoutTenant sees no tenant rows (fails closed)', async () => {
    const rows = await db.withoutTenant((tx) => tx.query('SELECT * FROM accounts'));
    expect(rows.rowCount).toBe(0);
  });
  it('rolls back everything when the work throws', async () => {
    await expect(
      db.forTenant(A, async (tx) => {
        await tx.query(
          `INSERT INTO accounts (id, tenant_id, code, name, type) VALUES ($1,$2,'2000','Temp','asset')`,
          [randomUUID(), A],
        );
        throw new Error('fail after insert');
      }),
    ).rejects.toThrow('fail after insert');
    const r = await db.forTenant(A, (tx) => tx.query(`SELECT 1 FROM accounts WHERE code='2000'`));
    expect(r.rowCount).toBe(0);
  });
  it('rejects a malformed tenant id before touching the database', async () => {
    await expect(db.forTenant("x'; DROP TABLE accounts;--", async () => 1)).rejects.toThrow(
      'Invalid tenant id',
    );
  });
  it('applies the statement timeout to the transaction only', async () => {
    const inTx = await db.forTenant(A, (tx) => tx.query(`SHOW statement_timeout`));
    expect(inTx.rows[0].statement_timeout).toBe('15s');
    const job = await db.forTenantJob(A, (tx) => tx.query(`SHOW statement_timeout`));
    expect(job.rows[0].statement_timeout).toBe('5min');
    const after = await db.withoutTenant((tx) => tx.query(`SHOW statement_timeout`));
    expect(after.rows[0].statement_timeout).toBe('15s');
  });
  it('concurrent tenants never see each other under load', async () => {
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => {
        const id = i % 2 ? A : B;
        return db.forTenant(id, async (tx) =>
          (await tx.query('SELECT tenant_id FROM accounts')).rows.map((r) => r.tenant_id),
        );
      }),
    );
    results.forEach((ids, i) => expect(ids).toEqual([i % 2 ? A : B]));
  });
});

describe('a database connection that is cut while idle', () => {
  it('does not take the process down, and the next request simply works', async () => {
    const own = new DbService(loadEnv(testEnv()));
    await own.withoutTenant((tx) => tx.query('SELECT 1')); // leaves an idle connection in the pool
    const admin = migratorPoolForTest();
    // An administrator (or a restart, or a failover) cuts every connection the app role holds.
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'barakah_app' AND pid <> pg_backend_pid()`,
    );
    await admin.end();
    await new Promise((r) => setTimeout(r, 300)); // an unhandled idle-client error would be raised here and fail the run
    const r = await own.withoutTenant((tx) => tx.query('SELECT 1 AS ok'));
    expect(r.rows[0]).toEqual({ ok: 1 });
    await own.onModuleDestroy();
  });
});

import pg from 'pg';
const migratorPoolForTest = () =>
  new pg.Pool({ connectionString: url('barakah_migrator', 'migrator_dev'), max: 1 });
