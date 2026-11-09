import type { PostingLine } from '../core/ledger/domain/posting.js';

/**
 * Pure rules for sales documents (PRD ACC-040 to ACC-045). Money is integer kobo; quantities are thousandths (1.5 = 1500);
 * rates are basis points (7.5% = 750). Every division rounds half up, so the printed document and the ledger always agree.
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

export type InvoiceStatus =
  | 'draft'
  | 'submitted'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'cancelled';

/** Payment status is derived, never stored (ACC-042): it cannot drift from the allocations. */
export function invoiceStatus(i: {
  issued: boolean;
  cancelled: boolean;
  total: bigint;
  settled: bigint;
  dueDate: string;
  today: string;
}): InvoiceStatus {
  if (i.cancelled) return 'cancelled';
  if (!i.issued) return 'draft';
  if (i.settled >= i.total) return 'paid';
  if (i.dueDate < i.today) return 'overdue';
  return i.settled > 0n ? 'partially_paid' : 'submitted';
}

export type Bucket = 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'over_90';
export const BUCKETS: Bucket[] = ['current', 'd1_30', 'd31_60', 'd61_90', 'over_90'];
const DAY = 86_400_000;
export function ageingBucket(dueDate: string, asOf: string): Bucket {
  const late = Math.floor((Date.parse(asOf) - Date.parse(dueDate)) / DAY);
  if (late <= 0) return 'current';
  if (late <= 30) return 'd1_30';
  if (late <= 60) return 'd31_60';
  if (late <= 90) return 'd61_90';
  return 'over_90';
}

/** Receivable up, revenue and output VAT up. Revenue is net of discount. */
export function invoiceLines(t: Totals, contactId: string, branchId?: string): PostingLine[] {
  return [
    { accountKey: 'AR_CONTROL', debit: t.total, contactId, branchId },
    { accountKey: 'SALES_REVENUE', credit: t.net, branchId },
    ...(t.vat > 0n ? [{ accountKey: 'VAT_OUTPUT', credit: t.vat, branchId }] : []),
  ];
}
/** A credit note is the invoice's mirror image. */
export function creditNoteLines(t: Totals, contactId: string, branchId?: string): PostingLine[] {
  return [
    ...(t.net > 0n ? [{ accountKey: 'SALES_REVENUE', debit: t.net, branchId }] : []),
    ...(t.vat > 0n ? [{ accountKey: 'VAT_OUTPUT', debit: t.vat, branchId }] : []),
    { accountKey: 'AR_CONTROL', credit: t.total, contactId, branchId },
  ];
}
export const METHODS = ['cash', 'bank_transfer', 'cheque', 'card', 'pos', 'mobile_money'] as const;
export type Method = (typeof METHODS)[number];
/** Cash goes to the cash account; everything else lands in the bank account until reconciliation says otherwise. */
/** Where money held in this way sits: the cash account, a named bank account (by its ledger code), or the main bank account. */
const holding = (
  method: Method,
  bankCode?: string,
): Pick<PostingLine, 'accountKey' | 'accountCode'> =>
  method === 'cash'
    ? { accountKey: 'CASH' }
    : bankCode
      ? { accountCode: bankCode }
      : { accountKey: 'BANK_DEFAULT' };

export const receiptLines = (
  amount: bigint,
  method: Method,
  contactId: string,
  branchId?: string,
  bankCode?: string,
): PostingLine[] => [
  { ...holding(method, bankCode), debit: amount, branchId },
  { accountKey: 'AR_CONTROL', credit: amount, contactId, branchId },
];

/** Splits a receipt across invoices, oldest due first, never above what each still owes. Whatever is left is customer credit. */
export function autoAllocate(
  amount: bigint,
  owing: Array<{ id: string; due: string; outstanding: bigint }>,
): { allocations: Array<{ id: string; amount: bigint }>; unallocated: bigint } {
  let left = amount;
  const allocations: Array<{ id: string; amount: bigint }> = [];
  for (const o of [...owing]
    .filter((x) => x.outstanding > 0n)
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.id < b.id ? -1 : 1))) {
    if (left <= 0n) break;
    const take = left < o.outstanding ? left : o.outstanding;
    allocations.push({ id: o.id, amount: take });
    left -= take;
  }
  return { allocations, unallocated: left };
}

// ------------------------------------------------------------------ purchases

/** A cost, by the account (code) it belongs to. */
export interface CostPart {
  code: string;
  net: bigint;
}
/** Costs and input VAT up, payable up. Costs for the same account are combined into one line. */
export function billPostingLines(
  parts: CostPart[],
  vat: bigint,
  total: bigint,
  contactId: string,
  branchId?: string,
): PostingLine[] {
  const byCode = new Map<string, bigint>();
  for (const p of parts) byCode.set(p.code, (byCode.get(p.code) ?? 0n) + p.net);
  return [
    ...[...byCode.entries()]
      .filter(([, n]) => n > 0n)
      .map(([code, net]): PostingLine => ({ accountCode: code, debit: net, branchId })),
    ...(vat > 0n ? [{ accountKey: 'VAT_INPUT', debit: vat, branchId }] : []),
    { accountKey: 'AP_CONTROL', credit: total, contactId, branchId },
  ];
}
/** A supplier credit note is the bill's mirror image. */
export function supplierCreditPostingLines(
  parts: CostPart[],
  vat: bigint,
  total: bigint,
  contactId: string,
  branchId?: string,
): PostingLine[] {
  const byCode = new Map<string, bigint>();
  for (const p of parts) byCode.set(p.code, (byCode.get(p.code) ?? 0n) + p.net);
  return [
    { accountKey: 'AP_CONTROL', debit: total, contactId, branchId },
    ...[...byCode.entries()]
      .filter(([, n]) => n > 0n)
      .map(([code, net]): PostingLine => ({ accountCode: code, credit: net, branchId })),
    ...(vat > 0n ? [{ accountKey: 'VAT_INPUT', credit: vat, branchId }] : []),
  ];
}
/** Paying a supplier: payable down, cash or bank down. */
export const supplierPaymentLines = (
  amount: bigint,
  method: Method,
  contactId: string,
  branchId?: string,
  bankCode?: string,
): PostingLine[] => [
  { accountKey: 'AP_CONTROL', debit: amount, contactId, branchId },
  { ...holding(method, bankCode), credit: amount, branchId },
];
/** Paying out a requisition: the expense up, cash or bank down. */
export const requisitionLines = (
  amount: bigint,
  code: string,
  method: Method,
  branchId?: string,
  bankCode?: string,
): PostingLine[] => [
  { accountCode: code, debit: amount, branchId },
  { ...holding(method, bankCode), credit: amount, branchId },
];
