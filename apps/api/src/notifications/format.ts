export function formatNaira(kobo: string | bigint | null | undefined): string {
  if (kobo === null || kobo === undefined) return '';
  const v = BigInt(kobo);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}₦${whole}.${(abs % 100n).toString().padStart(2, '0')}`;
}
