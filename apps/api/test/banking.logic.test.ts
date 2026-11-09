import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  autoMatch,
  candidates,
  fingerprints,
  parseCsv,
  parseDate,
  parseMoney,
  readStatement,
  reconciliationDifference,
} from '../src/accounting/banking.logic.js';

describe('amounts', () => {
  it('reads what banks print, in kobo, exactly', () => {
    const cases: Array<[string, bigint | null]> = [
      ['1,234.50', 123_450n],
      ['₦1,234.5', 123_450n],
      ['NGN 1,000', 100_000n],
      ['(500.00)', -50_000n],
      ['500.00 DR', -50_000n],
      ['500.00 CR', 50_000n],
      ['-1,000.10', -100_010n],
      ['+7', 700n],
      ['0.05', 5n],
      ['1234567.89', 123_456_789n],
      ['', null],
      ['   ', null],
    ];
    for (const [raw, want] of cases) expect(parseMoney(raw), raw).toBe(want);
  });
  it('refuses what is not an amount rather than guessing', () => {
    for (const bad of ['abc', '1.234', '12,34.00', '1,2', '--5', '5..0', '1e5', '12.345,00'])
      expect(() => parseMoney(bad), bad).toThrow();
  });
  it('property: any whole-kobo amount survives printing with commas', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 99_999_999_999 }), (k) => {
        const naira = Math.floor(k / 100)
          .toString()
          .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        expect(parseMoney(`${naira}.${String(k % 100).padStart(2, '0')}`)).toBe(BigInt(k));
      }),
    );
  });
});

describe('dates', () => {
  it('reads the formats Nigerian banks use, day first', () => {
    for (const [raw, want] of [
      ['2026-11-05', '2026-11-05'],
      ['05/11/2026', '2026-11-05'],
      ['5-11-26', '2026-11-05'],
      ['5.11.2026', '2026-11-05'],
      ['05-Nov-2026', '2026-11-05'],
      ['5 November 2026', '2026-11-05'],
      ['05/11/2026 14:32:10', '2026-11-05'],
      ['29/02/2028', '2028-02-29'],
    ])
      expect(parseDate(raw!), raw).toBe(want);
    expect(parseDate('03/04/2026', 'mdy')).toBe('2026-03-04');
    expect(parseDate('03/04/2026')).toBe('2026-04-03');
  });
  it('refuses dates that do not exist', () => {
    for (const bad of ['31/04/2026', '29/02/2027', '2026-13-01', 'yesterday', '05/Foo/2026', ''])
      expect(() => parseDate(bad), bad).toThrow();
  });
});

describe('csv', () => {
  it('handles quotes, commas inside them, doubled quotes, CRLF, a BOM and other separators', () => {
    expect(parseCsv(String.fromCodePoint(0xfeff) + 'a,b,c\r\n"x, y","say ""hi""",3\r\n')).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'say "hi"', '3'],
    ]);
    expect(parseCsv('a;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a,b\n\n\n1,2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(() => parseCsv('a,b\n"open,1')).toThrow(/quote/);
  });
});

describe('reading a statement', () => {
  it('finds the header among bank preamble, and reads debit and credit columns', () => {
    const csv = [
      'Account: 0123456789,,,,',
      'Date,Narration,Reference,Debit,Credit,Balance',
      '05/11/2026,POS 123 Lekki,TRX1,"1,500.00",,"98,500.00"',
      '06/11/2026,Transfer from Ada,TRX2,,"20,000.00","118,500.00"',
      ',Total,,"1,500.00","20,000.00",',
    ].join('\n');
    const r = readStatement(parseCsv(csv));
    expect(r.problems).toEqual([]);
    expect(r.rows.map((x) => [x.date, x.amount, x.balance, x.reference])).toEqual([
      ['2026-11-05', -150_000n, 9_850_000n, 'TRX1'],
      ['2026-11-06', 2_000_000n, 11_850_000n, 'TRX2'],
    ]);
  });
  it('reads a single signed Amount column', () => {
    const r = readStatement(
      parseCsv(
        'Transaction Date,Description,Amount\n2026-11-05,Charge,-52.50\n2026-11-05,Deposit,300',
      ),
    );
    expect(r.rows.map((x) => x.amount)).toEqual([-5250n, 30_000n]);
  });
  it('reports every bad row together, with its line number, and never half-reads', () => {
    const r = readStatement(
      parseCsv(
        'Date,Description,Debit,Credit\n05/11/2026,ok,10.00,\n31/04/2026,bad date,5.00,\n06/11/2026,both,5.00,5.00\n07/11/2026,empty,,',
      ),
    );
    expect(r.problems.map((p) => p.line)).toEqual([3, 4, 5]);
  });
  it('says so when there is no header, or no transactions', () => {
    expect(readStatement(parseCsv('foo,bar\n1,2')).problems[0]!.problem).toMatch(/header/);
    expect(readStatement(parseCsv('Date,Description,Debit,Credit\n')).problems[0]!.problem).toMatch(
      /no transactions/,
    );
  });
});

