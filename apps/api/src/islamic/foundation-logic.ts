/**
 * Fund allocation arithmetic for the Zakah & Waqf workspace.
 *
 * An allocation earmarks part of a fund's balance for a programme. It moves no money. Paid disbursements from the same
 * fund for the same programme use up the allocation; what is left of it stays reserved. The fund's unallocated
 * balance is what can still be allocated, or paid out to anything other than those programmes.
 */

export interface AllocationLine {
  projectId: string;
  allocatedKobo: bigint;
  /** paid disbursements from this fund for this programme */
  spentKobo: bigint;
}

export interface FundAvailability {
  balanceKobo: bigint;
  /** allocated and not yet spent, summed over programmes */
  reservedKobo: bigint;
  unallocatedKobo: bigint;
  /** per programme, what is left of its allocation */
  remainingByProject: Map<string, bigint>;
}

export function fundAvailability(balanceKobo: bigint, lines: AllocationLine[]): FundAvailability {
  const remainingByProject = new Map<string, bigint>();
  for (const l of lines) {
    const left = l.allocatedKobo > l.spentKobo ? l.allocatedKobo - l.spentKobo : 0n;
    remainingByProject.set(l.projectId, (remainingByProject.get(l.projectId) ?? 0n) + left);
  }
  let reservedKobo = 0n;
  for (const v of remainingByProject.values()) reservedKobo += v;
  // a balance can fall below what is reserved (e.g. paid out before allocations were made); never report negative
  const unallocatedKobo = balanceKobo > reservedKobo ? balanceKobo - reservedKobo : 0n;
  return { balanceKobo, reservedKobo, unallocatedKobo, remainingByProject };
}

/** What a new disbursement from the fund may draw: the unallocated balance, plus its programme's remaining allocation. */
export function spendableFor(a: FundAvailability, projectId: string | null | undefined): bigint {
  const own = projectId ? (a.remainingByProject.get(projectId) ?? 0n) : 0n;
  const total = a.unallocatedKobo + own;
  return total < a.balanceKobo ? total : a.balanceKobo;
}

/** The default reporting window: 1 January of the current year to today (both inclusive, YYYY-MM-DD). */
export function defaultPeriod(today: string): { from: string; to: string } {
  return { from: `${today.slice(0, 4)}-01-01`, to: today };
}
