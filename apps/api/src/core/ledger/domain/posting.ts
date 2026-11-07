import { DomainError } from '../../../common/domain-error.js';

/** One side of an entry. Give exactly one of accountKey (a tenant mapping such as AR_CONTROL) or accountCode. */
export interface PostingLine {
  accountKey?: string;
  accountCode?: string;
  debit?: bigint;
  credit?: bigint;
  contactId?: string;
  projectId?: string;
  fundId?: string;
  branchId?: string;
  memo?: string;
}

export interface PostingRequest {
  entryDate: string; // YYYY-MM-DD
  sourceType: string;
  sourceId: string;
  branchId?: string;
  currency: string;
  memo?: string;
  postedBy?: string;
  lines: PostingLine[];
}

export interface NormalLine extends PostingLine {
  debit: bigint;
  credit: bigint;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const err = (code: string, msg: string, status = 422) => new DomainError(code, status, msg);

/** Pure checks that need no database. Returns lines with both amounts set, so callers never handle undefined. */
export function validatePosting(req: PostingRequest): NormalLine[] {
  if (!DATE.test(req.entryDate) || Number.isNaN(Date.parse(req.entryDate)))
    throw err('INVALID_DATE', 'Entry date must be a real date (YYYY-MM-DD)');
  if (!/^[A-Z]{3}$/.test(req.currency))
    throw err('INVALID_CURRENCY', 'Currency must be a 3-letter code');
  if (!req.sourceType.trim()) throw err('INVALID_SOURCE', 'A posting needs a source type');
  if (req.lines.length < 2) throw err('TOO_FEW_LINES', 'An entry needs at least two lines');

  let debits = 0n;
  let credits = 0n;
  const lines = req.lines.map((l, i): NormalLine => {
    const debit = l.debit ?? 0n;
    const credit = l.credit ?? 0n;
    if (debit < 0n || credit < 0n)
      throw err('INVALID_AMOUNT', `Line ${i + 1}: amounts cannot be negative`);
    if ((debit === 0n) === (credit === 0n))
      throw err('INVALID_AMOUNT', `Line ${i + 1}: use exactly one of debit or credit, above zero`);
    if (Boolean(l.accountKey) === Boolean(l.accountCode))
      throw err('INVALID_ACCOUNT', `Line ${i + 1}: give either accountKey or accountCode`);
    debits += debit;
    credits += credit;
    return { ...l, debit, credit };
  });
  if (debits !== credits)
    throw err('UNBALANCED_ENTRY', `Debits (${debits}) must equal credits (${credits})`);
  return lines;
}

/** Mirror lines for a reversal: debits and credits swap, everything else is kept. */
export function mirrorLines<T extends { debit: bigint; credit: bigint }>(lines: T[]): T[] {
  return lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
}
