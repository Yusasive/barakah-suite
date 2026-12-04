export type Kobo = string | bigint;

export function formatNaira(
  kobo: Kobo | null | undefined,
  opts: { symbol?: boolean } = {},
): string {
  if (kobo === null || kobo === undefined || kobo === '') return '';
  const v = BigInt(kobo);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = `${whole}.${(abs % 100n).toString().padStart(2, '0')}`;
  return `${neg ? '-' : ''}${opts.symbol === false ? '' : '₦'}${body}`;
}

export function parseNairaToKobo(
  input: string,
  opts: { allowNegative?: boolean } = {},
): bigint | null {
  let s = input
    .trim()
    .replace(/^(NGN|N|₦)\s*/i, '')
    .replace(/\s+/g, '');
  let neg = false;
  if (s.startsWith('-')) {
    if (!opts.allowNegative) return null;
    neg = true;
    s = s.slice(1);
  }
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ''] = s.replace(/,/g, '').split('.');
  const kobo = BigInt(w!) * 100n + BigInt(f.padEnd(2, '0'));
  return neg ? -kobo : kobo;
}

export const isQuantity = (s: string): boolean =>
  /^\d{1,9}(\.\d{1,3})?$/.test(s.trim()) && Number(s) > 0;
