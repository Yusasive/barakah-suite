import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  mirrorLines,
  validatePosting,
  type PostingRequest,
} from '../src/core/ledger/domain/posting.js';

const base = (lines: PostingRequest['lines']): PostingRequest => ({
  entryDate: '2026-11-07',
  sourceType: 'manual',
  sourceId: 's',
  currency: 'NGN',
  lines,
});
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code: string }).code;
  }
  return 'NO_ERROR';
};

describe('validatePosting', () => {
  it('accepts a balanced entry', () => {
    expect(
      validatePosting(
        base([
          { accountCode: '1000', debit: 100n },
          { accountCode: '4000', credit: 100n },
        ]),
      ),
    ).toHaveLength(2);
  });
  it.each([
    ['one line', [{ accountCode: '1000', debit: 100n }], 'TOO_FEW_LINES'],
    [
      'unbalanced',
      [
        { accountCode: '1000', debit: 100n },
        { accountCode: '4000', credit: 99n },
      ],
      'UNBALANCED_ENTRY',
    ],
    [
      'both sides on a line',
      [
        { accountCode: '1000', debit: 5n, credit: 5n },
        { accountCode: '4000', credit: 5n },
      ],
      'INVALID_AMOUNT',
    ],
    [
      'zero amount',
      [
        { accountCode: '1000', debit: 0n },
        { accountCode: '4000', credit: 0n },
      ],
      'INVALID_AMOUNT',
    ],
    [
      'negative amount',
      [
        { accountCode: '1000', debit: -5n },
        { accountCode: '4000', credit: -5n },
      ],
      'INVALID_AMOUNT',
    ],
    ['no account', [{ debit: 5n }, { accountCode: '4000', credit: 5n }], 'INVALID_ACCOUNT'],
    [
      'key and code',
      [
        { accountKey: 'K', accountCode: '1', debit: 5n },
        { accountCode: '4000', credit: 5n },
      ],
      'INVALID_ACCOUNT',
    ],
  ] as const)('rejects %s', (_n, lines, expected) => {
    expect(code(() => validatePosting(base([...lines] as PostingRequest['lines'])))).toBe(expected);
  });
  it('rejects bad dates and currencies', () => {
    const ok = [
      { accountCode: '1', debit: 1n },
      { accountCode: '2', credit: 1n },
    ];
    expect(code(() => validatePosting({ ...base(ok), entryDate: '2026-13-45' }))).toBe(
      'INVALID_DATE',
    );
    expect(code(() => validatePosting({ ...base(ok), entryDate: '7 Nov 2026' }))).toBe(
      'INVALID_DATE',
    );
    expect(code(() => validatePosting({ ...base(ok), currency: 'naira' }))).toBe(
      'INVALID_CURRENCY',
    );
  });
});

const amount = fc.bigInt({ min: 1n, max: 10n ** 15n });
describe('validatePosting (properties)', () => {
  it('any set of debits matched by credits of the same total is accepted', () => {
    fc.assert(
      fc.property(
        fc.array(amount, { minLength: 1, maxLength: 8 }),
        fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 1, maxLength: 8 }),
        (debits, weights) => {
          const total = debits.reduce((a, b) => a + b, 0n);
          const w = weights.reduce((a, b) => a + b, 0);
          let given = 0n;
          const credits = weights
            .map((x, i) => {
              const v = i === weights.length - 1 ? total - given : (total * BigInt(x)) / BigInt(w);
              given += v;
              return v;
            })
            .filter((v) => v > 0n);
          fc.pre(credits.length > 0 && credits.reduce((a, b) => a + b, 0n) === total);
          const lines = [
            ...debits.map((d) => ({ accountCode: '1000', debit: d })),
            ...credits.map((c) => ({ accountCode: '4000', credit: c })),
          ];
          expect(() => validatePosting(base(lines))).not.toThrow();
        },
      ),
    );
  });
  it('changing any one amount of a balanced entry makes it fail', () => {
    fc.assert(
      fc.property(amount, amount, fc.integer({ min: 0, max: 1 }), (a, delta, which) => {
        const lines = [
          { accountCode: '1000', debit: a },
          { accountCode: '4000', credit: a },
        ];
        const l = lines[which]! as { debit?: bigint; credit?: bigint };
        if (l.debit) l.debit += delta;
        else l.credit = (l.credit ?? 0n) + delta;
        expect(code(() => validatePosting(base(lines)))).toBe('UNBALANCED_ENTRY');
      }),
    );
  });
  it("mirroring swaps every line's sides and keeps its amount", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(amount, fc.boolean()), { minLength: 1, maxLength: 6 }),
        (xs) => {
          const lines = xs.map(([v, d]) => ({ debit: d ? v : 0n, credit: d ? 0n : v }));
          mirrorLines(lines).forEach((m, i) => {
            expect(m.debit).toBe(lines[i]!.credit);
            expect(m.credit).toBe(lines[i]!.debit);
          });
        },
      ),
    );
  });
  it('mirroring twice returns the original lines', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(amount, fc.boolean()), { minLength: 1, maxLength: 6 }),
        (xs) => {
          const lines = xs.map(([v, d]) => ({ debit: d ? v : 0n, credit: d ? 0n : v }));
          expect(mirrorLines(mirrorLines(lines))).toEqual(lines);
        },
      ),
    );
  });
});
