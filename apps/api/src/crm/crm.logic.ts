/**
 * Pure CRM rules (M4-S4): phone normalisation to E.164 (CRM-007), CSV output, pipeline maths.
 * No database or framework imports, so these are easy to test.
 */

/** A spreadsheet that turned 08031234567 into 8.03E+09 has already destroyed the number. Refuse it with a plain message. */
export const looksScientific = (p: string): boolean => /^\s*\d+(\.\d+)?e[+-]?\d+\s*$/i.test(p);

/**
 * Turns a phone number as people write it into E.164 (+2348031234567). Nigeria is the default country:
 * 0803 123 4567, 803 123 4567, 234 803 123 4567, +234 (803) 123-4567 and 00234... are all one number.
 * Returns null when the number cannot be read, so callers keep the original text and never guess.
 */
export function normalizePhoneE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.trim();
  if (!text || looksScientific(text)) return null;
  const plus = text.startsWith('+');
  let d = text.replace(/\D/g, '');
  if (!d) return null;
  if (plus) return d.length >= 8 && d.length <= 15 ? `+${d}` : null;
  if (d.startsWith('00')) {
    d = d.slice(2);
    return d.length >= 8 && d.length <= 15 ? `+${d}` : null;
  }
  if (d.startsWith('234') && d.length === 13) return `+${d}`;
  if (d.startsWith('0') && d.length === 11) return `+234${d.slice(1)}`;
  if (d.length === 10 && /^[789]/.test(d)) return `+234${d}`;
  return null;
}

// --------------------------------------------------------------------------- pipeline

export const STAGE_ORDER = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'] as const;
export type Stage = (typeof STAGE_ORDER)[number];
/** How likely a lead is to close, by stage, in basis points. Used for the weighted pipeline value. */
export const STAGE_WEIGHT_BPS: Record<Stage, number> = {
  new: 1000,
  contacted: 2000,
  qualified: 4000,
  proposal: 6000,
  won: 10000,
  lost: 0,
};

export const weighted = (value: bigint, stage: Stage): bigint =>
  (value * BigInt(STAGE_WEIGHT_BPS[stage]) + 5000n) / 10000n;

/** Win rate of closed leads, in basis points. No closed leads means no rate, never a division by zero. */
export const winRateBps = (won: number, lost: number): number | null =>
  won + lost === 0 ? null : Math.round((won * 10000) / (won + lost));

// --------------------------------------------------------------------------- CSV

/** One CSV cell. Text that a spreadsheet would run as a formula is neutralised with a leading quote. */
export function csvCell(v: string | number | bigint | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d.,]*$/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(
  headers: string[],
  rows: Array<Array<string | number | bigint | null | undefined>>,
): string {
  return (
    [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') +
    '\r\n'
  );
}

/** Kobo as a plain decimal naira string for a spreadsheet: 1250050 -> 12500.50 */
export const koboToNaira = (kobo: bigint): string =>
  `${kobo / 100n}.${(kobo % 100n).toString().padStart(2, '0')}`;

/** Naira typed or pasted ("1,250,000", "₦ 1250000.50") to kobo. Null when it is not an amount. */
export function nairaToKobo(text: string): bigint | null {
  const t = text.replace(/[₦,\s]|NGN/gi, '');
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  return BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
}
