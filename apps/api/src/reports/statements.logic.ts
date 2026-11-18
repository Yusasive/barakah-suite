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

// --------------------------------------------------------------- cash flow

/** One account's balance at the start and the end of a period, debit-positive (assets and expenses grow with debits). */
export interface BalanceMove {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  subtype: string;
  open: bigint;
  close: bigint;
}
export interface FlowLine {
  id: string;
  code: string;
  name: string;
  amount: bigint;
}

/**
 * The cash flow statement, worked from how every balance in the books moved. Because every entry balances, the movement of
 * all the other accounts explains the movement of cash exactly:
 *
 *   change in cash = net profit, less the increase in every other asset, plus the increase in every liability and in equity.
 *
 * Operating activities start from net profit, add back depreciation (a cost that paid no cash) and carry the change in each
 * working-capital balance: receivables, stock, payables, tax and the like. Investing is money spent on or received from fixed
 * assets. Financing is owner's capital and borrowing. Moves between cash and bank accounts cancel out. `reconciles` is true
 * when the three sections add up to the change in cash, which is a check on the books, not on this function.
 */
export function cashFlow(rows: BalanceMove[], accumulatedDepreciationIds: string[]) {
  const delta = (r: BalanceMove) => r.close - r.open;
  const isCash = (r: BalanceMove) =>
    r.type === 'asset' && (r.subtype === 'cash' || r.subtype === 'bank');
  const cash = rows.filter(isCash);
  const openingCash = sum(cash.map((r) => r.open));
  const closingCash = sum(cash.map((r) => r.close));
  const netProfit = -sum(
    rows.filter((r) => r.type === 'income' || r.type === 'expense').map(delta),
  );
  const moved = rows.filter(
    (r) =>
      (r.type === 'asset' || r.type === 'liability' || r.type === 'equity') &&
      !isCash(r) &&
      delta(r) !== 0n,
  );
  const line = (r: BalanceMove): FlowLine => ({
    id: r.id,
    code: r.code,
    name: r.name,
    amount: -delta(r),
  });
  const isAccum = (r: BalanceMove) => accumulatedDepreciationIds.includes(r.id);
  const isFixed = (r: BalanceMove) =>
    r.type === 'asset' && r.subtype === 'fixed_asset' && !isAccum(r);
  const isFinancing = (r: BalanceMove) =>
    r.type === 'equity' ||
    (r.type === 'liability' && (r.subtype === 'loan' || r.subtype === 'long_term'));
  const section = (xs: BalanceMove[]) => {
    const lines = byCode(xs.map((r) => ({ ...line(r) })));
    return { lines, total: sum(lines.map((l) => l.amount)) };
  };
  const depreciation = section(moved.filter(isAccum));
  const workingCapital = section(
    moved.filter((r) => !isAccum(r) && !isFixed(r) && !isFinancing(r)),
  );
  const investing = section(moved.filter(isFixed));
  const financing = section(moved.filter(isFinancing));
  const operatingTotal = netProfit + depreciation.total + workingCapital.total;
  const netChange = operatingTotal + investing.total + financing.total;
  return {
    openingCash,
    closingCash,
    netProfit,
    operating: { depreciation, workingCapital, total: operatingTotal },
    investing,
    financing,
    netChange,
    reconciles: netChange === closingCash - openingCash,
    cashAccounts: byCode(cash).map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      opening: r.open,
      closing: r.close,
    })),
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
