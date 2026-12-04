export const looksScientific = (p: string): boolean => /^\s*\d+(\.\d+)?e[+-]?\d+\s*$/i.test(p);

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

export const winRateBps = (won: number, lost: number): number | null =>
  won + lost === 0 ? null : Math.round((won * 10000) / (won + lost));

// --------------------------------------------------------------------------- CSV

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

export const koboToNaira = (kobo: bigint): string =>
  `${kobo / 100n}.${(kobo % 100n).toString().padStart(2, '0')}`;

export function nairaToKobo(text: string): bigint | null {
  const t = text.replace(/[₦,\s]|NGN/gi, '');
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  return BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
}
