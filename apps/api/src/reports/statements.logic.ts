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

export const vatPosition = (outputVat: bigint, inputVat: bigint) => ({
  outputVat,
  inputVat,
  netPayable: outputVat - inputVat,
});

// ------------------------------------------------------------ general ledger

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

export function fiscalYearStart(today: string, startMonth: number): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const year = m >= startMonth ? y : y - 1;
  return `${year}-${String(startMonth).padStart(2, '0')}-01`;
}
