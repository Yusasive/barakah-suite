/**
 * Pure Projects calculations (M4-S6: PRJ-003 .. PRJ-007).
 * Integer kobo (bigint) and basis points throughout.
 */

export function timesheetCost(hoursHundredths: number, hourlyRateKobo: bigint): bigint {
  if (hoursHundredths <= 0 || hourlyRateKobo <= 0n) return 0n;
  return (BigInt(hoursHundredths) * hourlyRateKobo + 50n) / 100n;
}

export function progressPercent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.round((done * 100) / total));
}

/** Profit margin in basis points (e.g. 2500 = 25.0%). Returns null when revenue is zero. */
export function marginBps(revenue: bigint, cost: bigint): number | null {
  if (revenue <= 0n) return null;
  const profit = revenue - cost;
  return Number((profit * 10_000n) / revenue);
}

export function budgetComparison(budget: bigint, actual: bigint) {
  const variance = budget - actual;
  const overBudget = actual > budget;
  const utilisationBps = budget > 0n ? Number((actual * 10_000n) / budget) : 0;
  return { variance, overBudget, utilisationBps };
}
