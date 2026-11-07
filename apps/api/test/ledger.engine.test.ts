import { randomUUID } from 'node:crypto';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PostingRequest } from '../src/core/ledger/domain/posting.js';
import { PostingEngine } from '../src/core/ledger/posting.engine.js';
import { trialBalance, verifyPeriodBalances } from '../src/core/ledger/ledger.queries.js';
import { DbService } from '../src/db/db.service.js';
import { loadEnv } from '../src/config/env.js';
import { url } from './helpers.js';
import { sale, seedTenant, type Seed } from './ledger.helpers.js';

let db: DbService;
const engine = new PostingEngine();
let s: Seed;

beforeAll(async () => {
  db = new DbService(
    loadEnv({ DATABASE_APP_URL: url('barakah_app', 'app_dev') } as NodeJS.ProcessEnv),
  );
  s = await db.withoutTenant((tx) => seedTenant(tx, 'Engine tests'));
});
afterAll(async () => {
  await db.onModuleDestroy();
});

const post = (req: PostingRequest, seed = s) =>
  db.forTenant(seed.tenantId, (tx) => engine.post(tx, seed.tenantId, req));
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? (e as Error).message;
  }
  return 'NO_ERROR';
};

describe('posting', () => {
  it('posts a balanced sale using account mappings and numbers entries from 1', async () => {
    const fresh = await db.withoutTenant((tx) => seedTenant(tx));
    const a = await post(sale(), fresh);
    const b = await post(sale(), fresh);
    expect([a.entryNo, b.entryNo]).toEqual([1, 2]);
    expect(a.replayed).toBe(false);
    const tb = await db.forTenant(fresh.tenantId, (tx) =>
      trialBalance(tx, fresh.tenantId, '2026-11-01', '2026-11-30'),
    );
    expect(tb.totalDebit).toBe(21_500n);
    expect(tb.totalCredit).toBe(21_500n);
    expect(tb.rows.map((r) => r.code)).toEqual(['1200', '2300', '4000']);
  });

  it('is idempotent: the same source event returns the same entry and posts nothing twice', async () => {
    const req = sale({ amount: 5_350n });
    const first = await post(req);
    const again = await post(req);
    expect(again).toMatchObject({ id: first.id, entryNo: first.entryNo, replayed: true });
    const n = await db.forTenant(s.tenantId, (tx) =>
      tx.query(`SELECT count(*)::int AS n FROM journal_entries WHERE source_id=$1`, [req.sourceId]),
    );
    expect(n.rows[0].n).toBe(1);
  });

  it('ten identical concurrent posts create exactly one entry and burn no extra numbers', async () => {
    const fresh = await db.withoutTenant((tx) => seedTenant(tx));
    const req = sale();
    const results = await Promise.all(Array.from({ length: 10 }, () => post(req, fresh)));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    const next = await post(sale(), fresh);
    expect(next.entryNo).toBe(2); // no gap
    expect(
      await db.forTenant(fresh.tenantId, (tx) => verifyPeriodBalances(tx, fresh.tenantId)),
    ).toEqual([]);
  });

  it('concurrent different posts get unique, gap-free numbers', async () => {
    const fresh = await db.withoutTenant((tx) => seedTenant(tx));
    const rs = await Promise.all(Array.from({ length: 25 }, () => post(sale(), fresh)));
    expect(rs.map((r) => r.entryNo).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 25 }, (_, i) => i + 1),
    );
  });

  it('a rolled-back transaction does not consume an entry number', async () => {
    const fresh = await db.withoutTenant((tx) => seedTenant(tx));
    await post(sale(), fresh);
    await expect(
      db.forTenant(fresh.tenantId, async (tx) => {
        await engine.post(tx, fresh.tenantId, sale());
        throw new Error('document save failed');
      }),
    ).rejects.toThrow('document save failed');
    expect((await post(sale(), fresh)).entryNo).toBe(2);
  });

  it.each([
    ['a closed period', { entryDate: '2026-10-15' }, 'PERIOD_CLOSED'],
    ['a date with no period', { entryDate: '2027-03-01' }, 'PERIOD_NOT_FOUND'],
  ])('rejects %s', async (_n, over, code) => {
    expect(await codeOf(post(sale(over)))).toBe(code);
  });

  it('rejects unknown, unmapped and inactive accounts', async () => {
    const mk = (line: object) =>
      ({ ...sale(), lines: [{ accountCode: '1000', debit: 10n }, line] }) as ReturnType<
        typeof sale
      >;
    expect(await codeOf(post(mk({ accountCode: '7777', credit: 10n })))).toBe('ACCOUNT_NOT_FOUND');
    expect(await codeOf(post(mk({ accountKey: 'NOPE', credit: 10n })))).toBe('ACCOUNT_NOT_MAPPED');
    expect(await codeOf(post(mk({ accountCode: '9999', credit: 10n })))).toBe('ACCOUNT_INACTIVE');
  });

  it('rejects an unbalanced request before touching the database', async () => {
    expect(
      await codeOf(
        post({
          ...sale(),
          lines: [
            { accountCode: '1000', debit: 10n },
            { accountCode: '4000', credit: 9n },
          ],
        }),
      ),
    ).toBe('UNBALANCED_ENTRY');
  });

  it("cannot use another tenant's accounts", async () => {
    const stranger = await db.withoutTenant((tx) => seedTenant(tx));
    // The stranger's tenant context with this tenant's account CODES resolves to the stranger's own accounts, never ours.
    const posted = await post(
      {
        ...sale(),
        lines: [
          { accountCode: '1000', debit: 10n },
          { accountCode: '4000', credit: 10n },
        ],
      },
      stranger,
    );
    const lines = await db.forTenant(stranger.tenantId, (tx) =>
      tx.query(`SELECT account_id FROM journal_lines WHERE entry_id=$1`, [posted.id]),
    );
    expect(
      lines.rows.map((r) => r.account_id).every((id) => Object.values(stranger.acc).includes(id)),
    ).toBe(true);
    const visible = await db.forTenant(s.tenantId, (tx) =>
      tx.query(`SELECT 1 FROM journal_entries WHERE id=$1`, [posted.id]),
    );
    expect(visible.rowCount).toBe(0);
  });
});

