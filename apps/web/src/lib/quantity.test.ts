import { describe, expect, it } from 'vitest';
import { isQuantityText, milliText, toMilliExact } from './quantity';

describe('quantities in thousandths', () => {
  it('show without trailing zeros', () => {
    expect(milliText('10000')).toBe('10');
    expect(milliText('2500')).toBe('2.5');
    expect(milliText('1')).toBe('0.001');
    expect(milliText('0')).toBe('0');
  });
  it('are read exactly, never through floating point', () => {
    expect(toMilliExact('2.5')).toBe(2500n);
    expect(toMilliExact('0.001')).toBe(1n);
    expect(toMilliExact('1.1')).toBe(1100n);
    expect(toMilliExact('999999999.999')).toBe(999999999999n);
  });
  it('refuse what is not a quantity', () => {
    for (const bad of ['', 'abc', '-1', '1.2345', '1,5', '1e3', ' '])
      expect(isQuantityText(bad)).toBe(false);
    expect(toMilliExact('1.2345')).toBeNull();
  });
});
