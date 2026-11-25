/**
 * Pure Payroll calculation engine (M4-S3: PAY-001 .. PAY-012).
 *
 * - Safe recursive-descent expression parser for salary formulas (NO eval / Function).
 * - Versioned Nigerian statutory calculations (PITA PAYE bands + CRA + 1% min tax,
 *   PRA 2014 8%/10% pension on pensionable earnings, NHF 2.5% on basic).
 * - All monetary inputs and outputs are integer kobo (bigint).
 */

export interface PayeBand {
  /** Annual band width in kobo, or null for the top open-ended band. */
  widthAnnualKobo: bigint | null;
  /** Rate in basis points (e.g. 700 = 7%). */
  rateBps: number;
}

export interface StatutoryRule {
  payeBands: PayeBand[];
  craFixedKobo: bigint;
  craMinPctBps: number;
  craGrossPctBps: number;
  minTaxBps: number;
  pensionEmployeeBps: number;
  pensionEmployerBps: number;
  nhfEmployeeBps: number;
  nhfEnabled: boolean;
}

/**
 * Default Nigerian statutory table (PITA 2011 / Finance Act 2020 / PRA 2014 / NHF).
 * PRD PAY-003: shipped unverified ("to be confirmed by your tax adviser") until an accountant verifies it.
 */
export const DEFAULT_NIGERIA_STATUTORY: StatutoryRule = {
  payeBands: [
    { widthAnnualKobo: 30_000_000n, rateBps: 700 }, // First ₦300,000 @ 7%
    { widthAnnualKobo: 30_000_000n, rateBps: 1100 }, // Next  ₦300,000 @ 11%
    { widthAnnualKobo: 50_000_000n, rateBps: 1500 }, // Next  ₦500,000 @ 15%
    { widthAnnualKobo: 50_000_000n, rateBps: 1900 }, // Next  ₦500,000 @ 19%
    { widthAnnualKobo: 160_000_000n, rateBps: 2100 }, // Next  ₦1,600,000 @ 21%
    { widthAnnualKobo: null, rateBps: 2400 }, // Above ₦3,200,000 @ 24%
  ],
  craFixedKobo: 20_000_000n, // ₦200,000 / year
  craMinPctBps: 100, // 1% of annual gross
  craGrossPctBps: 2000, // 20% of annual gross
  minTaxBps: 100, // 1% minimum tax
  pensionEmployeeBps: 800, // 8% of pensionable pay (B+H+T)
  pensionEmployerBps: 1000, // 10% of pensionable pay (B+H+T)
  nhfEmployeeBps: 250, // 2.5% of basic pay
  nhfEnabled: true,
};

/** Half-up integer division for non-negative bigints. */
export function divHalfUp(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new Error('Division by zero');
  if (num <= 0n) return 0n;
  return (num + den / 2n) / den;
}

/** Basis-point percentage of a kobo amount, rounded half-up. */
export function bpsOf(amount: bigint, bps: number): bigint {
  if (amount <= 0n || bps <= 0) return 0n;
  return divHalfUp(amount * BigInt(bps), 10_000n);
}

// --------------------------------------------------------------------------- Safe Formula Parser (PAY-001)

type Token =
  | { type: 'num'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '(' | ')' | ',' };

const ALLOWED_FUNCS = new Set(['min', 'max', 'round']);

function tokenize(expr: string): Token[] {
  if (expr.length > 300) throw new Error('Formula is too long (max 300 characters)');
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let start = i;
      let dots = 0;
      while (i < expr.length && /[0-9.]/.test(expr[i]!)) {
        if (expr[i] === '.') dots++;
        i++;
      }
      if (dots > 1) throw new Error(`Invalid number at position ${start + 1}`);
      const num = Number(expr.slice(start, i));
      if (!Number.isFinite(num)) throw new Error(`Invalid number at position ${start + 1}`);
      tokens.push({ type: 'num', value: num });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let start = i;
      while (i < expr.length && /[A-Za-z0-9_]/.test(expr[i]!)) i++;
      tokens.push({ type: 'ident', value: expr.slice(start, i).toLowerCase() });
      continue;
    }
    if (
      ch === '+' ||
      ch === '-' ||
      ch === '*' ||
      ch === '/' ||
      ch === '(' ||
      ch === ')' ||
      ch === ','
    ) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`Unsupported character "${ch}" in formula`);
  }
  if (tokens.length === 0) throw new Error('Formula cannot be empty');
  return tokens;
}