describe('reversal', () => {
  it('posts a mirror entry that nets the original to zero', async () => {
    const fresh = await db.withoutTenant((tx) => seedTenant(tx));
    const original = await post(sale({ amount: 8_025n }), fresh);
    const rev = await db.forTenant(fresh.tenantId, (tx) =>
      engine.reverse(tx, fresh.tenantId, original.id, {
        entryDate: '2026-11-09',
        memo: 'Customer returned goods',
      }),
    );
    expect(rev.entryNo).toBe(2);
    const tb = await db.forTenant(fresh.tenantId, (tx) =>
      trialBalance(tx, fresh.tenantId, '2026-11-01', '2026-11-30'),
    );
    for (const r of tb.rows) expect(r.debit).toBe(r.credit); // every account nets to zero
    expect(tb.totalDebit).toBe(16_050n);
    expect(
      await db.forTenant(fresh.tenantId, (tx) => verifyPeriodBalances(tx, fresh.tenantId)),
    ).toEqual([]);
  });

  it('allows only one reversal per entry, and never a reversal of a reversal', async () => {
    const fresh = await db.withoutTenant((tx) => seedTenant(tx));
    const original = await post(sale(), fresh);
    const rev = await db.forTenant(fresh.tenantId, (tx) =>
      engine.reverse(tx, fresh.tenantId, original.id, { entryDate: '2026-11-09' }),
    );
    expect(
      await codeOf(
        db.forTenant(fresh.tenantId, (tx) =>
          engine.reverse(tx, fresh.tenantId, original.id, { entryDate: '2026-11-10' }),
        ),
      ),
    ).toBe('ALREADY_REVERSED');
    expect(
      await codeOf(
        db.forTenant(fresh.tenantId, (tx) =>
          engine.reverse(tx, fresh.tenantId, rev.id, { entryDate: '2026-11-10' }),
        ),
      ),
    ).toBe('CANNOT_REVERSE_REVERSAL');
  });

  it('two concurrent reversals produce one mirror', async () => {
    const fresh = await db.withoutTenant((tx) => seedTenant(tx));
    const original = await post(sale(), fresh);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        db.forTenant(fresh.tenantId, (tx) =>
          engine.reverse(tx, fresh.tenantId, original.id, { entryDate: '2026-11-09' }),
        ),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const n = await db.forTenant(fresh.tenantId, (tx) =>
      tx.query(`SELECT count(*)::int AS n FROM journal_entries WHERE reversal_of_id=$1`, [
        original.id,
      ]),
    );
    expect(n.rows[0].n).toBe(1);
  });

  it('cannot reverse into a closed period', async () => {
    const fresh = await db.withoutTenant((tx) => seedTenant(tx));
    const original = await post(sale(), fresh);
    expect(
      await codeOf(
        db.forTenant(fresh.tenantId, (tx) =>
          engine.reverse(tx, fresh.tenantId, original.id, { entryDate: '2026-10-20' }),
        ),
      ),
    ).toBe('PERIOD_CLOSED');
  });

  it('reports a missing entry', async () => {
    expect(
      await codeOf(
        db.forTenant(s.tenantId, (tx) =>
          engine.reverse(tx, s.tenantId, randomUUID(), { entryDate: '2026-11-09' }),
        ),
      ),
    ).toBe('ENTRY_NOT_FOUND');
  });
});

