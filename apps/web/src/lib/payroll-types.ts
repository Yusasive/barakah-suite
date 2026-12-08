export interface SalaryComponent {
  id: string;
  code: string;
  name: string;
  kind: 'earning' | 'deduction';
  calcType: 'fixed' | 'percent' | 'formula';
  defaultAmount: string;
  percentBps: number;
  percentBase: 'basic' | 'gross';
  formula: string | null;
  isTaxable: boolean;
  isPensionable: boolean;
}

export interface SalaryStructureLine {
  id: string;
  componentId: string;
  code: string;
  componentName: string;
  kind: 'earning' | 'deduction';
  calcType: string;
  amount: string;
  percentBps: number;
  percentBase: string;
  formula: string | null;
  sortOrder: number;
}

export interface SalaryStructure {
  id: string;
  name: string;
  description: string | null;
  lines: SalaryStructureLine[];
}

export interface SalaryAssignment {
  id: string;
  employeeId: string;
  employeeName: string;
  staffNo: string;
  departmentName: string | null;
  structureId: string;
  structureName: string;
  baseSalary: string;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface StatutoryTable {
  id: string;
  name: string;
  effectiveFrom: string;
  isVerified: boolean;
  verifiedByName: string | null;
  verifiedAt: string | null;
  payeBands: Array<{ widthAnnualKobo: string | null; rateBps: number }>;
  craFixedKobo: string;
  craMinPctBps: number;
  craGrossPctBps: number;
  minTaxBps: number;
  pensionEmployeeBps: number;
  pensionEmployerBps: number;
  nhfEmployeeBps: number;
  nhfEnabled: boolean;
  notes: string | null;
  /** switched off, payroll skips it */
  isActive: boolean;
  /** where the figures come from: the law and its sections */
  source: string | null;
  rentReliefBps: number;
  rentReliefCapKobo: string;
  exemptMonthlyKobo: string;
}

export interface PayrollRunSummary {
  id: string;
  number: string;
  runType: 'regular' | 'thirteenth_month' | 'bonus';
  periodYear: number;
  periodMonth: number;
  branchId: string | null;
  branchName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  status: string;
  workflowId: string | null;
  employeeCount: number;
  totalGross: string;
  totalDeductions: string;
  totalNet: string;
  totalPaye: string;
  totalPensionEmployee: string;
  totalPensionEmployer: string;
  totalNhf: string;
  createdByName: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface PayslipLine {
  code: string;
  label: string;
  kind: 'earning' | 'deduction' | 'employer_contribution';
  amount: string;
  isStatutory?: boolean;
  isAdjustment?: boolean;
}

export interface PayrollRunItem {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string | null;
  employeePhone?: string | null;
  staffNo: string;
  departmentName: string | null;
  designationName: string | null;
  structureName: string | null;
  bankName: string | null;
  bankAccountMasked: string | null;
  basicPay: string;
  grossPay: string;
  taxablePay: string;
  pensionablePay: string;
  paye: string;
  pensionEmployee: string;
  pensionEmployer: string;
  nhf: string;
  otherDeductions: string;
  totalDeductions: string;
  netPay: string;
  lines: PayslipLine[];

  payslipEmailedAt: string | null;
}

export interface PayrollAdjustment {
  id: string;
  employeeId: string;
  employeeName: string;
  staffNo: string;
  kind: 'earning' | 'deduction';
  label: string;
  amount: string;
  isTaxable: boolean;
  reason: string | null;
}

export interface PayrollRunDetail extends PayrollRunSummary {
  statutoryTableName: string | null;
  statutoryVerified: boolean;
  postingJournalId: string | null;
  paymentJournalId: string | null;
  notes: string | null;
  createdBy: string;
  approvedByName: string | null;
  approvedAt: string | null;
  items: PayrollRunItem[];
  adjustments: PayrollAdjustment[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const fmtPeriod = (year: number, month: number) => `${MONTHS[month - 1] ?? month} ${year}`;

export const RUN_STATUS_TONE: Record<
  string,
  'success' | 'warning' | 'danger' | 'info' | 'neutral'
> = {
  draft: 'neutral',
  calculated: 'info',
  pending_approval: 'warning',
  approved: 'info',
  posted: 'info',
  paid: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
};
