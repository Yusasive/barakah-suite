import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type AccountTotals,
  type AccountType,
  balanceSheet,
  fiscalYearStart,
  natural,
  profitAndLoss,
  runningLedger,
  trialBalance,
  vatPosition,
} from '../src/reports/statements.logic.js';

const acct = (
  code: string,
  type: AccountType,
  debit: number,
  credit: number,
  name = code,
): AccountTotals => ({
  id: code,
  code,
  name,
  type,
  subtype: 'general',
  debit: BigInt(debit),
  credit: BigInt(credit),
});

describe('trial balance', () => {
  it('puts each net balance in one column, sorted by code, and leaves out empty accounts', () => {
    const tb = trialBalance([
      acct('4000', 'income', 0, 500),
      acct('1100', 'asset', 800, 300),
      acct('2100', 'liability', 0, 0),
      acct('5000', 'expense', 200, 0),
      acct('3000', 'equity', 0, 200),
    ]);
    expect(tb.lines.map((l) => [l.code, l.debit, l.credit])).toEqual([
      ['1100', 500n, 0n],
      ['3000', 0n, 200n],
      ['4000', 0n, 500n],
      ['5000', 200n, 0n],
    ]);
    expect(tb).toMatchObject({ totalDebit: 700n, totalCredit: 700n, balanced: true });
  });
  it('says so when it does not balance', () => {
    expect(trialBalance([acct('1100', 'asset', 100, 0)]).balanced).toBe(false);
  });
});

describe('profit and loss', () => {
  it('is income less expenses, with contra accounts reducing their section', () => {
    const pl = profitAndLoss([
      acct('4000', 'income', 0, 1000),
      acct('4100', 'income', 50, 0, 'Sales returns'),
      acct('5000', 'expense', 300, 0),
      acct('5100', 'expense', 0, 20, 'Refund'),
    ]);
    expect(pl.income.total).toBe(950n - 0n); // 1000 - 50
    expect(pl.expenses.total).toBe(280n);
    expect(pl.netProfit).toBe(670n);
    expect(pl.income.lines.map((l) => l.amount)).toEqual([1000n, -50n]);
  });
  it('shows a loss as a negative', () => {
    expect(profitAndLoss([acct('5000', 'expense', 100, 0)]).netProfit).toBe(-100n);
  });
});

describe('balance sheet', () => {
  it('carries unclosed profit as earnings to date, and balances when the ledger does', () => {
    const bs = balanceSheet([
      acct('1100', 'asset', 1600, 400),
      acct('3000', 'equity', 0, 1000),
      acct('4000', 'income', 0, 600),
      acct('5000', 'expense', 400, 0),
    ]);
    expect(bs).toMatchObject({
      assets: { total: 1200n },
      earnings: 200n,
      totalEquity: 1200n,
      balanced: true,
    });
  });
  it('property: any set of balanced entries gives a balanced trial balance AND a balanced balance sheet', () => {
    const types: AccountType[] = ['asset', 'liability', 'equity', 'income', 'expense'];
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.integer({ min: 0, max: 4 }),
            fc.integer({ min: 0, max: 4 }),
            fc.integer({ min: 1, max: 1_000_000_000 }),
          ),
          { minLength: 1, maxLength: 40 },
        ),
        (entries) => {
          // each entry debits one account and credits another by the same amount: a balanced ledger by construction
          const t = new Map<number, { d: bigint; c: bigint }>();
          for (const [dr, cr, amt] of entries) {
            const a = t.get(dr) ?? { d: 0n, c: 0n };
            a.d += BigInt(amt);
            t.set(dr, a);
            const b = t.get(cr) ?? { d: 0n, c: 0n };
            b.c += BigInt(amt);
            t.set(cr, b);
          }
          const rows = [...t.entries()].map(([i, v]) => ({
            id: `a${i}`,
            code: `${1000 + i}`,
            name: `A${i}`,
            type: types[i]!,
            subtype: 'general',
            debit: v.d,
            credit: v.c,
          }));
          expect(trialBalance(rows).balanced).toBe(true);
          expect(balanceSheet(rows).balanced).toBe(true);
          const pl = profitAndLoss(rows);
          expect(balanceSheet(rows).earnings).toBe(pl.netProfit);
        },
      ),
    );
  });
});

describe('vat', () => {
  it('is output less input; negative means refundable', () => {
    expect(vatPosition(750n, 200n).netPayable).toBe(550n);
    expect(vatPosition(100n, 400n).netPayable).toBe(-300n);
  });
});

describe('ledger and dates', () => {
  it('runs a balance in the natural direction of the account', () => {
    expect(
      runningLedger('asset', 100n, [
        { debit: 50n, credit: 0n },
        { debit: 0n, credit: 30n },
      ]),
    ).toEqual({ balances: [150n, 120n], closing: 120n });
    expect(
      runningLedger('liability', 100n, [
        { debit: 0n, credit: 50n },
        { debit: 30n, credit: 0n },
      ]),
    ).toEqual({ balances: [150n, 120n], closing: 120n });
  });
  it('natural balance follows the type', () => {
    expect(natural(acct('x', 'income', 10, 90))).toBe(80n);
    expect(natural(acct('x', 'expense', 90, 10))).toBe(80n);
  });
  it('finds the start of the fiscal year, including years that do not start in January', () => {
    expect(fiscalYearStart('2026-11-09', 1)).toBe('2026-01-01');
    expect(fiscalYearStart('2026-11-09', 4)).toBe('2026-04-01');
    expect(fiscalYearStart('2026-02-10', 4)).toBe('2025-04-01');
    expect(fiscalYearStart('2026-04-01', 4)).toBe('2026-04-01');
  });
});
