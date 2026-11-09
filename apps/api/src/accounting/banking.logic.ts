import { createHash } from 'node:crypto';

/**
 * Pure rules for bank statements and reconciliation (PRD ACC-082, ACC-083). Money is integer kobo, signed from the bank's point
 * of view: money in is positive, money out is negative. A ledger line on a bank account is debit minus credit, so it has the same sign.
 */

// ------------------------------------------------------------------ parsing

/** "1,234.50", "₦1,234.5", "(500.00)", "500.00 DR", "-500" become kobo. Empty is null. Anything else is an error, never a guess. */
export function parseMoney(raw: string | undefined | null): bigint | null {
  if (raw === undefined || raw === null) return null;
  let s = raw.trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  const tail = /\s*(CR|DR)\.?$/i.exec(s);
  if (tail) {
    if (tail[1]!.toUpperCase() === 'DR') neg = !neg;
    s = s.slice(0, tail.index);
  }
  s = s.replace(/^(NGN|N|₦)\s*/i, '').replace(/\s/g, '');
  if (s.startsWith('-')) {
    neg = !neg;
    s = s.slice(1);
  } else if (s.startsWith('+')) s = s.slice(1);
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(s))
    throw new RangeError(`"${raw}" is not an amount`);
  const [w, f = ''] = s.replace(/,/g, '').split('.');
  const kobo = BigInt(w!) * 100n + BigInt(f.padEnd(2, '0'));
  return neg ? -kobo : kobo;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export type DateOrder = 'dmy' | 'mdy';

function ymd(y: number, m: number, d: number): string {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d)
    throw new RangeError('not a real date');
  return dt.toISOString().slice(0, 10);
}

/** 2026-11-05, 05/11/2026, 05-11-26, 5.11.2026, 05-Nov-2026 and "5 November 2026" become YYYY-MM-DD. Day first unless told otherwise (Nigerian banks). */
export function parseDate(raw: string, order: DateOrder = 'dmy'): string {
  const s = raw.trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?.*$/, ''); // a time of day after the date is ignored
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  try {
    if (m) return ymd(+m[1]!, +m[2]!, +m[3]!);
    m = /^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/. ,]+(\d{2}|\d{4})$/.exec(s);
    if (m) {
      const mo = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1;
      if (!mo) throw new RangeError('month');
      return ymd(m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, mo, +m[1]!);
    }
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s);
    if (m) {
      const [a, b] = [+m[1]!, +m[2]!];
      return ymd(
        m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!,
        order === 'dmy' ? b : a,
        order === 'dmy' ? a : b,
      );
    }
  } catch {
    /* fall through to the error below */
  }
  throw new RangeError(`"${raw}" is not a date`);
}

/** Splits CSV text into rows. Handles quotes, commas inside quotes, doubled quotes, CRLF, a BOM, and ; or tab separators. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // a byte-order mark some banks' files start with
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t']
    .map((d) => [d, first.split(d).length] as const)
    .sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (quoted) throw new RangeError('The file has an opening quote that is never closed');
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

export interface StatementRow {
  date: string;
  description: string;
  reference: string | null;
  amount: bigint;
  balance: bigint | null;
}
export interface RowProblem {
  line: number;
  problem: string;
}

const HEADERS: Record<string, string[]> = {
  date: [
    'date',
    'transaction date',
    'trans date',
    'txn date',
    'value date',
    'posting date',
    'post date',
  ],
  description: [
    'description',
    'narration',
    'narrative',
    'details',
    'transaction details',
    'remarks',
    'particulars',
  ],
  reference: [
    'reference',
    'ref',
    'ref no',
    'reference number',
    'transaction reference',
    'cheque no',
    'document no',
  ],
  debit: ['debit', 'debits', 'withdrawal', 'withdrawals', 'money out', 'paid out', 'dr'],
  credit: ['credit', 'credits', 'deposit', 'deposits', 'money in', 'paid in', 'cr'],
  amount: ['amount', 'transaction amount'],
  balance: ['balance', 'running balance', 'closing balance'],
};
const norm = (s: string) => s.trim().toLowerCase().replace(/[._]/g, ' ').replace(/\s+/g, ' ');

/** Turns CSV rows into statement rows by recognising the header, so the same code reads most banks' exports. All problems are reported together. */
export function readStatement(
  rows: string[][],
  order: DateOrder = 'dmy',
): { rows: StatementRow[]; problems: RowProblem[] } {
  const headerAt = rows.findIndex((r) => {
    const n = r.map(norm);
    return (
      n.some((c) => HEADERS.date!.includes(c)) &&
      (n.some((c) => HEADERS.credit!.includes(c) || HEADERS.debit!.includes(c)) ||
        n.some((c) => HEADERS.amount!.includes(c)))
    );
  });
  if (headerAt < 0)
    return {
      rows: [],
      problems: [
        {
          line: 1,
          problem:
            'No header row found. The file needs a Date column and either Debit and Credit columns or an Amount column',
        },
      ],
    };
  const head = rows[headerAt]!.map(norm);
  const col = (k: string) => head.findIndex((c) => HEADERS[k]!.includes(c));
  const idx = {
    date: col('date'),
    description: col('description'),
    reference: col('reference'),
    debit: col('debit'),
    credit: col('credit'),
    amount: col('amount'),
    balance: col('balance'),
  };
  const out: StatementRow[] = [];
  const problems: RowProblem[] = [];
  rows.slice(headerAt + 1).forEach((r, n) => {
    const line = headerAt + 2 + n;
    const get = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
    if (!get(idx.date)) return; // totals and footers have no date
    try {
      const date = parseDate(get(idx.date), order);
      let amount: bigint;
      if (idx.debit >= 0 || idx.credit >= 0) {
        const dr = parseMoney(get(idx.debit)) ?? 0n;
        const cr = parseMoney(get(idx.credit)) ?? 0n;
        if (dr !== 0n && cr !== 0n) throw new RangeError('Both debit and credit are filled in');
        amount = cr !== 0n ? cr : -dr;
        if (dr < 0n || cr < 0n) amount = cr - dr; // some banks print debits as negatives
      } else amount = parseMoney(get(idx.amount)) ?? 0n;
      if (amount === 0n) throw new RangeError('The amount is empty or zero');
      out.push({
        date,
        description: get(idx.description) || '(no description)',
        reference: get(idx.reference) || null,
        amount,
        balance: parseMoney(get(idx.balance)),
      });
    } catch (e) {
      problems.push({ line, problem: (e as Error).message });
    }
  });
  if (!out.length && !problems.length)
    problems.push({ line: headerAt + 2, problem: 'The file has a header but no transactions' });
  return { rows: out, problems };
}

