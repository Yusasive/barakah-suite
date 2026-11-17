/**
 * Pure financial statements built from per-account debit and credit totals (PRD ACC-100 to ACC-103). Money is integer kobo.
 * Nothing here knows about the database: the same functions serve the screens, the PDF and the Excel export, so the three agree.
 */
export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export interface AccountTotals {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  subtype: string;
  debit: bigint;
  credit: bigint;
}

/** Assets and expenses grow with debits; liabilities, equity and income grow with credits. */
export const natural = (a: Pick<AccountTotals, 'type' | 'debit' | 'credit'>): bigint =>
  a.type === 'asset' || a.type === 'expense' ? a.debit - a.credit : a.credit - a.debit;

const sum = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);
const byCode = <T extends { code: string }>(xs: T[]) =>
  [...xs].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

// ------------------------------------------------------------ trial balance

export interface TrialLine {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  debit: bigint;
  credit: bigint;
}
/** Each account's net balance in the debit or the credit column. Debits and credits must total the same. */
export function trialBalance(rows: AccountTotals[]): {
  lines: TrialLine[];
  totalDebit: bigint;
  totalCredit: bigint;
  balanced: boolean;
} {
  const lines = byCode(rows)
    .map((r): TrialLine => {
      const net = r.debit - r.credit;
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        type: r.type,
        debit: net > 0n ? net : 0n,
        credit: net < 0n ? -net : 0n,
      };
    })
    .filter((l) => l.debit !== 0n || l.credit !== 0n);
  const totalDebit = sum(lines.map((l) => l.debit));
  const totalCredit = sum(lines.map((l) => l.credit));
  return { lines, totalDebit, totalCredit, balanced: totalDebit === totalCredit };
}

// --------------------------------------------------------- profit and loss

export interface StatementLine {
  id: string;
  code: string;
  name: string;
  amount: bigint;
}
const section = (
  rows: AccountTotals[],
  type: AccountType,
): { lines: StatementLine[]; total: bigint } => {
  const lines = byCode(rows)
    .filter((r) => r.type === type)
    .map((r): StatementLine => ({ id: r.id, code: r.code, name: r.name, amount: natural(r) }))
    .filter((l) => l.amount !== 0n);
  return { lines, total: sum(lines.map((l) => l.amount)) };
};

/** Income less expenses for a period. Rows are the movement within the period, not cumulative. */
export function profitAndLoss(rows: AccountTotals[]) {
  const income = section(rows, 'income');
  const expenses = section(rows, 'expense');
  // What the goods that were sold cost, kept apart so the statement can show gross profit before running costs.
  const isCost = (l: StatementLine) => rows.find((r) => r.id === l.id)?.subtype === 'cogs';
  const costLines = expenses.lines.filter(isCost);
  const operatingLines = expenses.lines.filter((l) => !isCost(l));
  const costOfSales = { lines: costLines, total: sum(costLines.map((l) => l.amount)) };
  const operating = { lines: operatingLines, total: sum(operatingLines.map((l) => l.amount)) };
  return {
    income,
    expenses,
    costOfSales,
    operating,
    grossProfit: income.total - costOfSales.total,
    netProfit: income.total - expenses.total,
  };
}

// ----------------------------------------------------------- balance sheet

/**
 * Position at a date. Rows are cumulative to that date. Profit not yet closed into equity (this system has no year-end close
 * yet) is shown as "earnings to date", so assets always equal liabilities plus equity as long as the ledger balances.
 */
export function balanceSheet(rows: AccountTotals[]) {
  const assets = section(rows, 'asset');
  const liabilities = section(rows, 'liability');
  const equity = section(rows, 'equity');
  const earnings = section(rows, 'income').total - section(rows, 'expense').total;
  const totalEquity = equity.total + earnings;
  return {
    assets,
    liabilities,
    equity,
    earnings,
    totalEquity,
    totalLiabilitiesAndEquity: liabilities.total + totalEquity,
    balanced: assets.total === liabilities.total + totalEquity,
  };
}

// --------------------------------------------------------------------- VAT

/** Output VAT collected less input VAT paid. Positive means owed to the tax authority; negative means refundable. */
export const vatPosition = (outputVat: bigint, inputVat: bigint) => ({
  outputVat,
  inputVat,
  netPayable: outputVat - inputVat,
});

// ------------------------------------------------------------ general ledger

/** Running balance in the account's natural direction. */
export function runningLedger(
  type: AccountType,
  opening: bigint,
  moves: Array<{ debit: bigint; credit: bigint }>,
): { balances: bigint[]; closing: bigint } {
  const sign = type === 'asset' || type === 'expense' ? 1n : -1n;
  let bal = opening;
  const balances = moves.map((m) => (bal += sign * (m.debit - m.credit)));
  return { balances, closing: bal };
}

/** The first day of the fiscal year that contains `today`, for companies whose year does not start in January. */
export function fiscalYearStart(today: string, startMonth: number): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const year = m >= startMonth ? y : y - 1;
  return `${year}-${String(startMonth).padStart(2, '0')}-01`;
}
