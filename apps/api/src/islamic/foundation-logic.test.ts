import { describe, expect, it } from 'vitest';
import { defaultPeriod, fundAvailability, spendableFor } from './foundation-logic.js';

describe('fund allocation arithmetic', () => {
  it('reserves what is allocated and not yet spent', () => {
    const a = fundAvailability(1_000n, [
      { projectId: 'p1', allocatedKobo: 400n, spentKobo: 100n },
      { projectId: 'p2', allocatedKobo: 200n, spentKobo: 0n },
    ]);
    expect(a.reservedKobo).toBe(500n);
    expect(a.unallocatedKobo).toBe(500n);
    expect(a.remainingByProject.get('p1')).toBe(300n);
  });

  it('does not let overspending on one programme free up money for others', () => {
    const a = fundAvailability(1_000n, [{ projectId: 'p1', allocatedKobo: 100n, spentKobo: 250n }]);
    expect(a.reservedKobo).toBe(0n);
    expect(a.unallocatedKobo).toBe(1_000n);
  });

  it('sums several allocations to the same programme', () => {
    const a = fundAvailability(1_000n, [
      { projectId: 'p1', allocatedKobo: 100n, spentKobo: 0n },
      { projectId: 'p1', allocatedKobo: 150n, spentKobo: 0n },
    ]);
    expect(a.remainingByProject.get('p1')).toBe(250n);
  });

  it('never reports a negative unallocated balance', () => {
    const a = fundAvailability(100n, [{ projectId: 'p1', allocatedKobo: 300n, spentKobo: 0n }]);
    expect(a.unallocatedKobo).toBe(0n);
  });

  it('lets a disbursement draw the unallocated balance plus its own programme allocation', () => {
    const a = fundAvailability(1_000n, [
      { projectId: 'p1', allocatedKobo: 400n, spentKobo: 0n },
      { projectId: 'p2', allocatedKobo: 300n, spentKobo: 0n },
    ]);
    expect(spendableFor(a, null)).toBe(300n);
    expect(spendableFor(a, 'p1')).toBe(700n);
    expect(spendableFor(a, 'p3')).toBe(300n);
  });

  it('never lets a disbursement draw more than the balance', () => {
    const a = fundAvailability(100n, [{ projectId: 'p1', allocatedKobo: 300n, spentKobo: 0n }]);
    expect(spendableFor(a, 'p1')).toBe(100n);
  });

  it('defaults the reporting period to the year so far', () => {
    expect(defaultPeriod('2026-12-07')).toEqual({ from: '2026-01-01', to: '2026-12-07' });
  });
});
