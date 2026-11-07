import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostingEngine } from '../src/core/ledger/posting.engine.js';
import { trialBalance } from '../src/core/ledger/ledger.queries.js';
import { DbService } from '../src/db/db.service.js';
import { loadEnv } from '../src/config/env.js';
import {
  DEFAULT_CHART,
  DEFAULT_MAPPINGS,
  DEFAULT_ROLES,
} from '../src/platform/provisioning/default-chart.js';
import {
  fiscalPeriods,
  ProvisioningService,
} from '../src/platform/provisioning/provisioning.service.js';
import { url, testEnv } from './helpers.js';

let db: DbService;
const svc = new ProvisioningService();
const TODAY = new Date('2026-11-07T10:00:00Z');

async function signUp(
  name: string,
  over: Partial<Parameters<ProvisioningService['provision']>[1]> = {},
) {
  const userId = randomUUID();
  const tenantId = randomUUID();
  await db.run({ tenantId, userId }, async (tx) => {
    await tx.query(`INSERT INTO users (id,email,password_hash) VALUES ($1,$2,'x')`, [
      userId,
      `${userId}@example.ng`,
    ]);
    await svc.provision(tx, {
      tenantId,
      ownerUserId: userId,
      businessName: name,
      email: `${userId}@example.ng`,
      today: TODAY,
      planKey: 'growth-standard',
      ...over,
    });
  });
  return { userId, tenantId };
}

beforeAll(() => {
  db = new DbService(loadEnv(testEnv()));
});
afterAll(async () => {
  await db.onModuleDestroy();
});

describe('fiscal periods', () => {
  it('calendar year containing today, 12 contiguous months', () => {
    const p = fiscalPeriods(TODAY, 1);
    expect(p).toHaveLength(12);
    expect(p[0]).toEqual({ name: 'January 2026', start: '2026-01-01', end: '2026-01-31' });
    expect(p[1]!.end).toBe('2026-02-28');
    expect(p[11]).toEqual({ name: 'December 2026', start: '2026-12-01', end: '2026-12-31' });
    p.slice(1).forEach((x, i) =>
      expect(Date.parse(x.start) - Date.parse(p[i]!.end)).toBe(86_400_000),
    );
  });
  it('a year starting in April: November 2026 falls in April 2026 to March 2027', () => {
    const p = fiscalPeriods(TODAY, 4);
    expect([p[0]!.start, p[11]!.end]).toEqual(['2026-04-01', '2027-03-31']);
  });
  it('early in the year, a late-starting fiscal year began the previous calendar year', () => {
    const p = fiscalPeriods(new Date('2026-02-10T00:00:00Z'), 7);
    expect([p[0]!.start, p[11]!.end]).toEqual(['2025-07-01', '2026-06-30']);
  });
  it('handles leap years', () => {
    expect(fiscalPeriods(new Date('2028-05-01T00:00:00Z'), 1)[1]!.end).toBe('2028-02-29');
  });
});

describe('default chart', () => {
  it('has unique codes and every parent and mapping exists', () => {
    const codes = DEFAULT_CHART.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    DEFAULT_CHART.forEach((a) => a.parent && expect(codes).toContain(a.parent));
    Object.values(DEFAULT_MAPPINGS).forEach((c) => expect(codes).toContain(c));
  });
  it('follows one numbering pattern per account type', () => {
    const lead = { asset: '1', liability: '2', equity: '3', income: '4' } as const;
    for (const a of DEFAULT_CHART) {
      if (a.type === 'expense') expect(['5', '6']).toContain(a.code[0]);
      else expect(a.code[0]).toBe(lead[a.type]);
    }
  });
  it('contains every Islamic account the PRD lists, as system accounts', () => {
    const names = [
      'Murabaha receivables',
      'Ijarah receivables',
      'Zakah payable',
      'Waqf fund',
      'Sadaqah fund',
      'Qard hasan fund',
      'Musharakah income',
      'Mudarabah income',
      'Takaful contributions',
      'Non-Sharia-compliant income',
      'Purification account',
      'Zakah distribution',
      'Charity distribution',
    ];
    for (const n of names) expect(DEFAULT_CHART.find((a) => a.name === n)?.system, n).toBe(true);
  });
});

