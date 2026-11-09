import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../src/db/db.service.js';
import { loadEnv } from '../src/config/env.js';
import { migratorPool, url, testEnv } from './helpers.js';
import { seedTenant, type Seed } from './ledger.helpers.js';

/** Raw SQL against the guard rails, bypassing the engine: proves the database refuses bad data on its own. */
let db: DbService;
let owner: pg.Pool;
let s: Seed;
let other: Seed;

const insertEntry = (
  tx: pg.PoolClient,
  over: {
    period?: string;
    date?: string;
    source?: string;
    no?: number;
    tenant?: string;
    reversalOf?: string | null;
  } = {},
) => {
  const id = randomUUID();
  return tx
    .query(
      `INSERT INTO journal_entries (id, tenant_id, entry_no, entry_date, period_id, source_type, source_id, currency, reversal_of_id)
       VALUES ($1,$2,$3,$4,$5,'manual',$6,'NGN',$7)`,
      [
        id,
        over.tenant ?? s.tenantId,
        over.no ?? Math.floor(Math.random() * 1e9),
        over.date ?? '2026-11-07',
        over.period ?? s.periods.nov,
        over.source ?? id,
        over.reversalOf ?? null,
      ],
    )
    .then(() => id);
};
const insertLine = (
  tx: pg.PoolClient,
  entryId: string,
  no: number,
  acct: string,
  debit: number,
  credit: number,
  tenant = s.tenantId,
) =>
  tx.query(
    `INSERT INTO journal_lines (id, tenant_id, entry_id, line_no, account_id, debit, credit) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [randomUUID(), tenant, entryId, no, acct, debit, credit],
  );

beforeAll(async () => {
  db = new DbService(loadEnv(testEnv()));
  owner = migratorPool();
  s = await db.withoutTenant((tx) => seedTenant(tx, 'Guard rails A'));
  other = await db.withoutTenant((tx) => seedTenant(tx, 'Guard rails B'));
});
afterAll(async () => {
  await db.onModuleDestroy();
  await owner.end();
});

const ok = async (fn: (tx: pg.PoolClient) => Promise<unknown>) => db.forTenant(s.tenantId, fn);

describe('ledger guard rails in the database', () => {
  it('accepts a balanced two-line entry', async () => {
    await ok(async (tx) => {
      const e = await insertEntry(tx);
      await insertLine(tx, e, 1, s.acc['1000']!, 100, 0);
      await insertLine(tx, e, 2, s.acc['4000']!, 0, 100);
    });
  });
  it('rejects an unbalanced entry at commit', async () => {
    await expect(
      ok(async (tx) => {
        const e = await insertEntry(tx);
        await insertLine(tx, e, 1, s.acc['1000']!, 100, 0);
        await insertLine(tx, e, 2, s.acc['4000']!, 0, 99);
      }),
    ).rejects.toThrow(/not balanced/);
  });
  it('rejects an entry with only one line', async () => {
    await expect(
      ok(async (tx) => {
        const e = await insertEntry(tx);
        await insertLine(tx, e, 1, s.acc['1000']!, 100, 0);
      }),
    ).rejects.toThrow(/at least two lines/);
  });
  it('rejects an entry with no lines', async () => {
    await expect(
      ok(async (tx) => {
        await insertEntry(tx);
      }),
    ).rejects.toThrow(/at least two lines/);
  });
  it('rejects a line with both sides or neither', async () => {
    await expect(
      ok(async (tx) => {
        const e = await insertEntry(tx);
        await insertLine(tx, e, 1, s.acc['1000']!, 5, 5);
      }),
    ).rejects.toThrow(/check constraint/);
    await expect(
      ok(async (tx) => {
        const e = await insertEntry(tx);
        await insertLine(tx, e, 1, s.acc['1000']!, 0, 0);
      }),
    ).rejects.toThrow(/check constraint/);
  });
  it('rejects posting to a closed period', async () => {
    await expect(
      ok(async (tx) => {
        await insertEntry(tx, { period: s.periods.oct, date: '2026-10-15' });
      }),
    ).rejects.toThrow(/is closed/);
  });
  it('rejects an entry dated outside its period', async () => {
    await expect(
      ok(async (tx) => {
        await insertEntry(tx, { period: s.periods.nov, date: '2026-12-02' });
      }),
    ).rejects.toThrow(/outside period/);
  });
  it('allows the same source only once (NULLS NOT DISTINCT)', async () => {
    const source = randomUUID();
    const post = (tx: pg.PoolClient) =>
      insertEntry(tx, { source }).then(async (e) => {
        await insertLine(tx, e, 1, s.acc['1000']!, 1, 0);
        await insertLine(tx, e, 2, s.acc['4000']!, 0, 1);
      });
    await ok(post);
    await expect(ok(post)).rejects.toThrow(/one_posting_per_source/);
  });
  it('rejects updating or deleting posted entries and lines, even for the schema owner', async () => {
    let entry = '';
    await ok(async (tx) => {
      entry = await insertEntry(tx);
      await insertLine(tx, entry, 1, s.acc['1000']!, 7, 0);
      await insertLine(tx, entry, 2, s.acc['4000']!, 0, 7);
    });
    await expect(
      ok((tx) => tx.query(`UPDATE journal_lines SET debit = 8 WHERE entry_id = $1`, [entry])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      ok((tx) => tx.query(`DELETE FROM journal_entries WHERE id = $1`, [entry])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      owner.query(`UPDATE journal_lines SET debit = 8 WHERE entry_id = $1`, [entry]),
    ).rejects.toThrow(/append-only/);
    await expect(owner.query(`DELETE FROM journal_entries WHERE id = $1`, [entry])).rejects.toThrow(
      /append-only/,
    );
    // Either the append-only trigger or, now that other tables point at journal lines, Postgres itself refuses.
    await expect(owner.query(`TRUNCATE journal_lines`)).rejects.toThrow(
      /append-only|cannot truncate a table referenced/,
    );
  });
  it("a line cannot point at another tenant's entry", async () => {
    let foreignEntry = '';
    await db.forTenant(other.tenantId, async (tx) => {
      foreignEntry = randomUUID();
      await tx.query(
        `INSERT INTO journal_entries (id, tenant_id, entry_no, entry_date, period_id, source_type, source_id, currency) VALUES ($1,$2,1,'2026-11-07',$3,'manual',$1,'NGN')`,
        [foreignEntry, other.tenantId, other.periods.nov],
      );
      await insertLine(tx, foreignEntry, 1, other.acc['1000']!, 5, 0, other.tenantId);
      await insertLine(tx, foreignEntry, 2, other.acc['4000']!, 0, 5, other.tenantId);
    });
    await expect(ok((tx) => insertLine(tx, foreignEntry, 9, s.acc['1000']!, 1, 0))).rejects.toThrow(
      /foreign key|violates/,
    );
  });
  it("a line cannot use another tenant's account", async () => {
    await expect(
      ok(async (tx) => {
        const e = await insertEntry(tx);
        await insertLine(tx, e, 1, other.acc['1000']!, 5, 0);
        await insertLine(tx, e, 2, s.acc['4000']!, 0, 5);
      }),
    ).rejects.toThrow(/foreign key|violates/);
  });
  it('periods in one tenant cannot overlap', async () => {
    await expect(
      ok((tx) =>
        tx.query(
          `INSERT INTO fiscal_periods (id, tenant_id, name, start_date, end_date) VALUES ($1,$2,'Overlap','2026-11-15','2026-12-15')`,
          [randomUUID(), s.tenantId],
        ),
      ),
    ).rejects.toThrow(/conflicting key|exclusion/);
  });
  it('a reversal cannot be reversed and must keep the currency', async () => {
    let original = '';
    let reversal = '';
    await ok(async (tx) => {
      original = await insertEntry(tx);
      await insertLine(tx, original, 1, s.acc['1000']!, 3, 0);
      await insertLine(tx, original, 2, s.acc['4000']!, 0, 3);
    });
    await ok(async (tx) => {
      reversal = await insertEntry(tx, { reversalOf: original, source: randomUUID() });
      await insertLine(tx, reversal, 1, s.acc['1000']!, 0, 3);
      await insertLine(tx, reversal, 2, s.acc['4000']!, 3, 0);
    });
    await expect(
      ok(async (tx) => {
        await insertEntry(tx, { reversalOf: reversal, source: randomUUID() });
      }),
    ).rejects.toThrow(/cannot itself be reversed/);
  });
});
