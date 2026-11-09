import { describe, expect, it } from 'vitest';
import { divRound, documentTotals, lineAmounts, toMilli } from './invoice-math.js';

const L = (q: string, price: number, disc = 0, tax = 750) =>
  lineAmounts({
    quantityMilli: toMilli(q),
    unitPrice: BigInt(price),
    discountBp: disc,
    taxRateBp: tax,
  });

describe('invoice arithmetic shared by the API and the web app', () => {
  it('reads decimal quantities as thousandths without floating point', () => {
    expect(['1', '1.5', '2.25', '0.001', '12.345', '1.50'].map(toMilli)).toEqual([
      1000n,
      1500n,
      2250n,
      1n,
      12_345n,
      1500n,
    ]);
  });
  it('rounds half up', () => {
    expect([divRound(5n, 2n), divRound(4n, 2n), divRound(1n, 3n), divRound(2n, 3n)]).toEqual([
      3n,
      2n,
      0n,
      1n,
    ]);
  });
  it('computes a line: discount before tax', () => {
    expect(L('2', 1_000_000)).toEqual({
      gross: 2_000_000n,
      discount: 0n,
      net: 2_000_000n,
      vat: 150_000n,
      total: 2_150_000n,
    });
    expect(L('1', 100_000, 1000)).toMatchObject({
      discount: 10_000n,
      net: 90_000n,
      vat: 6_750n,
      total: 96_750n,
    });
  });
  it('totals are the sum of the lines, never rounded again', () => {
    const lines = [L('1', 33), L('1', 33), L('1', 33)];
    const t = documentTotals(lines);
    expect(t.vat).toBe(lines.reduce((s, l) => s + l.vat, 0n));
    expect(t.total).toBe(t.net + t.vat);
  });
  it('refuses impossible input', () => {
    expect(() => L('0', 100)).toThrow();
    expect(() => L('1', -1)).toThrow();
    expect(() => L('1', 100, 10_001)).toThrow();
    expect(() => L('1', 100, 0, -1)).toThrow();
  });
});
