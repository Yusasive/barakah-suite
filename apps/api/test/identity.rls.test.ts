import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { DbService } from '../src/db/db.service.js';
import { url, testEnv } from './helpers.js';

/** Proves the new identity tables expose no more than they should, directly against the database. */
let db: DbService;
const U1 = randomUUID(),
  U2 = randomUUID(),
  T1 = randomUUID(),
  T2 = randomUUID();

beforeAll(async () => {
  db = new DbService(loadEnv(testEnv()));
  for (const [uid, email] of [
    [U1, 'one@example.ng'],
    [U2, 'two@example.ng'],
  ] as const) {
    await db.run({ userId: uid }, (tx) =>
      tx.query(`INSERT INTO users (id,email,password_hash) VALUES ($1,$2,'x')`, [uid, email]),
    );
  }
  for (const [tid, uid] of [
    [T1, U1],
    [T2, U2],
  ] as const) {
    await db.run({ tenantId: tid, userId: uid }, async (tx) => {
      await tx.query(`INSERT INTO tenants (id,name) VALUES ($1,'Co')`, [tid]);
      await tx.query(`INSERT INTO tenant_users (id,tenant_id,user_id) VALUES ($1,$2,$3)`, [
        randomUUID(),
        tid,
        uid,
      ]);
    });
  }
});
afterAll(async () => {
  await db.onModuleDestroy();
});

describe('users table', () => {
  it('shows nothing with no identity', async () => {
    expect((await db.withoutTenant((tx) => tx.query('SELECT id FROM users'))).rowCount).toBe(0);
  });
  it('a person sees only their own row', async () => {
    const r = await db.forUser(U1, (tx) => tx.query('SELECT id FROM users'));
    expect(r.rows.map((x) => x.id)).toEqual([U1]);
  });
  it('sign-in lookup exposes exactly the matching row, case-insensitively', async () => {
    const r = await db.forSignIn('ONE@Example.NG', (tx) => tx.query('SELECT id FROM users'));
    expect(r.rows.map((x) => x.id)).toEqual([U1]);
    expect(
      (await db.forSignIn('nobody@example.ng', (tx) => tx.query('SELECT id FROM users'))).rowCount,
    ).toBe(0);
  });
  it('colleagues in the same company are readable, other companies are not', async () => {
    const colleague = randomUUID();
    await db.run({ userId: colleague }, (tx) =>
      tx.query(
        `INSERT INTO users (id,email,password_hash) VALUES ($1,'colleague@example.ng','x')`,
        [colleague],
      ),
    );
    await db.forTenant(T1, (tx) =>
      tx.query(`INSERT INTO tenant_users (id,tenant_id,user_id) VALUES ($1,$2,$3)`, [
        randomUUID(),
        T1,
        colleague,
      ]),
    );
    const seen = (await db.forTenant(T1, (tx) => tx.query('SELECT id FROM users'))).rows
      .map((x) => x.id)
      .sort();
    expect(seen).toEqual([U1, colleague].sort());
    expect(seen).not.toContain(U2);
  });
  it("cannot update or insert another person's row", async () => {
    await expect(
      db.forUser(U1, (tx) =>
        tx.query(`INSERT INTO users (id,email,password_hash) VALUES ($1,'evil@example.ng','x')`, [
          randomUUID(),
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
    const upd = await db.forUser(U1, (tx) =>
      tx.query(`UPDATE users SET name='hacked' WHERE id=$1`, [U2]),
    );
    expect(upd.rowCount).toBe(0);
  });
});

describe('memberships and companies', () => {
  it("a person lists their own memberships and companies, but not others'", async () => {
    const m = await db.forUser(U1, (tx) => tx.query('SELECT tenant_id FROM tenant_users'));
    expect(m.rows.map((x) => x.tenant_id)).toEqual([T1]);
    const t = await db.forUser(U1, (tx) => tx.query('SELECT id FROM tenants'));
    expect(t.rows.map((x) => x.id)).toEqual([T1]);
  });
  it('a person identity alone cannot write company data', async () => {
    await expect(
      db.forUser(U1, (tx) =>
        tx.query(`INSERT INTO tenant_users (id,tenant_id,user_id) VALUES ($1,$2,$3)`, [
          randomUUID(),
          T1,
          U1,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      db.forUser(U1, (tx) =>
        tx.query(
          `INSERT INTO accounts (id,tenant_id,code,name,type) VALUES ($1,$2,'1','x','asset')`,
          [randomUUID(), T1],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });
  it("inside a company, a person's memberships in other companies are invisible", async () => {
    const T3 = randomUUID();
    await db.run({ tenantId: T3, userId: U1 }, async (tx) => {
      await tx.query(`INSERT INTO tenants (id,name) VALUES ($1,'Third Co')`, [T3]);
      await tx.query(`INSERT INTO tenant_users (id,tenant_id,user_id) VALUES ($1,$2,$3)`, [
        randomUUID(),
        T3,
        U1,
      ]);
    });
    // With no company chosen, U1 sees both of their own memberships...
    const all = await db.forUser(U1, (tx) => tx.query('SELECT tenant_id FROM tenant_users'));
    expect(all.rows.map((x) => x.tenant_id).sort()).toEqual([T1, T3].sort());
    // ...but inside T1, even with their user id set, only T1 is visible. This is what stops an owner of one company
    // being mistaken for an owner of another.
    const inT1 = await db.forTenant(T1, (tx) => tx.query('SELECT tenant_id FROM tenant_users'), {
      userId: U1,
    });
    expect(new Set(inT1.rows.map((x) => x.tenant_id))).toEqual(new Set([T1]));
    expect(
      (await db.forTenant(T1, (tx) => tx.query('SELECT id FROM tenants'), { userId: U1 })).rows.map(
        (x) => x.id,
      ),
    ).toEqual([T1]);
  });
  it('scope does not leak between pooled connections', async () => {
    await db.forUser(U1, (tx) => tx.query('SELECT 1'));
    expect((await db.withoutTenant((tx) => tx.query('SELECT id FROM users'))).rowCount).toBe(0);
  });
});
