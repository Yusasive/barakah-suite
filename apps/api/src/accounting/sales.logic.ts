import type { PostingLine } from '../core/ledger/domain/posting.js';

/**
 * Pure rules for sales documents (PRD ACC-040 to ACC-045). Money is integer kobo; quantities are thousandths (1.5 = 1500);
 * rates are basis points (7.5% = 750). Every division rounds half up, so the printed document and the ledger always agree.
 */
export {
  DEFAULT_VAT_BP,
  divRound,
  documentTotals,
  lineAmounts,
  type LineAmounts,
  type LineInput,
  type Totals,
} from '@barakah/contracts';
import type { Totals } from '@barakah/contracts';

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

/** Divides an amount in proportion to weights, to the kobo: the last share takes whatever rounding leaves. */
export function spreadByWeight(total: bigint, weights: bigint[]): bigint[] {
  const sum = weights.reduce((s, w) => s + w, 0n);
  if (sum <= 0n) return weights.map((_, i) => (i === 0 ? total : 0n));
  let left = total;
  return weights.map((w, i) => {
    const share = i === weights.length - 1 ? left : (total * w) / sum;
    left -= share;
    return share;
  });
}

/**
 * Receivable up, revenue and output VAT up. Revenue is net of discount, and is earned when the invoice is issued, whether or not
 * it has been paid. `cost` is what the goods on it cost the business: that becomes cost of goods sold, and stock goes down by the
 * same amount. Payments later move cash against the receivable and never touch revenue.
 */
export function invoiceLines(
  t: Totals,
  contactId: string,
  branchId?: string,
  cost: bigint = 0n,
  /** Revenue by account, when lines were written to different income accounts. A missing code is the default sales revenue account. */
  revenue?: Array<{ accountCode?: string; net: bigint }>,
): PostingLine[] {
  const earned: PostingLine[] = revenue?.length
    ? revenue
        .filter((r) => r.net > 0n)
        .map((r) =>
          r.accountCode
            ? { accountCode: r.accountCode, credit: r.net, branchId }
            : { accountKey: 'SALES_REVENUE', credit: r.net, branchId },
        )
    : [{ accountKey: 'SALES_REVENUE', credit: t.net, branchId }];
  return [
    { accountKey: 'AR_CONTROL', debit: t.total, contactId, branchId },
    ...earned,
    ...(t.vat > 0n ? [{ accountKey: 'VAT_OUTPUT', credit: t.vat, branchId }] : []),
    ...(cost > 0n
      ? [
          { accountKey: 'COGS', debit: cost, branchId },
          { accountKey: 'INVENTORY', credit: cost, branchId },
        ]
      : []),
  ];
}
/** A credit note is the invoice's mirror image. */
export function creditNoteLines(
  t: Totals,
  contactId: string,
  branchId?: string,
  /** How the invoice's revenue was spread over income accounts (by amount), so the credit reverses it the same way. */
  revenue?: Array<{ accountCode?: string; net: bigint }>,
): PostingLine[] {
  const one = (code: string | undefined, amount: bigint): PostingLine =>
    code
      ? { accountCode: code, debit: amount, branchId }
      : { accountKey: 'SALES_REVENUE', debit: amount, branchId };
  const debits: PostingLine[] =
    t.net <= 0n
      ? []
      : revenue && revenue.length > 1
        ? spreadByWeight(
            t.net,
            revenue.map((r) => r.net),
          )
            .map((amount, i) => one(revenue[i]!.accountCode, amount))
            .filter((l) => (l.debit ?? 0n) > 0n)
        : [one(revenue?.[0]?.accountCode, t.net)];
  return [
    ...debits,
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
