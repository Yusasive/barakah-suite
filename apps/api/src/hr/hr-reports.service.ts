import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { DbService, type Tx } from '../db/db.service.js';
import { ExportService } from '../reports/export.service.js';
import type { TableDoc } from '../reports/table-doc.js';
import { lagosDate } from '../accounting/shared.js';

@Injectable()
export class HrReportsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(ExportService) private readonly exporter: ExportService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  private async companyName(tx: Tx): Promise<string> {
    return ((await tx.query(`SELECT name FROM tenants`)).rows[0]?.name as string) ?? 'Company';
  }

  /** Headcount by department (PRD 19.3). */
  async headcount(tenantId: string, branchScope: 'all' | string[] = 'all') {
    const allowedBranches = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const company = await this.companyName(tx);
      const r = await tx.query(
        `SELECT COALESCE(d.name, 'Unassigned') AS department,
                COUNT(e.id) FILTER (WHERE e.status = 'active')::int AS active,
                COUNT(e.id) FILTER (WHERE e.status = 'on_leave')::int AS on_leave,
                COUNT(e.id) FILTER (WHERE e.status = 'suspended')::int AS suspended,
                COUNT(e.id) FILTER (WHERE e.status = 'exited')::int AS exited,
                COUNT(e.id) FILTER (WHERE e.status <> 'exited')::int AS total_current
           FROM employees e
           LEFT JOIN departments d ON d.id = e.department_id
          WHERE ($1::uuid[] IS NULL OR e.branch_id IS NULL OR e.branch_id = ANY($1::uuid[]))
          GROUP BY COALESCE(d.name, 'Unassigned')
          ORDER BY total_current DESC, department ASC`,
        [allowedBranches],
      );
      const totalCurrent = r.rows.reduce((s, x) => s + Number(x.total_current), 0);
      return {
        company,
        asOf: lagosDate(this.clock.now()),
        totalCurrent,
        rows: r.rows.map((x) => ({
          department: x.department as string,
          active: Number(x.active),
          onLeave: Number(x.on_leave),
          suspended: Number(x.suspended),
          exited: Number(x.exited),
          totalCurrent: Number(x.total_current),
        })),
      };
    });
  }

  async exportHeadcount(
    tenantId: string,
    format: 'xlsx' | 'pdf',
    branchScope: 'all' | string[] = 'all',
  ) {
    const data = await this.headcount(tenantId, branchScope);
    const doc: TableDoc = {
      company: data.company,
      title: 'Headcount by Department',
      subtitle: `As at ${data.asOf}`,
      slug: 'hr-headcount',
      columns: [
        { key: 'department', label: 'Department', weight: 2 },
        { key: 'active', label: 'Active', kind: 'int', weight: 0.8 },
        { key: 'onLeave', label: 'On leave', kind: 'int', weight: 0.8 },
        { key: 'suspended', label: 'Suspended', kind: 'int', weight: 0.9 },
        { key: 'totalCurrent', label: 'Total staff', kind: 'int', weight: 1 },
      ],
      rows: [
        ...data.rows.map((r) => ({ cells: r })),
        {
          style: 'total' as const,
          cells: {
            department: 'Total current staff',
            active: '',
            onLeave: '',
            suspended: '',
            totalCurrent: data.totalCurrent,
          },
        },
      ],
    };
    return format === 'xlsx'
      ? {
          buf: await this.exporter.xlsx(doc),
          mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          ext: 'xlsx',
        }
      : {
          buf: await this.exporter.pdf(doc, this.clock.now()),
          mime: 'application/pdf',
          ext: 'pdf',
        };
  }

  /** Leave balances across active employees for a calendar year (PRD 19.3). */
  async leaveBalances(tenantId: string, year?: number, branchScope: 'all' | string[] = 'all') {
    const yr = year ?? Number(lagosDate(this.clock.now()).slice(0, 4));
    const allowedBranches = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const company = await this.companyName(tx);
      const r = await tx.query(
        `SELECT e.id AS employee_id, e.staff_no, e.full_name,
                lt.id AS leave_type_id, lt.name AS leave_type, lt.days_per_year AS entitled,
                COALESCE(SUM(lr.days) FILTER (WHERE lr.status='approved' AND EXTRACT(YEAR FROM lr.start_date) = $1), 0) AS used
           FROM employees e
           CROSS JOIN leave_types lt
           LEFT JOIN leave_requests lr
             ON lr.employee_id = e.id AND lr.leave_type_id = lt.id AND lr.tenant_id = e.tenant_id
          WHERE e.status <> 'exited' AND lt.is_active
            AND ($2::uuid[] IS NULL OR e.branch_id IS NULL OR e.branch_id = ANY($2::uuid[]))
          GROUP BY e.id, lt.id
          ORDER BY lower(e.full_name), lower(lt.name)`,
        [yr, allowedBranches],
      );
      return {
        company,
        year: yr,
        rows: r.rows.map((x) => {
          const entitled = Number(x.entitled);
          const used = Number(x.used);
          return {
            employeeId: x.employee_id as string,
            staffNo: x.staff_no as string,
            employeeName: x.full_name as string,
            leaveType: x.leave_type as string,
            entitled,
            used,
            remaining: Math.max(0, entitled - used),
          };
        }),
      };
    });
  }

  /** Attendance summary per employee over a date range (PRD 19.3). */
  async attendanceSummary(
    tenantId: string,
    q: { from?: string; to?: string },
    branchScope: 'all' | string[] = 'all',
  ) {
    const allowedBranches = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const company = await this.companyName(tx);
      const r = await tx.query(
        `SELECT e.id AS employee_id, e.staff_no, e.full_name, COALESCE(d.name, '—') AS department,
                COUNT(a.id) FILTER (WHERE a.status = 'present')::int AS present_days,
                COUNT(a.id) FILTER (WHERE a.status = 'late')::int AS late_days,
                COUNT(a.id) FILTER (WHERE a.status = 'absent')::int AS absent_days,
                COUNT(a.id) FILTER (WHERE a.status = 'half_day')::int AS half_days,
                COALESCE(SUM(a.late_minutes), 0)::int AS total_late_minutes,
                COALESCE(SUM(a.overtime_minutes), 0)::int AS total_overtime_minutes
           FROM employees e
           LEFT JOIN departments d ON d.id = e.department_id
           LEFT JOIN attendance_records a
             ON a.employee_id = e.id AND a.tenant_id = e.tenant_id
            AND ($1::date IS NULL OR a.work_date >= $1)
            AND ($2::date IS NULL OR a.work_date <= $2)
          WHERE e.status <> 'exited'
            AND ($3::uuid[] IS NULL OR e.branch_id IS NULL OR e.branch_id = ANY($3::uuid[]))
          GROUP BY e.id, d.name
          ORDER BY lower(e.full_name)`,
        [q.from ?? null, q.to ?? null, allowedBranches],
      );
      return {
        company,
        from: q.from ?? null,
        to: q.to ?? null,
        rows: r.rows.map((x) => ({
          employeeId: x.employee_id as string,
          staffNo: x.staff_no as string,
          employeeName: x.full_name as string,
          department: x.department as string,
          presentDays: Number(x.present_days),
          lateDays: Number(x.late_days),
          absentDays: Number(x.absent_days),
          halfDays: Number(x.half_days),
          totalLateMinutes: Number(x.total_late_minutes),
          totalOvertimeMinutes: Number(x.total_overtime_minutes),
        })),
      };
    });
  }

  async exportAttendanceSummary(
    tenantId: string,
    q: { from?: string; to?: string },
    format: 'xlsx' | 'pdf',
    branchScope: 'all' | string[] = 'all',
  ) {
    const data = await this.attendanceSummary(tenantId, q, branchScope);
    const doc: TableDoc = {
      company: data.company,
      title: 'Attendance Summary',
      subtitle:
        data.from || data.to
          ? `Period ${data.from ?? 'start'} to ${data.to ?? 'today'}`
          : 'All dates',
      slug: 'hr-attendance',
      columns: [
        { key: 'staffNo', label: 'Staff No', weight: 0.9 },
        { key: 'employeeName', label: 'Employee', weight: 1.6 },
        { key: 'department', label: 'Department', weight: 1.2 },
        { key: 'presentDays', label: 'Present', kind: 'int', weight: 0.7 },
        { key: 'lateDays', label: 'Late', kind: 'int', weight: 0.7 },
        { key: 'absentDays', label: 'Absent', kind: 'int', weight: 0.7 },
        { key: 'totalOvertimeMinutes', label: 'Overtime (min)', kind: 'int', weight: 0.9 },
      ],
      rows: data.rows.map((r) => ({ cells: r })),
    };
    return format === 'xlsx'
      ? {
          buf: await this.exporter.xlsx(doc),
          mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          ext: 'xlsx',
        }
      : {
          buf: await this.exporter.pdf(doc, this.clock.now()),
          mime: 'application/pdf',
          ext: 'pdf',
        };
  }
}
