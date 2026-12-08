export interface PayeBand {
  widthAnnualKobo: bigint | null;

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
  /** Nigeria Tax Act 2025: share of declared annual rent taken off taxable income, and its cap */
  rentReliefBps?: number;
  rentReliefCapKobo?: bigint;
  /** no PAYE for monthly taxable pay at or under this (the national minimum wage exemption) */
  exemptMonthlyKobo?: bigint;
}

/** No statutory table switched on: nothing is deducted for PAYE, pension or NHF. */
export const NO_STATUTORY: StatutoryRule = {
  payeBands: [],
  craFixedKobo: 0n,
  craMinPctBps: 0,
  craGrossPctBps: 0,
  minTaxBps: 0,
  pensionEmployeeBps: 0,
  pensionEmployerBps: 0,
  nhfEmployeeBps: 0,
  nhfEnabled: false,
};

/** Nigeria Tax Act 2025, in force from 1 January 2026 (s.58 and the Fourth Schedule). */
export const NIGERIA_NTA_2025: StatutoryRule = {
  payeBands: [
    { widthAnnualKobo: 80_000_000n, rateBps: 0 }, // First ₦800,000 @ 0%
    { widthAnnualKobo: 220_000_000n, rateBps: 1500 }, // Next ₦2,200,000 @ 15%
    { widthAnnualKobo: 900_000_000n, rateBps: 1800 }, // Next ₦9,000,000 @ 18%
    { widthAnnualKobo: 1_300_000_000n, rateBps: 2100 }, // Next ₦13,000,000 @ 21%
    { widthAnnualKobo: 2_500_000_000n, rateBps: 2300 }, // Next ₦25,000,000 @ 23%
    { widthAnnualKobo: null, rateBps: 2500 }, // Above ₦50,000,000 @ 25%
  ],
  craFixedKobo: 0n, // the Consolidated Relief Allowance is abolished
  craMinPctBps: 0,
  craGrossPctBps: 0,
  minTaxBps: 0,
  pensionEmployeeBps: 800,
  pensionEmployerBps: 1000,
  nhfEmployeeBps: 250,
  nhfEnabled: true,
  rentReliefBps: 2000, // 20% of annual rent paid
  rentReliefCapKobo: 50_000_000n, // capped at ₦500,000
  exemptMonthlyKobo: 7_000_000n, // national minimum wage, ₦70,000 a month
};

/** Where each built-in table's figures come from, shown with the table so they can be checked. */
export const STATUTORY_SOURCES = {
  pita: 'Personal Income Tax Act (PITA) as amended by the Finance Acts 2019–2023: Sixth Schedule bands, s.33 Consolidated Relief Allowance, s.37 minimum tax. Pension Reform Act 2014 s.4 (8% employee, 10% employer). National Housing Fund Act 1992 (2.5% of basic). Replaced for income from 1 January 2026 by the Nigeria Tax Act 2025.',
  nta2025:
    'Nigeria Tax Act 2025, s.58 and Fourth Schedule (bands: first ₦800,000 at 0%, next ₦2.2m at 15%, next ₦9m at 18%, next ₦13m at 21%, next ₦25m at 23%, above ₦50m at 25%); rent relief of 20% of annual rent paid, capped at ₦500,000, in place of the Consolidated Relief Allowance; national minimum wage earners exempt (₦70,000 a month). Pension Reform Act 2014 s.4 and National Housing Fund Act 1992 are unchanged. No minimum tax floor is applied to employees. Signed 26 June 2025, in force 1 January 2026. Check against the Act as published by the Nigeria Revenue Service.',
} as const;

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

export function divHalfUp(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new Error('Division by zero');
  if (num <= 0n) return 0n;
  return (num + den / 2n) / den;
}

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

export function calculateMonthlyPaye(
  monthlyTaxableKobo: bigint,
  monthlyReliefsKobo: bigint,
  rule: StatutoryRule,
  annualRentKobo: bigint = 0n,
): bigint {
  if (monthlyTaxableKobo <= 0n) return 0n;
  // national minimum wage earners pay no PAYE (Nigeria Tax Act 2025)
  if (rule.exemptMonthlyKobo && monthlyTaxableKobo <= rule.exemptMonthlyKobo) return 0n;

  const annualGross = monthlyTaxableKobo * 12n;
  // rent relief: a share of the rent the employee declared, up to the cap
  let rentRelief = 0n;
  if (rule.rentReliefBps && annualRentKobo > 0n) {
    rentRelief = bpsOf(annualRentKobo, rule.rentReliefBps);
    if (rule.rentReliefCapKobo !== undefined && rentRelief > rule.rentReliefCapKobo)
      rentRelief = rule.rentReliefCapKobo;
  }
  const annualReliefs = monthlyReliefsKobo * 12n + rentRelief;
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
  /** the annual rent the employee declared, for the rent relief */
  annualRentKobo?: bigint;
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

  const paye = calculateMonthlyPaye(
    taxablePay,
    pensionEmployee + nhf,
    statutory,
    input.annualRentKobo ?? 0n,
  );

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

export function isFuturePeriod(year: number, month: number, todayIso: string): boolean {
  const curYear = Number(todayIso.slice(0, 4));
  const curMonth = Number(todayIso.slice(5, 7));
  return year > curYear || (year === curYear && month > curMonth);
}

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
