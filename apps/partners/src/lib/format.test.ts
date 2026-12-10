import { describe, expect, it } from 'vitest';
import { count, pct, showDate, showMonth, words } from './format';

describe('partner hub formatting', () => {
  it('writes days the Nigerian way, read in Lagos', () => {
    expect(showDate('2026-12-10')).toBe('10 Dec 2026');
    expect(showDate('2026-11-07T23:30:00Z')).toBe('8 Nov 2026'); // already the 8th in Lagos
    expect(showDate(null)).toBe('—');
  });
  it('writes months, rates, counts and keys in plain words', () => {
    expect(showMonth('2026-11')).toBe('Nov 2026');
    expect([pct(1000), pct(150), pct(25)]).toEqual(['10%', '1.5%', '0.25%']);
    expect([count(1, 'lead'), count(3, 'lead'), count(2, 'business', 'businesses')]).toEqual([
      '1 lead',
      '3 leads',
      '2 businesses',
    ]);
    expect(words('kyc_review')).toBe('KYC review');
  });
});
