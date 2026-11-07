import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrate } from '../src/db/migrate.js';

const base = {
  host: process.env.TEST_DB_HOST ?? 'localhost',
  port: Number(process.env.TEST_DB_PORT ?? 5440),
};
const TEST_DB = 'barakah_test';
export const url = (user: string, pass: string, db = TEST_DB) =>
  `postgres://${user}:${pass}@${base.host}:${base.port}/${db}`;

/** Creates a fresh database and applies all migrations. */
export async function resetTestDatabase(): Promise<void> {
  const admin = new pg.Client({
    connectionString: url('barakah_migrator', 'migrator_dev', 'barakah'),
  });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEST_DB}`);
  await admin.end();
  const dir = fileURLToPath(new URL('../db/migrations', import.meta.url));
  await migrate(url('barakah_migrator', 'migrator_dev'), dir);
}

export const appPool = () => new pg.Pool({ connectionString: url('barakah_app', 'app_dev') });
export const platformPool = () =>
  new pg.Pool({ connectionString: url('barakah_platform', 'platform_dev') });
export const migratorPool = () =>
  new pg.Pool({ connectionString: url('barakah_migrator', 'migrator_dev') });

/** Runs fn in a transaction with the tenant context set, as the API will. */
export async function asTenant<T>(
  pool: pg.Pool,
  tenantId: string | null,
  fn: (c: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if (tenantId) await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

/** A complete, valid environment for tests. Secrets here are for tests only. */
export const testEnv = (over: Record<string, string> = {}): NodeJS.ProcessEnv =>
  ({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_APP_URL: url('barakah_app', 'app_dev'),
    DATABASE_WORKER_URL: url('barakah_worker', 'worker_dev'),
    JWT_SECRET: 'test-secret-test-secret-test-secret-123',
    TOTP_ENC_KEY: Buffer.alloc(32, 7).toString('base64'),
    APP_BASE_URL: 'http://localhost:3001',
    REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6390',
    // Ordinary tests are never throttled. The rate-limit tests turn the limits back on with their own scale and prefix.
    RATE_LIMIT_SCALE: '1000',
    RATE_LIMIT_PREFIX: `rl:test:${process.pid}:`,
    ...over,
  }) as NodeJS.ProcessEnv;
