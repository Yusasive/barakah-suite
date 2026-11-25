import { naira, renderDocument } from '../accounting/document-pdf.js';
import type { PayslipLine } from './payroll.logic.js';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export interface PayslipPdfData {
  company: { name: string; lines: string[]; logo?: Buffer };
  runNumber: string;
  runStatus: string;
  runType: string;
  periodYear: number;
  periodMonth: number;
  employeeName: string;
  staffNo: string;
  departmentName: string | null;
  designationName: string | null;
  structureName: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountLast4: string | null;
  grossPay: bigint;
  totalDeductions: bigint;
  netPay: bigint;
  pensionEmployer: bigint;
  lines: PayslipLine[];
}

export async function renderPayslipPdf(d: PayslipPdfData, generatedAt: Date): Promise<Buffer> {
  const periodLabel = `${MONTHS[d.periodMonth - 1] ?? d.periodMonth} ${d.periodYear}`;
  const partyLines = [d.employeeName, `Staff No: ${d.staffNo}`];
  if (d.departmentName) partyLines.push(`Department: ${d.departmentName}`);
  if (d.designationName) partyLines.push(`Role: ${d.designationName}`);
  if (d.structureName) partyLines.push(`Structure: ${d.structureName}`);

  const rows: string[][] = [];
  for (const l of d.lines.filter((x) => x.kind === 'earning')) {
    rows.push([l.label, 'Earning', naira(BigInt(l.amount))]);
  }
  for (const l of d.lines.filter((x) => x.kind === 'deduction')) {
    rows.push([l.label, 'Deduction', `-${naira(BigInt(l.amount))}`]);
  }

  const paymentLines: string[] = [];
  if (d.bankName) paymentLines.push(`Bank: ${d.bankName}`);
  if (d.bankAccountName) paymentLines.push(`Account name: ${d.bankAccountName}`);
  if (d.bankAccountLast4) paymentLines.push(`Account number: ******${d.bankAccountLast4}`);
  if (d.pensionEmployer > 0n) {
    paymentLines.push(
      `Employer pension contribution (not deducted from gross): ${naira(d.pensionEmployer)}`,
    );
  }

  return renderDocument(
    {
      company: d.company,
      kind: 'PAYSLIP',
      number: `${d.runNumber} — ${d.staffNo}`,
      status: d.runStatus,
      watermark:
        d.runStatus === 'draft' || d.runStatus === 'calculated'
          ? 'DRAFT'
          : d.runStatus === 'cancelled'
            ? 'CANCELLED'
            : undefined,
      meta: [
        ['Pay period', periodLabel],
        ['Run type', d.runType.replace('_', ' ')],
        ['Payroll run', d.runNumber],
      ],
      party: { label: 'Employee', lines: partyLines },
      columns: [
        { label: 'Component', weight: 4 },
        { label: 'Type', weight: 1.5 },
        { label: 'Amount', align: 'right', weight: 2 },
      ],
      rows,
      totals: [
        { label: 'Gross pay', value: d.grossPay },
        { label: 'Total deductions', value: d.totalDeductions },
        { label: 'Net pay', value: d.netPay, strong: true },
      ],
      payment:
        paymentLines.length > 0
          ? { title: 'Payment & employer contributions', lines: paymentLines }
          : undefined,
      notes: 'This payslip was generated electronically by Barakah Suite.',
    },
    generatedAt,
  );
}
