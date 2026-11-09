/**
 * Invoice arithmetic, shared by the API (which posts it) and the web app (which previews it), so what a person sees while typing
 * is what the ledger receives. Money is integer kobo; quantities are thousandths (1.5 = 1500); rates are basis points (7.5% = 750).
 * Every division rounds half up. Nothing here uses floating point.
 */
export const DEFAULT_VAT_BP = 750;

/** a / b rounded half up, for non-negative a and positive b. */
export const divRound = (a: bigint, b: bigint): bigint => (a * 2n + b) / (2n * b);

export interface LineInput {
  quantityMilli: bigint;
  unitPrice: bigint;
  discountBp: number;
  taxRateBp: number;
}
export interface LineAmounts {
  gross: bigint;
  discount: bigint;
  net: bigint;
  vat: bigint;
  total: bigint;
}

export function lineAmounts(l: LineInput): LineAmounts {
  if (l.quantityMilli <= 0n) throw new RangeError('Quantity must be above zero');
  if (l.unitPrice < 0n) throw new RangeError('Price cannot be negative');
  if (!Number.isInteger(l.discountBp) || l.discountBp < 0 || l.discountBp > 10_000)
    throw new RangeError('Discount must be 0 to 100 percent');
  if (!Number.isInteger(l.taxRateBp) || l.taxRateBp < 0 || l.taxRateBp > 10_000)
    throw new RangeError('Tax rate must be 0 to 100 percent');
  const gross = divRound(l.quantityMilli * l.unitPrice, 1000n);
  const discount = divRound(gross * BigInt(l.discountBp), 10_000n);
  const net = gross - discount;
  const vat = divRound(net * BigInt(l.taxRateBp), 10_000n);
  return { gross, discount, net, vat, total: net + vat };
}

export interface Totals {
  gross: bigint;
  discount: bigint;
  net: bigint;
  vat: bigint;
  total: bigint;
}
/** The document's totals are the sum of its lines, so nothing is ever rounded twice. */
export function documentTotals(lines: LineAmounts[]): Totals {
  const t: Totals = { gross: 0n, discount: 0n, net: 0n, vat: 0n, total: 0n };
  for (const l of lines) {
    t.gross += l.gross;
    t.discount += l.discount;
    t.net += l.net;
    t.vat += l.vat;
    t.total += l.total;
  }
  return t;
}

/** "1.5" becomes 1500 thousandths. Decimal text in, integer out. */
export function toMilli(q: string): bigint {
  const [w, f = ''] = q.split('.');
  return BigInt(w!) * 1000n + BigInt(f.padEnd(3, '0'));
}
