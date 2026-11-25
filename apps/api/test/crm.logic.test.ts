import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readLeadsCsv } from '../src/crm/crm.import.js';
import {
  csvCell,
  koboToNaira,
  looksScientific,
  nairaToKobo,
  normalizePhoneE164,
  toCsv,
  weighted,
  winRateBps,
} from '../src/crm/crm.logic.js';

describe('crm.logic (M4-S4)', () => {
  it('normalises phone numbers to E.164 and refuses spreadsheet-mangled numbers (CRM-007)', () => {
    for (const p of [
      '08031234567',
      '0803 123 4567',
      '0803-123-4567',
      '8031234567',
      '2348031234567',
      '+234 803 123 4567',
      '+234 (803) 123-4567',
      '002348031234567',
    ])
      expect(normalizePhoneE164(p)).toBe('+2348031234567');
    expect(normalizePhoneE164('+44 20 7946 0958')).toBe('+442079460958');
    expect(normalizePhoneE164('7.04E+13')).toBeNull();
    expect(looksScientific('7.04E+13')).toBe(true);
    expect(looksScientific('08031234567')).toBe(false);
    expect(normalizePhoneE164('12345')).toBeNull();
    expect(normalizePhoneE164('')).toBeNull();
    expect(normalizePhoneE164(null)).toBeNull();
  });

  it('is idempotent: normalising an E.164 number returns it unchanged', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[789][0-9]{9}$/), (local) => {
        const e164 = normalizePhoneE164(`0${local}`);
        expect(e164).toBe(`+234${local}`);
        expect(normalizePhoneE164(e164)).toBe(e164);
      }),
      { numRuns: 50 },
    );
  });

  it('weights the pipeline by stage and never divides by zero for the win rate', () => {
    expect(weighted(1_000_000n, 'new')).toBe(100_000n);
    expect(weighted(1_000_000n, 'proposal')).toBe(600_000n);
    expect(weighted(1_000_000n, 'won')).toBe(1_000_000n);
    expect(weighted(1_000_000n, 'lost')).toBe(0n);
    expect(winRateBps(0, 0)).toBeNull();
    expect(winRateBps(3, 1)).toBe(7500);
    expect(winRateBps(0, 4)).toBe(0);
  });

  it('writes safe CSV and converts naira exactly', () => {
    expect(csvCell('=HYPERLINK("x")')).toContain("'=");
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell(-5)).toBe('-5');
    expect(toCsv(['A', 'B'], [['x', null]])).toBe('A,B\r\nx,\r\n');
    expect(koboToNaira(1_250_050n)).toBe('12500.50');
    expect(koboToNaira(5n)).toBe('0.05');
    expect(nairaToKobo('₦1,250,000.5')).toBe(125_000_050n);
    expect(nairaToKobo('abc')).toBeNull();
    expect(nairaToKobo('10.123')).toBeNull();
  });

  it('reads a leads file, reporting each bad row by line', () => {
    const csv = [
      'Title,Name,Phone,Email,Source,Stage,Value,Close Date',
      'Shop fit-out,Amina Stores,08031234567,amina@example.ng,Referral,qualified,"1,500,000",2026-12-31',
      'Bad phone,Ibrahim,7.04E+13,,,,,',
      'Bad stage,Chidi,,,,someday,,',
      'Lost,Chidi,,,,lost,,',
      'Bad date,Zainab,,,,,,31/12/2026',
    ].join('\n');
    const { rows } = readLeadsCsv(csv);
    expect(rows.map((r) => r.status)).toEqual(['ok', 'invalid', 'invalid', 'invalid', 'invalid']);
    expect(rows.map((r) => r.line)).toEqual([2, 3, 4, 5, 6]);
    expect(rows[0]!.data).toMatchObject({
      stage: 'qualified',
      expectedValue: 150_000_000n,
      sourceName: 'Referral',
    });
    expect(rows[1]!.reason).toMatch(/spreadsheet number/);
    expect(() => readLeadsCsv('Title,Name')).toThrow(RangeError);
    expect(() => readLeadsCsv('Foo,Bar\n1,2')).toThrow(/Title/);
  });
});
