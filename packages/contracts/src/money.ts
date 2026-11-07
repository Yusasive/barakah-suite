import { z } from 'zod';

/** Money in minor units (kobo for NGN). Never uses floating point. */
export class Money {
  private constructor(
    readonly amount: bigint,
    readonly currency: string,
  ) {}

  static of(amount: bigint | number | string, currency = 'NGN'): Money {
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`Invalid currency: ${currency}`);
    if (typeof amount === 'number' && !Number.isSafeInteger(amount)) {
      throw new Error('Money amount must be a safe integer of minor units');
    }
    if (typeof amount === 'string' && !/^-?\d+$/.test(amount)) {
      throw new Error('Money amount string must be an integer of minor units');
    }
    return new Money(BigInt(amount), currency);
  }

  static zero(currency = 'NGN'): Money {
    return new Money(0n, currency);
  }

  add(o: Money): Money {
    this.assertSame(o);
    return new Money(this.amount + o.amount, this.currency);
  }

  subtract(o: Money): Money {
    this.assertSame(o);
    return new Money(this.amount - o.amount, this.currency);
  }

  negate(): Money {
    return new Money(-this.amount, this.currency);
  }

  /** Multiply by basis points (1 bp = 0.01%), rounding half away from zero. */
  percentBps(bps: bigint | number): Money {
    const n = this.amount * BigInt(bps);
    const half = 5000n;
    const r = n >= 0n ? (n + half) / 10000n : -((-n + half) / 10000n);
    return new Money(r, this.currency);
  }

  /** Split into parts proportional to weights; the remainder goes to the largest weight. */
  allocate(weights: number[]): Money[] {
    if (weights.length === 0 || weights.some((w) => !Number.isInteger(w) || w < 0)) {
      throw new Error('Weights must be non-negative integers');
    }
    const total = weights.reduce((a, b) => a + b, 0);
    if (total === 0) throw new Error('Weights must not all be zero');
    const parts = weights.map((w) => (this.amount * BigInt(w)) / BigInt(total));
    const rest = this.amount - parts.reduce((a, b) => a + b, 0n);
    const idx = weights.indexOf(Math.max(...weights));
    parts[idx] = parts[idx]! + rest;
    return parts.map((p) => new Money(p, this.currency));
  }

  isZero(): boolean {
    return this.amount === 0n;
  }

  equals(o: Money): boolean {
    return this.amount === o.amount && this.currency === o.currency;
  }

  /** Wire format: amount as an integer string (avoids JS number limits). */
  toJSON(): { amount: string; currency: string } {
    return { amount: this.amount.toString(), currency: this.currency };
  }

  private assertSame(o: Money): void {
    if (o.currency !== this.currency) {
      throw new Error(`Currency mismatch: ${this.currency} vs ${o.currency}`);
    }
  }
}

export const moneySchema = z
  .object({ amount: z.string().regex(/^-?\d+$/), currency: z.string().regex(/^[A-Z]{3}$/) })
  .transform((v) => Money.of(v.amount, v.currency));