describe('ledger invariants (random postings)', () => {
  it('after any mix of postings and reversals: debits equal credits, running totals match the lines, numbers have no gaps', async () => {
    const accounts = ['1000', '1200', '2300', '4000', '5000'];
    const entry = fc.record({
      pairs: fc.array(
        fc.tuple(
          fc.constantFrom(...accounts),
          fc.constantFrom(...accounts),
          fc.bigInt({ min: 1n, max: 10n ** 12n }),
        ),
        { minLength: 1, maxLength: 4 },
      ),
      day: fc.integer({ min: 1, max: 28 }),
      reverse: fc.boolean(),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(entry, { minLength: 1, maxLength: 6 }), async (entries) => {
        const fresh = await db.withoutTenant((tx) => seedTenant(tx));
        let posted = 0;
        for (const e of entries) {
          const lines = e.pairs.flatMap(([dr, cr, amt]) => [
            { accountCode: dr, debit: amt },
            { accountCode: cr, credit: amt },
          ]);
          const date = `2026-11-${String(e.day).padStart(2, '0')}`;
          const p = await db.forTenant(fresh.tenantId, (tx) =>
            engine.post(tx, fresh.tenantId, {
              entryDate: date,
              sourceType: 'manual',
              sourceId: randomUUID(),
              currency: 'NGN',
              lines,
            }),
          );
          posted++;
          if (e.reverse) {
            await db.forTenant(fresh.tenantId, (tx) =>
              engine.reverse(tx, fresh.tenantId, p.id, { entryDate: '2026-11-29' }),
            );
            posted++;
          }
        }
        const tb = await db.forTenant(fresh.tenantId, (tx) =>
          trialBalance(tx, fresh.tenantId, '2026-01-01', '2026-12-31'),
        );
        expect(tb.totalDebit).toBe(tb.totalCredit);
        expect(
          await db.forTenant(fresh.tenantId, (tx) => verifyPeriodBalances(tx, fresh.tenantId)),
        ).toEqual([]);
        const nums = await db.forTenant(fresh.tenantId, (tx) =>
          tx.query(`SELECT entry_no FROM journal_entries ORDER BY entry_no`),
        );
        expect(nums.rows.map((r) => Number(r.entry_no))).toEqual(
          Array.from({ length: posted }, (_, i) => i + 1),
        );
      }),
      { numRuns: 25 },
    );
  }, 60000);
});