describe('provisioning a company', () => {
  it('creates everything in one go and gives the owner the Owner role', async () => {
    const { tenantId, userId } = await signUp('Al-Amin Stores');
    const q = (sql: string) => db.forTenant(tenantId, (tx) => tx.query(sql));
    expect((await q('SELECT count(*)::int n FROM roles')).rows[0].n).toBe(DEFAULT_ROLES.length);
    expect((await q('SELECT count(*)::int n FROM accounts')).rows[0].n).toBe(DEFAULT_CHART.length);
    expect((await q('SELECT count(*)::int n FROM account_mappings')).rows[0].n).toBe(
      Object.keys(DEFAULT_MAPPINGS).length,
    );
    expect((await q('SELECT count(*)::int n FROM fiscal_periods')).rows[0].n).toBe(12);
    expect((await q('SELECT count(*)::int n FROM document_sequences')).rows[0].n).toBe(8);
    expect((await q('SELECT negative_stock_policy p FROM tenant_settings')).rows[0].p).toBe(
      'block',
    );
    const m = await q(
      `SELECT r.key, tu.user_id FROM tenant_users tu JOIN roles r ON r.tenant_id=tu.tenant_id AND r.id=tu.role_id`,
    );
    expect(m.rows).toEqual([{ key: 'owner', user_id: userId }]);
    const t = await q('SELECT plan_key, trial_ends_at FROM tenants');
    expect(t.rows[0].plan_key).toBe('growth-standard');
    expect(new Date(t.rows[0].trial_ends_at).toISOString()).toBe('2026-11-21T10:00:00.000Z');
  });
  it('is all-or-nothing: a failure leaves no half-created company', async () => {
    const userId = randomUUID(),
      tenantId = randomUUID();
    await expect(
      db.run({ tenantId, userId }, async (tx) => {
        await tx.query(`INSERT INTO users (id,email,password_hash) VALUES ($1,$2,'x')`, [
          userId,
          `${userId}@example.ng`,
        ]);
        await svc.provision(tx, {
          tenantId,
          ownerUserId: userId,
          businessName: 'Doomed',
          planKey: 'growth-standard',
          email: 'd@example.ng',
          today: TODAY,
          fiscalYearStartMonth: 13,
        });
      }),
    ).rejects.toThrow();
    expect((await db.run({ tenantId }, (tx) => tx.query('SELECT 1 FROM tenants'))).rowCount).toBe(
      0,
    );
    expect((await db.run({ userId }, (tx) => tx.query('SELECT 1 FROM users'))).rowCount).toBe(0);
  });
  it('two companies never share data', async () => {
    const a = await signUp('Company A');
    const b = await signUp('Company B');
    const ids = (t: string) =>
      db
        .forTenant(t, (tx) => tx.query('SELECT id FROM accounts'))
        .then((r) => r.rows.map((x) => x.id));
    const [ia, ib] = await Promise.all([ids(a.tenantId), ids(b.tenantId)]);
    expect(ia.some((x) => ib.includes(x))).toBe(false);
  });
});

describe('a freshly provisioned company can keep books straight away', () => {
  it('posts a sale with cost of goods sold using only the default mappings', async () => {
    const { tenantId } = await signUp('Books Ltd');
    const engine = new PostingEngine();
    const posted = await db.forTenant(tenantId, (tx) =>
      engine.post(tx, tenantId, {
        entryDate: '2026-11-07',
        sourceType: 'sales_invoice',
        sourceId: randomUUID(),
        currency: 'NGN',
        lines: [
          { accountKey: 'AR_CONTROL', debit: 107_500n },
          { accountKey: 'SALES_REVENUE', credit: 100_000n },
          { accountKey: 'VAT_OUTPUT', credit: 7_500n },
          { accountKey: 'COGS', debit: 60_000n },
          { accountKey: 'INVENTORY', credit: 60_000n },
        ],
      }),
    );
    expect(posted.entryNo).toBe(1);
    const tb = await db.forTenant(tenantId, (tx) =>
      trialBalance(tx, tenantId, '2026-01-01', '2026-12-31'),
    );
    expect(tb.totalDebit).toBe(167_500n);
    expect(tb.totalDebit).toBe(tb.totalCredit);
  });
  it('refuses to post to a heading account', async () => {
    const { tenantId } = await signUp('Headings Ltd');
    const engine = new PostingEngine();
    await expect(
      db.forTenant(tenantId, (tx) =>
        engine.post(tx, tenantId, {
          entryDate: '2026-11-07',
          sourceType: 'manual',
          sourceId: randomUUID(),
          currency: 'NGN',
          lines: [
            { accountCode: '1000', debit: 5n },
            { accountCode: '4000', credit: 5n },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: 'ACCOUNT_IS_HEADER' });
  });
});