/**
 * Identifies a line so re-importing a file adds nothing new. Two genuinely identical lines in one file (two N500 POS sales the same day)
 * are told apart by their order, so both are kept.
 */
export function fingerprints(rows: StatementRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = [
      r.date,
      r.amount.toString(),
      r.description.trim().toLowerCase().replace(/\s+/g, ' '),
      (r.reference ?? '').trim().toLowerCase(),
    ].join('|');
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return createHash('sha256').update(`${base}|${n}`).digest('hex');
  });
}

// ------------------------------------------------------------------ matching

export interface StmtLine {
  id: string;
  date: string;
  amount: bigint;
  description: string;
  reference: string | null;
}
export interface BookLine {
  id: string;
  date: string;
  amount: bigint;
  memo: string | null;
}
export interface Candidate {
  bookId: string;
  score: number;
  daysApart: number;
  reason: string;
}

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) =>
  Math.abs(Math.round((Date.parse(a) - Date.parse(b)) / DAY));
/** Reference-like tokens only: they must contain a digit (RCT-00007, INV-1042, TRX9981). Plain words such as "from" or "transfer" say nothing. */
const words = (s: string | null) =>
  ((s ?? '').toLowerCase().match(/[a-z0-9-]{4,}/g) ?? []).filter((w) => /\d/.test(w));

/** Ledger lines that could be this statement line: same amount, within the window, best first. The amount must be exactly equal. */
export function candidates(s: StmtLine, book: BookLine[], windowDays = 7): Candidate[] {
  const sw = new Set([...words(s.description), ...words(s.reference)]);
  return book
    .filter((b) => b.amount === s.amount && daysBetween(b.date, s.date) <= windowDays)
    .map((b) => {
      const d = daysBetween(b.date, s.date);
      const shared = words(b.memo).filter((w) => sw.has(w));
      return {
        bookId: b.id,
        daysApart: d,
        score: 100 - d * 10 + (shared.length ? 30 : 0),
        reason: shared.length
          ? `same amount, ${d} day${d === 1 ? '' : 's'} apart, mentions ${shared[0]}`
          : `same amount, ${d} day${d === 1 ? '' : 's'} apart`,
      };
    })
    .sort(
      (x, y) => y.score - x.score || x.daysApart - y.daysApart || (x.bookId < y.bookId ? -1 : 1),
    );
}

/**
 * Pairs that can be matched without asking: the statement line has exactly one possible ledger line within a few days and that
 * ledger line has no other claimant. Anything ambiguous is left for a person.
 */
export function autoMatch(
  stmt: StmtLine[],
  book: BookLine[],
  windowDays = 3,
): Array<{ lineId: string; bookId: string }> {
  const cands = new Map(stmt.map((s) => [s.id, candidates(s, book, windowDays)]));
  const claims = new Map<string, number>();
  for (const cs of cands.values())
    for (const c of cs) claims.set(c.bookId, (claims.get(c.bookId) ?? 0) + 1);
  const out: Array<{ lineId: string; bookId: string }> = [];
  for (const [lineId, cs] of cands)
    if (cs.length === 1 && claims.get(cs[0]!.bookId) === 1)
      out.push({ lineId, bookId: cs[0]!.bookId });
  return out;
}

// ----------------------------------------------------------- reconciliation

export interface ReconInput {
  statementBalance: bigint;
  /** Net of every ledger line on the account up to the date. */
  ledgerBalance: bigint;
  /** Net of ledger lines up to the date not yet cleared against the statement (cheques not presented, deposits in transit). */
  ledgerUnmatched: bigint;
  /** Net of statement lines up to the date not yet booked (bank charges, interest, direct credits). */
  statementUnmatched: bigint;
}
/**
 * The bank's balance plus what we have booked but the bank has not yet seen must equal our balance plus what the bank has
 * done that we have not yet booked. Zero means reconciled.
 */
export const reconciliationDifference = (r: ReconInput): bigint =>
  r.statementBalance + r.ledgerUnmatched - (r.ledgerBalance + r.statementUnmatched);
