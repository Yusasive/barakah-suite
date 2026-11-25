/**
 * Pure weighted-average inventory costing and quantity conversion rules (PRD INV-003, INV-006, INV-007; TRD 7.2).
 * All quantities are integer thousandths (1.5 units = 1500n) and all money is integer kobo (bigint).
 * Rounding is half-up.
 */

export interface StockBalanceState {
  quantityMilli: bigint;
  avgCost: bigint; // kobo per 1.000 unit
  value: bigint; // total kobo
}

export interface CostedMovement {
  /** Unit cost applied to this movement (kobo per 1.000 unit). */
  unitCost: bigint;
  /** Signed value change in kobo (positive in, negative out). */
  valueDelta: bigint;
  /** Resulting warehouse balance after the movement. */
  next: StockBalanceState;
}

/** Half-up integer division for non-negative numerator and positive denominator. */
export function divHalfUp(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new RangeError('Denominator must be positive');
  if (num < 0n) return -divHalfUp(-num, den);
  return (num + den / 2n) / den;
}

/** Value in kobo of `qtyMilli` thousandths at `unitCost` kobo per unit, rounded half-up. */
export function qtyValue(qtyMilli: bigint, unitCost: bigint): bigint {
  return divHalfUp(qtyMilli * unitCost, 1000n);
}

/** Converts a quantity in an alternate UoM to base UoM thousandths using `factorMilli` (thousandths of base per 1 alternate). */
export function convertUomQuantity(qtyMilli: bigint, factorMilli: bigint): bigint {
  if (factorMilli <= 0n) throw new RangeError('Conversion factor must be positive');
  return divHalfUp(qtyMilli * factorMilli, 1000n);
}

/**
 * Applies a receipt (`qtyMilli > 0`) at `unitCost` to a warehouse balance using weighted average cost.
 * If stock was previously negative and is brought positive again, the new weighted average resets from the incoming cost.
 */
export function applyReceipt(
  cur: StockBalanceState,
  qtyMilli: bigint,
  unitCost: bigint,
): CostedMovement {
  if (qtyMilli <= 0n) throw new RangeError('Receipt quantity must be positive');
  if (unitCost < 0n) throw new RangeError('Unit cost cannot be negative');

  const inValue = qtyValue(qtyMilli, unitCost);
  const nextQty = cur.quantityMilli + qtyMilli;

  // Normal positive-or-zero stock path: weighted average = round((oldValue + inValue) * 1000 / nextQty)
  if (cur.quantityMilli >= 0n) {
    const nextValue = cur.value + inValue;
    const nextAvg = nextQty > 0n ? divHalfUp(nextValue * 1000n, nextQty) : unitCost;
    return {
      unitCost,
      valueDelta: inValue,
      next: { quantityMilli: nextQty, avgCost: nextAvg, value: nextValue },
    };
  }

  // Recovering from negative stock (only possible when negative stock policy is 'allow' or 'warn')
  const nextValue = cur.value + inValue;
  const nextAvg =
    nextQty > 0n ? (nextValue > 0n ? divHalfUp(nextValue * 1000n, nextQty) : unitCost) : unitCost;
  return {
    unitCost,
    valueDelta: inValue,
    next: { quantityMilli: nextQty, avgCost: nextAvg, value: nextValue },
  };
}

/**
 * Applies an issue (`qtyMilli > 0` to remove) at the warehouse's current weighted average cost.
 * Does not change `avgCost`. When an issue exhausts the exact remaining positive balance, it consumes
 * the exact remaining `value` so no rounding dust is left behind.
 */
export function applyIssue(
  cur: StockBalanceState,
  qtyOutMilli: bigint,
  fallbackCost = 0n,
): CostedMovement {
  if (qtyOutMilli <= 0n) throw new RangeError('Issue quantity must be positive');

  const effectiveUnitCost = cur.avgCost > 0n ? cur.avgCost : fallbackCost;
  const nextQty = cur.quantityMilli - qtyOutMilli;

  let outValue: bigint;
  if (cur.quantityMilli > 0n && nextQty === 0n) {
    // Exact exhaustion: clear the exact remaining balance value to avoid kobo drift.
    outValue = cur.value;
  } else {
    outValue = qtyValue(qtyOutMilli, effectiveUnitCost);
  }

  return {
    unitCost: effectiveUnitCost,
    valueDelta: -outValue,
    next: {
      quantityMilli: nextQty,
      avgCost: effectiveUnitCost,
      value: cur.value - outValue,
    },
  };
}

/**
 * Applies a warehouse-to-warehouse transfer of `qtyMilli > 0`.
 * Issues from source at source's weighted average cost and receives into destination at the exact same cost,
 * strictly conserving total value across both warehouses.
 */
export function applyTransfer(
  source: StockBalanceState,
  dest: StockBalanceState,
  qtyMilli: bigint,
  fallbackCost = 0n,
): { out: CostedMovement; into: CostedMovement } {
  const out = applyIssue(source, qtyMilli, fallbackCost);
  // Receive the exact value removed from source so total inventory value is conserved to the kobo.
  const transferValue = -out.valueDelta;
  const nextDestQty = dest.quantityMilli + qtyMilli;
  const nextDestValue = dest.value + transferValue;
  const nextDestAvg =
    nextDestQty > 0n
      ? nextDestValue > 0n
        ? divHalfUp(nextDestValue * 1000n, nextDestQty)
        : out.unitCost
      : out.unitCost;

  const into: CostedMovement = {
    unitCost: out.unitCost,
    valueDelta: transferValue,
    next: {
      quantityMilli: nextDestQty,
      avgCost: nextDestAvg,
      value: nextDestValue,
    },
  };
  return { out, into };
}