/**
 * Evaluates a safe arithmetic formula against named kobo variables (e.g. `basic * 0.10`, `min(basic * 0.15, 5000000)`).
 * Variables are passed in kobo (as bigint); numeric literals are treated as dimensionless multipliers or kobo as written.
 * Returns a non-negative integer kobo value.
 */
export function evaluateFormula(expr: string, vars: Record<string, bigint>): bigint {
  const tokens = tokenize(expr);
  const env = new Map<string, number>();
  for (const [k, v] of Object.entries(vars)) env.set(k.toLowerCase(), Number(v));

  let pos = 0;
  let depth = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpr(): number {
    let left = parseTerm();
    while (
      (peek()?.type === 'op' && (peek() as { value: string }).value === '+') ||
      (peek()?.type === 'op' && (peek() as { value: string }).value === '-')
    ) {
      const op = (consume() as { value: '+' | '-' }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseUnary();
    while (
      peek()?.type === 'op' &&
      ((peek() as { value: string }).value === '*' || (peek() as { value: string }).value === '/')
    ) {
      const op = (consume() as { value: '*' | '/' }).value;
      const right = parseUnary();
      if (op === '/') {
        if (right === 0) throw new Error('Division by zero in formula');
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parseUnary(): number {
    if (peek()?.type === 'op' && (peek() as { value: string }).value === '-') {
      consume();
      return -parseUnary();
    }
    if (peek()?.type === 'op' && (peek() as { value: string }).value === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of formula');
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    if (tok.type === 'ident') {
      consume();
      if (peek()?.type === 'op' && (peek() as { value: string }).value === '(') {
        if (!ALLOWED_FUNCS.has(tok.value)) {
          throw new Error(`Unknown function "${tok.value}" in formula`);
        }
        if (++depth > 16) throw new Error('Formula nesting too deep');
        consume(); // '('
        const args: number[] = [];
        if (!(peek()?.type === 'op' && (peek() as { value: string }).value === ')')) {
          args.push(parseExpr());
          while (peek()?.type === 'op' && (peek() as { value: string }).value === ',') {
            consume();
            args.push(parseExpr());
          }
        }
        if (!(peek()?.type === 'op' && (peek() as { value: string }).value === ')')) {
          throw new Error(`Missing closing parenthesis for ${tok.value}()`);
        }
        consume(); // ')'
        depth--;
        if (tok.value === 'round') {
          if (args.length !== 1) throw new Error('round() expects 1 argument');
          return Math.round(args[0]!);
        }
        if (args.length < 2) throw new Error(`${tok.value}() expects at least 2 arguments`);
        return tok.value === 'min' ? Math.min(...args) : Math.max(...args);
      }
      if (!env.has(tok.value)) {
        throw new Error(`Unknown variable "${tok.value}" in formula`);
      }
      return env.get(tok.value)!;
    }
    if (tok.type === 'op' && tok.value === '(') {
      if (++depth > 16) throw new Error('Formula nesting too deep');
      consume();
      const val = parseExpr();
      if (!(peek()?.type === 'op' && (peek() as { value: string }).value === ')')) {
        throw new Error('Unclosed parenthesis in formula');
      }
      consume();
      depth--;
      return val;
    }
    throw new Error('Unexpected token in formula');
  }

  const result = parseExpr();
  if (pos < tokens.length) throw new Error('Unexpected trailing tokens in formula');
  if (!Number.isFinite(result)) throw new Error('Formula did not produce a finite number');
  return result <= 0 ? 0n : BigInt(Math.round(result));
}

/** Validates a formula string using dummy variables (`basic`, `gross`). Returns an error message or null. */
export function validateFormula(expr: string, extraVars: string[] = []): string | null {
  const vars: Record<string, bigint> = { basic: 10_000_000n, gross: 20_000_000n };
  for (const v of extraVars) vars[v.toLowerCase()] = 1_000_000n;
  try {
    evaluateFormula(expr, vars);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

// --------------------------------------------------------------------------- Statutory PAYE (Nigeria PITA)

/**
 * Computes monthly PAYE in kobo from monthly taxable pay and monthly tax-exempt statutory reliefs
 * (employee pension + NHF) using the versioned statutory table.
 */
export function calculateMonthlyPaye(
  monthlyTaxableKobo: bigint,
  monthlyReliefsKobo: bigint,
  rule: StatutoryRule,
): bigint {
  if (monthlyTaxableKobo <= 0n) return 0n;

  const annualGross = monthlyTaxableKobo * 12n;
  const annualReliefs = monthlyReliefsKobo * 12n;
  const grossAfterReliefs = annualGross > annualReliefs ? annualGross - annualReliefs : 0n;

  // Consolidated Relief Allowance (CRA): max(fixed, minPct% of gross) + grossPct% of gross
  const minPart = bpsOf(grossAfterReliefs, rule.craMinPctBps);
  const fixedOrMin = rule.craFixedKobo > minPart ? rule.craFixedKobo : minPart;
  const cra = fixedOrMin + bpsOf(grossAfterReliefs, rule.craGrossPctBps);

  let chargeable = grossAfterReliefs > cra ? grossAfterReliefs - cra : 0n;
  let annualTax = 0n;

  for (const band of rule.payeBands) {
    if (chargeable <= 0n) break;
    const slice =
      band.widthAnnualKobo === null || chargeable <= band.widthAnnualKobo
        ? chargeable
        : band.widthAnnualKobo;
    annualTax += bpsOf(slice, band.rateBps);
    chargeable -= slice;
  }

  // Minimum tax floor (1% of annual gross under PITA)
  const minAnnualTax = bpsOf(annualGross, rule.minTaxBps);
  const finalAnnualTax = annualTax > minAnnualTax ? annualTax : minAnnualTax;

  return divHalfUp(finalAnnualTax, 12n);
}

// --------------------------------------------------------------------------- Payslip Calculation

export interface ComponentInput {
  code: string;
  name: string;
  kind: 'earning' | 'deduction';
  calcType: 'fixed' | 'percent' | 'formula';
  amount: bigint;
  percentBps: number;
  percentBase: 'basic' | 'gross';
  formula: string | null;
  isTaxable: boolean;
  isPensionable: boolean;
}

export interface AdjustmentInput {
  kind: 'earning' | 'deduction';
  label: string;
  amount: bigint;
  isTaxable: boolean;
}

export interface PayslipLine {
  code: string;
  label: string;
  kind: 'earning' | 'deduction' | 'employer_contribution';
  amount: string; // kobo string for JSONB snapshot
  isStatutory?: boolean;
  isAdjustment?: boolean;
}

export interface PayslipResult {
  basicPay: bigint;
  grossPay: bigint;
  taxablePay: bigint;
  pensionablePay: bigint;
  paye: bigint;
  pensionEmployee: bigint;
  pensionEmployer: bigint;
  nhf: bigint;
  otherDeductions: bigint;
  totalDeductions: bigint;
  netPay: bigint;
  lines: PayslipLine[];
}

export function calculatePayslip(input: {
  baseSalary: bigint;
  runType: 'regular' | 'thirteenth_month' | 'bonus';
  components: ComponentInput[];
  adjustments: AdjustmentInput[];
  statutory: StatutoryRule;
}): PayslipResult {
  const { baseSalary, runType, components, adjustments, statutory } = input;
  const lines: PayslipLine[] = [];
  const vars: Record<string, bigint> = { basic: baseSalary, gross: baseSalary };

  let basicPay = 0n;
  let grossPay = 0n;
  let taxablePay = 0n;
  let pensionablePay = 0n;
  let otherDeductions = 0n;

  if (runType === 'regular') {
    // 1. Evaluate earnings first (BASIC first if present so other components can reference it)
    const earnings = components.filter((c) => c.kind === 'earning');
    const hasBasic = earnings.some((c) => c.code.toUpperCase() === 'BASIC');

    if (!hasBasic) {
      basicPay = baseSalary;
      grossPay += baseSalary;
      taxablePay += baseSalary;
      pensionablePay += baseSalary;
      lines.push({
        code: 'BASIC',
        label: 'Basic Salary',
        kind: 'earning',
        amount: baseSalary.toString(),
      });
    }

    // Pass 1a: BASIC and basic-based / fixed earnings
    const deferredGrossEarnings: ComponentInput[] = [];
    for (const c of earnings) {
      if (c.calcType === 'percent' && c.percentBase === 'gross') {
        deferredGrossEarnings.push(c);
        continue;
      }
      let amt = 0n;
      if (c.code.toUpperCase() === 'BASIC') {
        amt = c.amount > 0n ? c.amount : baseSalary;
        basicPay = amt;
        vars.basic = amt;
      } else if (c.calcType === 'fixed') {
        amt = c.amount;
      } else if (c.calcType === 'percent') {
        amt = bpsOf(vars.basic ?? baseSalary, c.percentBps);
      } else if (c.calcType === 'formula' && c.formula) {
        amt = evaluateFormula(c.formula, vars);
      }
      vars[c.code.toLowerCase()] = amt;
      if (amt > 0n) {
        grossPay += amt;
        if (c.isTaxable) taxablePay += amt;
        if (c.isPensionable || c.code.toUpperCase() === 'BASIC') pensionablePay += amt;
        lines.push({ code: c.code, label: c.name, kind: 'earning', amount: amt.toString() });
      }
    }

    vars.gross = grossPay;
    for (const c of deferredGrossEarnings) {
      const amt = bpsOf(grossPay, c.percentBps);
      vars[c.code.toLowerCase()] = amt;
      if (amt > 0n) {
        grossPay += amt;
        if (c.isTaxable) taxablePay += amt;
        if (c.isPensionable) pensionablePay += amt;
        lines.push({ code: c.code, label: c.name, kind: 'earning', amount: amt.toString() });
      }
    }
    vars.gross = grossPay;
  } else if (runType === 'thirteenth_month') {
    // 13th month: 100% of basic salary (taxable, non-pensionable)
    basicPay = baseSalary;
    grossPay = baseSalary;
    taxablePay = baseSalary;
    vars.basic = baseSalary;
    vars.gross = grossPay;
    lines.push({
      code: 'THIRTEENTH_MONTH',
      label: '13th Month Bonus',
      kind: 'earning',
      amount: baseSalary.toString(),
    });
  } else {
    // Bonus run: earnings come purely from adjustments
    basicPay = 0n;
    vars.basic = baseSalary;
    vars.gross = 0n;
  }

  // 2. One-off earning adjustments (PAY-008)
  for (const adj of adjustments.filter((a) => a.kind === 'earning')) {
    grossPay += adj.amount;
    if (adj.isTaxable) taxablePay += adj.amount;
    lines.push({
      code: 'ADJ_EARN',
      label: adj.label,
      kind: 'earning',
      amount: adj.amount.toString(),
      isAdjustment: true,
    });
  }
  vars.gross = grossPay;

  // 3. Statutory deductions (only on regular runs; bonus/13th-month still pays PAYE)
  const pensionEmployee =
    runType === 'regular' ? bpsOf(pensionablePay, statutory.pensionEmployeeBps) : 0n;
  const pensionEmployer =
    runType === 'regular' ? bpsOf(pensionablePay, statutory.pensionEmployerBps) : 0n;
  const nhf =
    runType === 'regular' && statutory.nhfEnabled ? bpsOf(basicPay, statutory.nhfEmployeeBps) : 0n;

  const paye = calculateMonthlyPaye(taxablePay, pensionEmployee + nhf, statutory);

  if (paye > 0n) {
    lines.push({
      code: 'PAYE',
      label: 'PAYE Income Tax',
      kind: 'deduction',
      amount: paye.toString(),
      isStatutory: true,
    });
  }
  if (pensionEmployee > 0n) {
    lines.push({
      code: 'PENSION_EMP',
      label: 'Employee Pension',
      kind: 'deduction',
      amount: pensionEmployee.toString(),
      isStatutory: true,
    });
  }
  if (nhf > 0n) {
    lines.push({
      code: 'NHF',
      label: 'National Housing Fund (NHF)',
      kind: 'deduction',
      amount: nhf.toString(),
      isStatutory: true,
    });
  }
  if (pensionEmployer > 0n) {
    lines.push({
      code: 'PENSION_EMPR',
      label: 'Employer Pension Contribution',
      kind: 'employer_contribution',
      amount: pensionEmployer.toString(),
      isStatutory: true,
    });
  }

  // 4. Non-statutory structure deductions (regular runs only)
  if (runType === 'regular') {
    for (const c of components.filter((x) => x.kind === 'deduction')) {
      let amt = 0n;
      if (c.calcType === 'fixed') amt = c.amount;
      else if (c.calcType === 'percent') {
        const base = c.percentBase === 'gross' ? grossPay : basicPay;
        amt = bpsOf(base, c.percentBps);
      } else if (c.calcType === 'formula' && c.formula) {
        amt = evaluateFormula(c.formula, vars);
      }
      if (amt > 0n) {
        otherDeductions += amt;
        lines.push({ code: c.code, label: c.name, kind: 'deduction', amount: amt.toString() });
      }
    }
  }

  // 5. One-off deduction adjustments (PAY-008)
  for (const adj of adjustments.filter((a) => a.kind === 'deduction')) {
    otherDeductions += adj.amount;
    lines.push({
      code: 'ADJ_DED',
      label: adj.label,
      kind: 'deduction',
      amount: adj.amount.toString(),
      isAdjustment: true,
    });
  }

  const totalDeductions = paye + pensionEmployee + nhf + otherDeductions;
  const netPay = grossPay - totalDeductions;

  return {
    basicPay,
    grossPay,
    taxablePay,
    pensionablePay,
    paye,
    pensionEmployee,
    pensionEmployer,
    nhf,
    otherDeductions,
    totalDeductions,
    netPay,
    lines,
  };
}

// --------------------------------------------------------------------------- Period Rules (PAY-005)

/** Returns true if (year, month) is strictly in the future relative to todayIso (YYYY-MM-DD in Lagos time). */
export function isFuturePeriod(year: number, month: number, todayIso: string): boolean {
  const curYear = Number(todayIso.slice(0, 4));
  const curMonth = Number(todayIso.slice(5, 7));
  return year > curYear || (year === curYear && month > curMonth);
}

/** Last calendar date of (year, month) as YYYY-MM-DD. */
export function periodEndDate(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 0));
  return d.toISOString().slice(0, 10);
}

// --------------------------------------------------------------------------- Nigerian Bank Payment CSV (PAY-010)

export type BankCsvFormat = 'nibss' | 'gtbank' | 'zenith' | 'access';

export interface BankPaymentRow {
  staffNo: string;
  employeeName: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  netPayKobo: bigint;
  narration: string;
}

const csvCell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const koboToNairaDecimal = (kobo: bigint) => {
  const whole = kobo / 100n;
  const frac = (kobo % 100n).toString().padStart(2, '0');
  return `${whole}.${frac}`;
};

export function buildBankPaymentCsv(
  rows: BankPaymentRow[],
  format: BankCsvFormat = 'nibss',
): string {
  const headers: Record<BankCsvFormat, string[]> = {
    nibss: [
      'Staff No',
      'Beneficiary Name',
      'Bank Name',
      'Account Number',
      'Amount (NGN)',
      'Narration',
    ],
    gtbank: ['Account Name', 'Account Number', 'Bank Name', 'Amount', 'Remarks'],
    zenith: ['Beneficiary Name', 'Account No', 'Bank', 'Amount', 'Narration'],
    access: ['Beneficiary', 'Destination Bank', 'Account Number', 'Amount', 'Reference'],
  };

  const out = [headers[format].map(csvCell).join(',')];
  for (const r of rows) {
    const amt = koboToNairaDecimal(r.netPayKobo);
    const beneficiary = r.accountName || r.employeeName;
    const cols =
      format === 'nibss'
        ? [r.staffNo, beneficiary, r.bankName, r.accountNumber, amt, r.narration]
        : format === 'gtbank'
          ? [beneficiary, r.accountNumber, r.bankName, amt, r.narration]
          : format === 'zenith'
            ? [beneficiary, r.accountNumber, r.bankName, amt, r.narration]
            : [beneficiary, r.bankName, r.accountNumber, amt, r.narration];
    out.push(cols.map(csvCell).join(','));
  }
  return out.join('\r\n') + '\r\n';
}
