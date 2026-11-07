import { describe, expect, it } from 'vitest';
import { Money, moneySchema } from './money.js';

describe('Money', () => {
  it('adds and subtracts exactly', () => {
    expect(Money.of(10n).add(Money.of(20n)).amount).toBe(30n);
    expect(Money.of(10n).subtract(Money.of(25n)).amount).toBe(-15n);
  });
  it('rejects floats and mixed currencies', () => {
    expect(() => Money.of(1.5)).toThrow();
    expect(() => Money.of(1n, 'NGN').add(Money.of(1n, 'USD'))).toThrow();
  });
  it('applies percentages in basis points, half away from zero', () => {
    expect(Money.of(10000n).percentBps(750).amount).toBe(750n); // 7.5% VAT
    expect(Money.of(5n).percentBps(1000).amount).toBe(1n); // 0.5 -> 1
    expect(Money.of(-5n).percentBps(1000).amount).toBe(-1n);
  });
  it('allocates without losing a kobo', () => {
    const parts = Money.of(100n).allocate([1, 1, 1]);
    expect(parts.map((p) => p.amount)).toEqual([34n, 33n, 33n]);
    expect(parts.reduce((a, p) => a + p.amount, 0n)).toBe(100n);
  });
  it('serialises amount as a string and parses it back', () => {
    const json = Money.of(125000000000000000n).toJSON();
    expect(json).toEqual({ amount: '125000000000000000', currency: 'NGN' });
    expect(moneySchema.parse(json).equals(Money.of(125000000000000000n))).toBe(true);
  });
});
