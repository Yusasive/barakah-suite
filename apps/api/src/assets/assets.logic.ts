/**
 * Pure Fixed Assets depreciation and disposal calculations (M4-S5: FA-003, FA-004, FA-006).
 * Integer kobo (bigint) throughout.
 */

export type DepreciationMethod = 'straight_line' | 'reducing_balance';

export function divHalfUp(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new Error('Division by zero');
  if (num <= 0n) return 0n;
  return (num + den / 2n) / den;
}

export function residualFromBps(cost: bigint, bps: number): bigint {
  if (cost <= 0n || bps <= 0) return 0n;
  return divHalfUp(cost * BigInt(bps), 10_000n);
}

/**
 * Computes one month's depreciation in integer kobo.
 * Never depreciates below residualValue (netBookValue >= residualValue always holds).
 */
export function monthlyDepreciation(input: {
  purchaseCost: bigint;
  residualValue: bigint;
  usefulLifeMonths: number;
  method: DepreciationMethod;
  accumulatedDepreciation: bigint;
}): bigint {
  const { purchaseCost, residualValue, usefulLifeMonths, method, accumulatedDepreciation } = input;
  if (usefulLifeMonths <= 0) return 0n;
  const depreciableBase = purchaseCost > residualValue ? purchaseCost - residualValue : 0n;
  const remaining =
    depreciableBase > accumulatedDepreciation ? depreciableBase - accumulatedDepreciation : 0n;
  if (remaining <= 0n) return 0n;

  let charge: bigint;
  if (method === 'straight_line') {
    charge = divHalfUp(depreciableBase, BigInt(usefulLifeMonths));
  } else {
    // Double-declining (reducing) balance: 2 / usefulLifeMonths applied to current net book value
    const nbv =
      purchaseCost > accumulatedDepreciation ? purchaseCost - accumulatedDepreciation : 0n;
    charge = divHalfUp(nbv * 2n, BigInt(usefulLifeMonths));
  }

  // Clamp to remaining depreciable value; if remaining is tiny (<= 1 kobo rounding dust), finish it cleanly
  if (charge > remaining) return remaining;
  if (charge === 0n && remaining > 0n) return remaining;
  return charge;
}

/** Net book value and gain (+) or loss (-) on disposal/write-off. */
export function disposalOutcome(input: {
  purchaseCost: bigint;
  accumulatedDepreciation: bigint;
  proceeds: bigint;
}): { netBookValue: bigint; gainLoss: bigint } {
  const netBookValue =
    input.purchaseCost > input.accumulatedDepreciation
      ? input.purchaseCost - input.accumulatedDepreciation
      : 0n;
  const gainLoss = input.proceeds - netBookValue;
  return { netBookValue, gainLoss };
}

export function periodEndDate(year: number, month: number): string {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

export function isFutureMonth(year: number, month: number, todayIso: string): boolean {
  const cy = Number(todayIso.slice(0, 4));
  const cm = Number(todayIso.slice(5, 7));
  return year > cy || (year === cy && month > cm);
}
