import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { seedPlans } from './billing/seed-plans.js';
import { migrate } from './db/migrate.js';

/**
 * A fresh database for the browser tests, kept apart from development data: dropped, created, migrated, and given the plan
 * catalogue. Development credentials only; it refuses to run against anything that is not local.
 */
const host = process.env.E2E_DB_HOST ?? 'localhost';
const port = Number(process.env.E2E_DB_PORT ?? 5440);
if (!['localhost', '127.0.0.1'].includes(host))
  throw new Error('The end-to-end database may only be created on this machine');
const name = 'barakah_e2e';
const at = (db: string) => `postgres://barakah_migrator:migrator_dev@${host}:${port}/${db}`;

const admin = new pg.Client({ connectionString: at('barakah') });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${name}`);
await admin.end();
await migrate(at(name), fileURLToPath(new URL('../db/migrations', import.meta.url)));
await seedPlans(at(name));
console.log(`${name} is ready`);