describe('fingerprints', () => {
  const row = (d: string, a: number, desc = 'POS') => ({
    date: d,
    description: desc,
    reference: null,
    amount: BigInt(a),
    balance: null,
  });
  it('are stable, and tell two identical lines in one file apart', () => {
    const rows = [row('2026-11-05', -500), row('2026-11-05', -500), row('2026-11-05', -600)];
    const a = fingerprints(rows);
    expect(new Set(a).size).toBe(3);
    expect(fingerprints(rows)).toEqual(a);
    expect(fingerprints([row('2026-11-05', -500, '  pos ')])[0]).toBe(a[0]); // case and spacing do not matter
  });
});

describe('matching', () => {
  const s = (
    id: string,
    date: string,
    amount: number,
    description = '',
    reference: string | null = null,
  ) => ({ id, date, amount: BigInt(amount), description, reference });
  const b = (id: string, date: string, amount: number, memo: string | null = null) => ({
    id,
    date,
    amount: BigInt(amount),
    memo,
  });
  it('needs the exact amount, within the window, and prefers the closest date and a shared document number', () => {
    const book = [
      b('a', '2026-11-05', 1000),
      b('b', '2026-11-07', 1000),
      b('c', '2026-11-05', 1001),
      b('d', '2026-11-20', 1000),
      b('e', '2026-11-07', 1000, 'Receipt RCT-00007 from Ada'),
    ];
    const c = candidates(s('x', '2026-11-05', 1000, 'TRF from Ada ref RCT-00007'), book);
    expect(c.map((x) => x.bookId)).toEqual(['e', 'a', 'b']); // a shared document number outranks two days; c has the wrong amount, d is too far
    expect(c[0]!.reason).toMatch(/rct-00007/);
  });
  it('common words earn no bonus, only reference-like tokens do, so ties fall back to the closer date', () => {
    const book = [
      b('near', '2026-11-05', 1000, 'Receipt from customer Ada'),
      b('far', '2026-11-07', 1000, 'Receipt from customer Ada'),
    ];
    const c = candidates(s('x', '2026-11-05', 1000, 'Transfer from customer'), book);
    expect(c.map((x) => x.bookId)).toEqual(['near', 'far']);
    expect(c[0]!.score).toBe(100);
  });
  it('does not match a deposit to a payment of the same size', () => {
    expect(candidates(s('x', '2026-11-05', 1000), [b('a', '2026-11-05', -1000)])).toEqual([]);
  });
  it('auto-matches only the unambiguous: one candidate, with no other claimant', () => {
    const stmt = [
      s('s1', '2026-11-05', 1000),
      s('s2', '2026-11-05', 2000),
      s('s3', '2026-11-06', 2000),
    ];
    const book = [b('b1', '2026-11-05', 1000), b('b2', '2026-11-05', 2000)];
    expect(autoMatch(stmt, book)).toEqual([{ lineId: 's1', bookId: 'b1' }]); // s2 and s3 both want b2: left for a person
  });
  it('properties: never uses a ledger line twice, never pairs unequal amounts', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 5 })), {
          maxLength: 10,
        }),
        fc.array(fc.tuple(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 5 })), {
          maxLength: 10,
        }),
        (ss, bs) => {
          const stmt = ss.map(([d, a], i) => s(`s${i}`, `2026-11-0${d}`, a * 100));
          const book = bs.map(([d, a], i) => b(`b${i}`, `2026-11-0${d}`, a * 100));
          const pairs = autoMatch(stmt, book);
          expect(new Set(pairs.map((p) => p.bookId)).size).toBe(pairs.length);
          expect(new Set(pairs.map((p) => p.lineId)).size).toBe(pairs.length);
          for (const p of pairs)
            expect(stmt.find((x) => x.id === p.lineId)!.amount).toBe(
              book.find((x) => x.id === p.bookId)!.amount,
            );
        },
      ),
    );
  });
});

describe('reconciliation difference', () => {
  it('is zero when the bank balance plus our items in transit equals our balance plus the bank items we have not booked', () => {
    // Books say N100,000.00. A N5,000.00 cheque we wrote has not been presented (ledger line of -500,000, not cleared).
    // The bank has taken a N300.00 charge we have not booked yet (statement line of -30,000, not matched).
    // So the bank shows 100,000.00 + 5,000.00 - 300.00 = N104,700.00.
    expect(
      reconciliationDifference({
        statementBalance: 10_470_000n,
        ledgerBalance: 10_000_000n,
        ledgerUnmatched: -500_000n,
        statementUnmatched: -30_000n,
      }),
    ).toBe(0n);
  });
  it('shows the gap when something is missing', () => {
    expect(
      reconciliationDifference({
        statementBalance: 1_000n,
        ledgerBalance: 700n,
        ledgerUnmatched: 0n,
        statementUnmatched: 0n,
      }),
    ).toBe(300n);
  });
});
