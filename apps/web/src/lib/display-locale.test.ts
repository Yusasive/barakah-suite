import { afterEach, describe, expect, it } from 'vitest';
import {
  formatDay,
  formatLagosDay,
  formatLagosTime,
  monthName,
  setDisplayLocale,
} from './display-locale';

afterEach(() => setDisplayLocale('en-NG'));

describe('dates in the page language, without relying on the browser', () => {
  it('writes English days as the app always has', () => {
    expect(formatDay('2026-12-10')).toBe('10 Dec 2026');
    expect(formatDay('2026-09-01', 'long')).toBe('1 September 2026');
  });
  it('writes Hausa days with the CLDR month names', () => {
    setDisplayLocale('ha-NG');
    expect(formatDay('2026-12-10')).toBe('10 Dis 2026');
    expect(formatDay('2026-02-05', 'long')).toBe('5 Faburairu, 2026');
    expect(monthName(8, 'long')).toBe('Agusta');
  });
  it('reads an instant on the Lagos calendar and clock', () => {
    setDisplayLocale('ha-NG');
    // 23:30 UTC is already 00:30 the next day in Lagos
    expect(formatLagosDay('2026-11-07T23:30:00Z')).toBe('8 Nuw 2026');
    expect(formatLagosTime('2026-11-07T23:30:00Z')).toBe('00:30');
  });
  it('leaves anything that is not a date as it is', () => {
    expect(formatDay('soon')).toBe('soon');
  });
});
