// How the partner hub writes dates, months, percentages and counts: one way everywhere, read in Lagos.
// "10 Dec 2026", never 12/10/2026, which a Nigerian reader takes for 12 October.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** a calendar day: an ISO date (2026-12-15) as it is, or an instant as the day it falls on in Lagos */
export function showDate(value: string | null | undefined): string {
  if (!value) return '—';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date(value));
  const [y, m, d] = day.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? m} ${y}`;
}

/** an instant as the day and time it was in Lagos: "10 Dec 2026, 14:05" */
export function showDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
  return `${showDate(value)}, ${time}`;
}

/** a month key (2026-11, or a date in it) as "Nov 2026" */
export function showMonth(value: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(value);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : value;
}

/** basis points as a percentage, without a needless ".0": 1000 → "10%", 150 → "1.5%" */
export const pct = (bps: number): string => `${Number((bps / 100).toFixed(2))}%`;

/** "1 lead", "3 leads" */
export const count = (n: number, one: string, many = `${one}s`): string =>
  `${n} ${n === 1 ? one : many}`;

/** days from today (Lagos) to a calendar day: negative when it has passed */
export function daysUntil(day: string | null | undefined): number | null {
  if (!day) return null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
  return Math.round(
    (Date.parse(`${day.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
}

/** a stored key as words: kyc_review → "KYC review" */
export const words = (key: string): string => {
  const s = key.replace(/_/g, ' ').replace(/\bkyc\b/i, 'KYC');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
