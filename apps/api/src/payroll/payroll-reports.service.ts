import { Inject, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service.js';
import type { TableDoc } from '../reports/table-doc.js';

@Injectable()
export class PayrollReportsService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private async companyName(tenantId: string): Promise<string> {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(`SELECT name FROM tenants WHERE id=$1`, [tenantId]);
      return (r.rows[0]?.name as string) ?? 'Company';
    });
  }

  /** Payroll register for a specific run or period (PAY-012). */
  async register(tenantId: string, q: { runId?: string; year?: number; month?: number }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT r.number AS run_number, r.period_year, r.period_month, r.status AS run_status,
                i.staff_no, i.employee_name, i.department_name, i.basic_pay, i.gross_pay,
                i.paye, i.pension_employee, i.pension_employer, i.nhf, i.other_deductions,
                i.total_deductions, i.net_pay
           FROM payroll_run_items i
           JOIN payroll_runs r ON r.id = i.run_id
          WHERE r.status <> 'cancelled'
            AND ($1::uuid IS NULL OR r.id = $1)
            AND ($2::int IS NULL OR r.period_year = $2)
            AND ($3::int IS NULL OR r.period_month = $3)
          ORDER BY r.period_year DESC, r.period_month DESC, lower(i.employee_name)`,
        [q.runId ?? null, q.year ?? null, q.month ?? null],
      );
      let gross = 0n;
      let paye = 0n;
      let penEmp = 0n;
      let penEmpr = 0n;
      let nhf = 0n;
      let ded = 0n;
      let net = 0n;
      const rows = r.rows.map((x) => {
        const g = BigInt(x.gross_pay);
        const p = BigInt(x.paye);
        const pe = BigInt(x.pension_employee);
        const pr = BigInt(x.pension_employer);
        const n = BigInt(x.nhf);
        const td = BigInt(x.total_deductions);
        const np = BigInt(x.net_pay);
        gross += g;
        paye += p;
        penEmp += pe;
        penEmpr += pr;
        nhf += n;
        ded += td;
        net += np;
        return {
          runNumber: x.run_number as string,
          period: `${x.period_year}-${String(x.period_month).padStart(2, '0')}`,
          status: x.run_status as string,
          staffNo: x.staff_no as string,
          employeeName: x.employee_name as string,
          departmentName: (x.department_name as string | null) ?? 'Unassigned',
          basicPay: String(x.basic_pay),
          grossPay: g.toString(),
          paye: p.toString(),
          pensionEmployee: pe.toString(),
          pensionEmployer: pr.toString(),
          nhf: n.toString(),
          otherDeductions: String(x.other_deductions),
          totalDeductions: td.toString(),
          netPay: np.toString(),
        };
      });
      return {
        rows,
        totals: {
          grossPay: gross.toString(),
          paye: paye.toString(),
          pensionEmployee: penEmp.toString(),
          pensionEmployer: penEmpr.toString(),
          nhf: nhf.toString(),
          totalDeductions: ded.toString(),
          netPay: net.toString(),
        },
      };
    });
  }

  /** Department payroll cost summary (PAY-012). */
  async departmentSummary(tenantId: string, q: { year?: number; month?: number }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT COALESCE(i.department_name, 'Unassigned') AS department_name,
                COUNT(DISTINCT i.employee_id)::int AS employees,
                COALESCE(SUM(i.gross_pay), 0) AS gross_pay,
                COALESCE(SUM(i.pension_employer), 0) AS pension_employer,
                COALESCE(SUM(i.total_deductions), 0) AS total_deductions,
                COALESCE(SUM(i.net_pay), 0) AS net_pay
           FROM payroll_run_items i
           JOIN payroll_runs r ON r.id = i.run_id
          WHERE r.status IN ('approved', 'posted', 'paid')
            AND ($1::int IS NULL OR r.period_year = $1)
            AND ($2::int IS NULL OR r.period_month = $2)
          GROUP BY COALESCE(i.department_name, 'Unassigned')
          ORDER BY lower(COALESCE(i.department_name, 'Unassigned'))`,
        [q.year ?? null, q.month ?? null],
      );
      return {
        rows: r.rows.map((x) => ({
          departmentName: x.department_name as string,
          employees: Number(x.employees),
          grossPay: String(x.gross_pay),
          pensionEmployer: String(x.pension_employer),
          totalCost: (BigInt(x.gross_pay) + BigInt(x.pension_employer)).toString(),
          totalDeductions: String(x.total_deductions),
          netPay: String(x.net_pay),
        })),
      };
    });
  }

  /** Statutory remittance schedule: PAYE, Pension (8% + 10%), and NHF (PAY-012). */
  async statutorySchedule(
    tenantId: string,
    q: { kind: 'paye' | 'pension' | 'nhf'; year?: number; month?: number },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT r.number AS run_number, r.period_year, r.period_month,
                i.staff_no, i.employee_name, i.department_name,
                i.gross_pay, i.taxable_pay, i.pensionable_pay,
                i.paye, i.pension_employee, i.pension_employer, i.nhf
           FROM payroll_run_items i
           JOIN payroll_runs r ON r.id = i.run_id
          WHERE r.status IN ('approved', 'posted', 'paid')
            AND ($1::int IS NULL OR r.period_year = $1)
            AND ($2::int IS NULL OR r.period_month = $2)
          ORDER BY r.period_year DESC, r.period_month DESC, lower(i.employee_name)`,
        [q.year ?? null, q.month ?? null],
      );
      let totalRemittance = 0n;
      const rows = r.rows.map((x) => {
        const paye = BigInt(x.paye);
        const penEmp = BigInt(x.pension_employee);
        const penEmpr = BigInt(x.pension_employer);
        const nhf = BigInt(x.nhf);
        const remittance = q.kind === 'paye' ? paye : q.kind === 'pension' ? penEmp + penEmpr : nhf;
        totalRemittance += remittance;
        return {
          runNumber: x.run_number as string,
          period: `${x.period_year}-${String(x.period_month).padStart(2, '0')}`,
          staffNo: x.staff_no as string,
          employeeName: x.employee_name as string,
          departmentName: (x.department_name as string | null) ?? 'Unassigned',
          grossPay: String(x.gross_pay),
          taxablePay: String(x.taxable_pay),
          pensionablePay: String(x.pensionable_pay),
          paye: paye.toString(),
          pensionEmployee: penEmp.toString(),
          pensionEmployer: penEmpr.toString(),
          nhf: nhf.toString(),
          remittance: remittance.toString(),
        };
      });
      return { kind: q.kind, rows, totalRemittance: totalRemittance.toString() };
    });
  }

  /** Year-to-date summary per employee (PAY-012). */
  async ytd(tenantId: string, year: number) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT i.employee_id, MAX(i.staff_no) AS staff_no, MAX(i.employee_name) AS employee_name,
                MAX(COALESCE(i.department_name, 'Unassigned')) AS department_name,
                COUNT(*)::int AS runs_count,
                COALESCE(SUM(i.gross_pay), 0) AS gross_pay,
                COALESCE(SUM(i.paye), 0) AS paye,
                COALESCE(SUM(i.pension_employee), 0) AS pension_employee,
                COALESCE(SUM(i.pension_employer), 0) AS pension_employer,
                COALESCE(SUM(i.nhf), 0) AS nhf,
                COALESCE(SUM(i.net_pay), 0) AS net_pay
           FROM payroll_run_items i
           JOIN payroll_runs r ON r.id = i.run_id
          WHERE r.status IN ('approved', 'posted', 'paid')
            AND r.period_year = $1
          GROUP BY i.employee_id
          ORDER BY lower(MAX(i.employee_name))`,
        [year],
      );
      return {
        year,
        rows: r.rows.map((x) => ({
          employeeId: x.employee_id as string,
          staffNo: x.staff_no as string,
          employeeName: x.employee_name as string,
          departmentName: x.department_name as string,
          runsCount: Number(x.runs_count),
          grossPay: String(x.gross_pay),
          paye: String(x.paye),
          pensionEmployee: String(x.pension_employee),
          pensionEmployer: String(x.pension_employer),
          nhf: String(x.nhf),
          netPay: String(x.net_pay),
        })),
      };
    });
  }

  async registerDoc(
    tenantId: string,
    q: { runId?: string; year?: number; month?: number },
  ): Promise<TableDoc> {
    const [company, data] = await Promise.all([
      this.companyName(tenantId),
      this.register(tenantId, q),
    ]);
    return {
      slug: 'payroll-register',
      company,
      title: 'Payroll register',
      subtitle: q.year
        ? `${q.year}${q.month ? `-${String(q.month).padStart(2, '0')}` : ''}`
        : 'All runs',
      columns: [
        { key: 'runNumber', label: 'Run', weight: 1 },
        { key: 'staffNo', label: 'Staff No', weight: 1 },
        { key: 'employeeName', label: 'Employee', weight: 2 },
        { key: 'grossPay', label: 'Gross', kind: 'money', weight: 1.2 },
        { key: 'paye', label: 'PAYE', kind: 'money', weight: 1 },
        { key: 'pensionEmployee', label: 'Pension (8%)', kind: 'money', weight: 1.1 },
        { key: 'nhf', label: 'NHF', kind: 'money', weight: 1 },
        { key: 'netPay', label: 'Net pay', kind: 'money', weight: 1.2 },
      ],
      rows: [
        ...data.rows.map((r) => ({ cells: { ...r } })),
        {
          style: 'total',
          cells: {
            runNumber: 'TOTAL',
            staffNo: '',
            employeeName: `${data.rows.length} payslips`,
            grossPay: data.totals.grossPay,
            paye: data.totals.paye,
            pensionEmployee: data.totals.pensionEmployee,
            nhf: data.totals.nhf,
            netPay: data.totals.netPay,
          },
        },
      ],
    };
  }

  async statutoryDoc(
    tenantId: string,
    q: { kind: 'paye' | 'pension' | 'nhf'; year?: number; month?: number },
  ): Promise<TableDoc> {
    const [company, data] = await Promise.all([
      this.companyName(tenantId),
      this.statutorySchedule(tenantId, q),
    ]);
    const label =
      q.kind === 'paye'
        ? 'PAYE Remittance Schedule'
        : q.kind === 'pension'
          ? 'Pension Remittance Schedule'
          : 'NHF Remittance Schedule';
    return {
      slug: `statutory-${q.kind}`,
      company,
      title: label,
      subtitle: q.year
        ? `${q.year}${q.month ? `-${String(q.month).padStart(2, '0')}` : ''}`
        : 'Posted & paid runs',
      columns:
        q.kind === 'pension'
          ? [
              { key: 'period', label: 'Period', weight: 1 },
              { key: 'staffNo', label: 'Staff No', weight: 1 },
              { key: 'employeeName', label: 'Employee', weight: 2 },
              { key: 'pensionablePay', label: 'Pensionable', kind: 'money', weight: 1.2 },
              { key: 'pensionEmployee', label: 'Employee (8%)', kind: 'money', weight: 1.2 },
              { key: 'pensionEmployer', label: 'Employer (10%)', kind: 'money', weight: 1.2 },
              { key: 'remittance', label: 'Total', kind: 'money', weight: 1.2 },
            ]
          : [
              { key: 'period', label: 'Period', weight: 1 },
              { key: 'staffNo', label: 'Staff No', weight: 1 },
              { key: 'employeeName', label: 'Employee', weight: 2 },
              { key: 'grossPay', label: 'Gross', kind: 'money', weight: 1.2 },
              {
                key: 'remittance',
                label: q.kind === 'paye' ? 'PAYE' : 'NHF',
                kind: 'money',
                weight: 1.2,
              },
            ],
      rows: [
        ...data.rows.map((r) => ({ cells: { ...r } })),
        {
          style: 'total',
          cells: {
            period: 'TOTAL',
            staffNo: '',
            employeeName: '',
            remittance: data.totalRemittance,
          },
        },
      ],
    };
  }

  async departmentSummaryDoc(
    tenantId: string,
    q: { year?: number; month?: number },
  ): Promise<TableDoc> {
    const [company, data] = await Promise.all([
      this.companyName(tenantId),
      this.departmentSummary(tenantId, q),
    ]);
    let gross = 0n;
    let penEmpr = 0n;
    let totalCost = 0n;
    let net = 0n;
    for (const r of data.rows) {
      gross += BigInt(r.grossPay);
      penEmpr += BigInt(r.pensionEmployer);
      totalCost += BigInt(r.totalCost);
      net += BigInt(r.netPay);
    }
    return {
      slug: 'payroll-departments',
      company,
      title: 'Payroll department summary',
      subtitle: q.year
        ? `${q.year}${q.month ? `-${String(q.month).padStart(2, '0')}` : ''}`
        : 'Posted & paid runs',
      columns: [
        { key: 'departmentName', label: 'Department', weight: 2 },
        { key: 'employees', label: 'Staff', kind: 'int', weight: 0.8 },
        { key: 'grossPay', label: 'Gross', kind: 'money', weight: 1.3 },
        { key: 'pensionEmployer', label: 'Employer pension', kind: 'money', weight: 1.3 },
        { key: 'totalCost', label: 'Total cost', kind: 'money', weight: 1.3 },
        { key: 'netPay', label: 'Net pay', kind: 'money', weight: 1.3 },
      ],
      rows: [
        ...data.rows.map((r) => ({
          cells: {
            departmentName: r.departmentName,
            employees: r.employees,
            grossPay: r.grossPay,
            pensionEmployer: r.pensionEmployer,
            totalCost: r.totalCost,
            netPay: r.netPay,
          },
        })),
        {
          style: 'total',
          cells: {
            departmentName: 'TOTAL',
            employees: data.rows.reduce((s, r) => s + r.employees, 0),
            grossPay: gross.toString(),
            pensionEmployer: penEmpr.toString(),
            totalCost: totalCost.toString(),
            netPay: net.toString(),
          },
        },
      ],
    };
  }

  async ytdDoc(tenantId: string, year: number): Promise<TableDoc> {
    const [company, data] = await Promise.all([
      this.companyName(tenantId),
      this.ytd(tenantId, year),
    ]);
    let gross = 0n;
    let paye = 0n;
    let penEmp = 0n;
    let penEmpr = 0n;
    let net = 0n;
    for (const r of data.rows) {
      gross += BigInt(r.grossPay);
      paye += BigInt(r.paye);
      penEmp += BigInt(r.pensionEmployee);
      penEmpr += BigInt(r.pensionEmployer);
      net += BigInt(r.netPay);
    }
    return {
      slug: `payroll-ytd-${year}`,
      company,
      title: `Payroll year-to-date (${year})`,
      subtitle: 'Approved, posted & paid runs',
      columns: [
        { key: 'staffNo', label: 'Staff No', weight: 1 },
        { key: 'employeeName', label: 'Employee', weight: 2 },
        { key: 'departmentName', label: 'Department', weight: 1.3 },
        { key: 'runsCount', label: 'Runs', kind: 'int', weight: 0.7 },
        { key: 'grossPay', label: 'YTD Gross', kind: 'money', weight: 1.2 },
        { key: 'paye', label: 'YTD PAYE', kind: 'money', weight: 1.1 },
        { key: 'pensionEmployee', label: 'Emp. Pension', kind: 'money', weight: 1.1 },
        { key: 'netPay', label: 'YTD Net', kind: 'money', weight: 1.2 },
      ],
      rows: [
        ...data.rows.map((r) => ({
          cells: {
            staffNo: r.staffNo,
            employeeName: r.employeeName,
            departmentName: r.departmentName,
            runsCount: r.runsCount,
            grossPay: r.grossPay,
            paye: r.paye,
            pensionEmployee: r.pensionEmployee,
            netPay: r.netPay,
          },
        })),
        {
          style: 'total',
          cells: {
            staffNo: 'TOTAL',
            employeeName: `${data.rows.length} employee(s)`,
            departmentName: '',
            runsCount: '',
            grossPay: gross.toString(),
            paye: paye.toString(),
            pensionEmployee: penEmp.toString(),
            netPay: net.toString(),
          },
        },
      ],
    };
  }
}
