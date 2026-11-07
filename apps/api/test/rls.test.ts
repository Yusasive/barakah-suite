import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appPool, asTenant, migratorPool, platformPool } from './helpers.js';

let app: pg.Pool, platform: pg.Pool, owner: pg.Pool;
const A = randomUUID();
const B = randomUUID();

beforeAll(async () => {
  app = appPool();
  platform = platformPool();
  owner = migratorPool();
  // Seed two tenants, each with accounts. Each insert runs as its own tenant.
  for (const [id, name] of [
    [A, 'Tenant A'],
    [B, 'Tenant B'],
  ] as const) {
    await asTenant(app, id, async (c) => {
      await c.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [id, name]);
      await c.query(
        `INSERT INTO accounts (id, tenant_id, code, name, type) VALUES ($1,$2,'1000','Cash','asset')`,
        [randomUUID(), id],
      );
    });
  }
});
afterAll(async () => {
  await Promise.all([app.end(), platform.end(), owner.end()]);
});

describe('tenant isolation (behaviour)', () => {
  it('a tenant sees only its own rows', async () => {
    const rows = await asTenant(app, A, (c) => c.query('SELECT tenant_id FROM accounts'));
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].tenant_id).toBe(A);
    const t = await asTenant(app, A, (c) => c.query('SELECT id FROM tenants'));
    expect(t.rows.map((r) => r.id)).toEqual([A]);
  });

  it('fails closed when no tenant context is set', async () => {
    const r = await asTenant(app, null, (c) => c.query('SELECT * FROM accounts'));
    expect(r.rows).toHaveLength(0);
  });

  it('cannot insert a row for another tenant (WITH CHECK)', async () => {
    await expect(
      asTenant(app, A, (c) =>
        c.query(
          `INSERT INTO accounts (id, tenant_id, code, name, type) VALUES ($1,$2,'9','X','asset')`,
          [randomUUID(), B],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot update or delete another tenant's rows", async () => {
    const u = await asTenant(app, A, (c) =>
      c.query(`UPDATE accounts SET name='hacked' WHERE tenant_id=$1`, [B]),
    );
    const d = await asTenant(app, A, (c) =>
      c.query(`DELETE FROM accounts WHERE tenant_id=$1`, [B]),
    );
    expect(u.rowCount).toBe(0);
    expect(d.rowCount).toBe(0);
    const still = await asTenant(app, B, (c) => c.query('SELECT name FROM accounts'));
    expect(still.rows[0].name).toBe('Cash');
  });

  it('context does not leak across pooled connections', async () => {
    await asTenant(app, A, (c) => c.query('SELECT 1'));
    const r = await asTenant(app, null, (c) => c.query('SELECT * FROM accounts'));
    expect(r.rows).toHaveLength(0);
  });

  it("a child row cannot reference another tenant's parent account", async () => {
    const parentOfB = (await asTenant(app, B, (c) => c.query('SELECT id FROM accounts'))).rows[0]
      .id;
    await expect(
      asTenant(app, A, (c) =>
        c.query(
          `INSERT INTO accounts (id, tenant_id, code, name, type, parent_id) VALUES ($1,$2,'1100','Child','asset',$3)`,
          [randomUUID(), A, parentOfB],
        ),
      ),
    ).rejects.toThrow(/foreign key|violates/);
  });
});

describe('platform role', () => {
  it('can read across tenants but cannot write', async () => {
    const r = await platform.query('SELECT id FROM tenants');
    expect(r.rows.length).toBeGreaterThanOrEqual(2);
    await expect(platform.query(`UPDATE tenants SET name='x'`)).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('RLS coverage (structure)', () => {
  it('every table with tenant_id (and tenants itself) has forced RLS and an isolation policy', async () => {
    const { rows } = await owner.query<{ table_name: string }>(
      `SELECT DISTINCT table_name FROM information_schema.columns
       WHERE table_schema='public' AND column_name='tenant_id'
         AND table_name NOT IN (SELECT relname FROM pg_class WHERE relispartition)
       UNION SELECT 'tenants'`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const { table_name } of rows) {
      const cls = await owner.query(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = $1::regclass`,
        [table_name],
      );
      expect(cls.rows[0], `${table_name} must ENABLE and FORCE RLS`).toEqual({
        relrowsecurity: true,
        relforcerowsecurity: true,
      });
      const pol = await owner.query(
        `SELECT 1 FROM pg_policies WHERE tablename=$1 AND policyname='tenant_isolation' AND roles @> '{barakah_app}'`,
        [table_name],
      );
      expect(pol.rowCount, `${table_name} needs the tenant_isolation policy`).toBe(1);
    }
  });

  it('the app role cannot bypass RLS and does not own tables', async () => {
    const r = await owner.query(
      `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname='barakah_app'`,
    );
    expect(r.rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    const own = await owner.query(
      `SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner='barakah_app'`,
    );
    expect(own.rowCount).toBe(0);
  });
});
