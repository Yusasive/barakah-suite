import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  applyIssue,
  applyReceipt,
  applyTransfer,
  convertUomQuantity,
  divHalfUp,
  qtyValue,
  type StockBalanceState,
} from '../src/inventory/inventory.logic.js';

const ZERO: StockBalanceState = { quantityMilli: 0n, avgCost: 0n, value: 0n };

describe('inventory weighted-average costing logic', () => {
  it('computes weighted average cost across receipts and issues accurately', () => {
    // Receive 10 units @ NGN 1,000 (100_000 kobo) => qty 10, value 1_000_000, avg 100_000
    const r1 = applyReceipt(ZERO, 10_000n, 100_000n);
    expect(r1.valueDelta).toBe(1_000_000n);
    expect(r1.next).toEqual({ quantityMilli: 10_000n, avgCost: 100_000n, value: 1_000_000n });

    // Receive 10 units @ NGN 1,500 (150_000 kobo) => qty 20, value 2_500_000, avg 125_000
    const r2 = applyReceipt(r1.next, 10_000n, 150_000n);
    expect(r2.valueDelta).toBe(1_500_000n);
    expect(r2.next).toEqual({ quantityMilli: 20_000n, avgCost: 125_000n, value: 2_500_000n });

    // Issue 5 units => uses avg 125_000, valueDelta -625_000, avg stays 125_000
    const i1 = applyIssue(r2.next, 5_000n);
    expect(i1.unitCost).toBe(125_000n);
    expect(i1.valueDelta).toBe(-625_000n);
    expect(i1.next).toEqual({ quantityMilli: 15_000n, avgCost: 125_000n, value: 1_875_000n });

    // Issue remaining 15 units => clears exact value to 0 with no rounding dust
    const i2 = applyIssue(i1.next, 15_000n);
    expect(i2.valueDelta).toBe(-1_875_000n);
    expect(i2.next.quantityMilli).toBe(0n);
    expect(i2.next.value).toBe(0n);
  });

  it('eliminates kobo rounding dust when exhausting stock', () => {
    // 3 units for total 100 kobo => avg 33 kobo (33 * 3 = 99, 1 kobo dust if not cleared)
    const r1 = applyReceipt(ZERO, 3_000n, 33n);
    // Suppose value is 100n (e.g. from fractional receipt)
    const state: StockBalanceState = { quantityMilli: 3_000n, avgCost: 33n, value: 100n };
    const i1 = applyIssue(state, 1_000n);
    expect(i1.valueDelta).toBe(-33n);
    expect(i1.next.value).toBe(67n);
    const i2 = applyIssue(i1.next, 2_000n);
    expect(i2.valueDelta).toBe(-67n);
    expect(i2.next.value).toBe(0n);
    expect(i2.next.quantityMilli).toBe(0n);
    expect(r1.next.quantityMilli).toBe(3_000n);
  });

  it('converts UoM quantities cleanly', () => {
    // 2.5 cartons * 12 pieces/carton = 30 pieces
    expect(convertUomQuantity(2_500n, 12_000n)).toBe(30_000n);
    expect(divHalfUp(5n, 2n)).toBe(3n);
    expect(qtyValue(1_500n, 333n)).toBe(500n); // 1.5 * 333 = 499.5 -> 500
  });

  it('property: transfers always conserve total quantity and total value across warehouses', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1_000n, max: 100_000n }),
        fc.bigInt({ min: 100n, max: 500_000n }),
        fc.bigInt({ min: 0n, max: 100_000n }),
        fc.bigInt({ min: 100n, max: 500_000n }),
        fc.bigInt({ min: 1n, max: 100n }),
        (srcQty, srcCost, dstQty, dstCost, pct) => {
          const src = applyReceipt(ZERO, srcQty, srcCost).next;
          const dst = dstQty > 0n ? applyReceipt(ZERO, dstQty, dstCost).next : ZERO;
          const moveQty = (srcQty * pct) / 100n || 1n;
          const { out, into } = applyTransfer(src, dst, moveQty);

          expect(out.next.quantityMilli + into.next.quantityMilli).toBe(
            src.quantityMilli + dst.quantityMilli,
          );
          expect(out.next.value + into.next.value).toBe(src.value + dst.value);
          expect(out.valueDelta + into.valueDelta).toBe(0n);
        },
      ),
    );
  });

  it('property: sequence of receipts and non-negative issues keeps balance value equal to sum of movement deltas', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            isIn: fc.boolean(),
            qty: fc.bigInt({ min: 1n, max: 50_000n }),
            cost: fc.bigInt({ min: 1n, max: 200_000n }),
          }),
          { minLength: 1, maxLength: 30 },
        ),
        (ops) => {
          let state = ZERO;
          let sumQty = 0n;
          let sumValue = 0n;
          for (const op of ops) {
            if (op.isIn) {
              const m = applyReceipt(state, op.qty, op.cost);
              state = m.next;
              sumQty += op.qty;
              sumValue += m.valueDelta;
            } else if (state.quantityMilli > 0n) {
              const outQty = op.qty > state.quantityMilli ? state.quantityMilli : op.qty;
              const m = applyIssue(state, outQty);
              state = m.next;
              sumQty -= outQty;
              sumValue += m.valueDelta;
            }
          }
          expect(state.quantityMilli).toBe(sumQty);
          expect(state.value).toBe(sumValue);
          if (state.quantityMilli === 0n) expect(state.value).toBe(0n);
        },
      ),
    );
  });
});
