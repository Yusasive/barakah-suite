import { documentTotals, lineAmounts, toMilli } from '@barakah/contracts';
import { formatNaira, isQuantity, parseNairaToKobo } from '@barakah/ui';

/** The invoice form's state and its arithmetic. The sums come from the same code the API posts with. */
export interface FormLine {
  key: string;
  description: string;
  quantity: string;
  unitPrice: string; // naira text, as typed
  discountPercent: string;
  vatPercent: string;
  /** The catalogue item picked for this line, so its cost is saved with the sale. Empty for a typed description. */
  itemId?: string;
}
export const blankLine = (): FormLine => ({
  key: crypto.randomUUID(),
  description: '',
  quantity: '1',
  unitPrice: '',
  discountPercent: '0',
  vatPercent: '7.5',
});

/** "7.5" becomes 750 basis points; anything that is not a percentage between 0 and 100 with at most two decimals is null. */
export function percentToBp(text: string): number | null {
  const t = text.trim().replace(/%$/, '');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  const bp = Number(w) * 100 + Number(f.padEnd(2, '0'));
  return bp >= 0 && bp <= 10_000 ? bp : null;
}
export const bpToPercent = (bp: number): string =>
  bp % 100 === 0 ? String(bp / 100) : (bp / 100).toFixed(2).replace(/0$/, '');

export interface LineCheck {
  ok: boolean;
  problem?: string;
  amounts?: ReturnType<typeof lineAmounts>;
  payload?: {
    description: string;
    quantity: string;
    unitPrice: string;
    discountBp: number;
    taxRateBp: number;
    itemId?: string;
  };
}

export function checkLine(l: FormLine): LineCheck {
  if (!l.description.trim()) return { ok: false, problem: 'Say what this line is for.' };
  if (!isQuantity(l.quantity))
    return { ok: false, problem: 'Quantity must be above zero, with up to three decimals.' };
  const price = parseNairaToKobo(l.unitPrice);
  if (price === null)
    return { ok: false, problem: 'Enter the price as an amount, for example 1,500.00.' };
  const discountBp = percentToBp(l.discountPercent);
  if (discountBp === null)
    return { ok: false, problem: 'Discount must be a percentage from 0 to 100.' };
  const taxRateBp = percentToBp(l.vatPercent);
  if (taxRateBp === null) return { ok: false, problem: 'VAT must be a percentage from 0 to 100.' };
  const amounts = lineAmounts({
    quantityMilli: toMilli(l.quantity.trim()),
    unitPrice: price,
    discountBp,
    taxRateBp,
  });
  return {
    ok: true,
    amounts,
    payload: {
      description: l.description.trim(),
      quantity: l.quantity.trim(),
      unitPrice: price.toString(),
      discountBp,
      taxRateBp,
      ...(l.itemId ? { itemId: l.itemId } : {}),
    },
  };
}

export function previewTotals(lines: FormLine[]) {
  const checks = lines.map(checkLine);
  const good = checks.flatMap((c) => (c.amounts ? [c.amounts] : []));
  return {
    checks,
    totals: documentTotals(good),
    allValid: checks.length > 0 && checks.every((c) => c.ok),
  };
}

/** Today's date in Lagos as YYYY-MM-DD: the day a Nigerian business means by "today". */
export const lagosToday = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(now);
export const monthStart = (today: string): string => `${today.slice(0, 7)}-01`;

/** 2026-11-07 becomes "7 Nov 2026". */
export function showDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const MONTHS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** A date plus a number of days, as YYYY-MM-DD, without any time-zone drift. */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * A scanned item into the sale's lines: one more of it when it is already there, otherwise into the first empty line, otherwise
 * a new line, priced from the item.
 */
export function addScanned(
  lines: FormLine[],
  item: { name: string; unitPrice: string; taxRateBp: number },
  blank: () => FormLine = blankLine,
): FormLine[] {
  const name = item.name.trim().toLowerCase();
  const same = lines.find((l) => l.description.trim().toLowerCase() === name);
  if (same) {
    const q = Number(same.quantity);
    const next = Number.isFinite(q) && q >= 0 ? String(Math.round((q + 1) * 1000) / 1000) : '1';
    return lines.map((l) => (l.key === same.key ? { ...l, quantity: next } : l));
  }
  const filled = {
    description: item.name,
    quantity: '1',
    unitPrice: formatNaira(item.unitPrice, { symbol: false }),
    vatPercent: bpToPercent(item.taxRateBp),
  };
  const empty = lines.find((l) => !l.description.trim() && !l.unitPrice.trim());
  if (empty) return lines.map((l) => (l.key === empty.key ? { ...l, ...filled } : l));
  return [...lines, { ...blank(), ...filled }];
}
