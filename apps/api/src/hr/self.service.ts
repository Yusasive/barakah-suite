import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { leaveRequestSchema } from '@barakah/contracts';
import { lagosDate } from '../accounting/shared.js';
import { Clock } from '../common/clock.js';
import { DbService, type Tx } from '../db/db.service.js';
import { type HrActor, HrService } from './hr.service.js';
import { ensureEmployeeForUser } from './employee-link.js';

/**
 * My HR: what any member does for themselves. Everything is keyed to the signed-in person's own employee record, so nobody
 * reaches anyone else's data through here, whatever id they send.
 */
@Injectable()
export class SelfService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(HrService) private readonly hr: HrService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** The person's employee record, made on the spot if they somehow have none (a member from before this was automatic). */
  private async employeeIn(tx: Tx, a: HrActor) {
    const r = await tx.query(`SELECT id FROM employees WHERE user_id=$1 LIMIT 1`, [a.userId]);
    if (r.rows[0]) return r.rows[0].id as string;
    return ensureEmployeeForUser(tx, {
      tenantId: a.tenantId,
      userId: a.userId,
      branchIds: a.branchScope === 'all' ? null : (a.branchScope ?? null),
      hireDate: lagosDate(this.clock.now()),
    });
  }
  async employeeId(a: HrActor): Promise<string> {
    return this.db.forTenant(a.tenantId, (tx) => this.employeeIn(tx, a));
  }

  async me(a: HrActor) {
    const id = await this.employeeId(a);
    const today = lagosDate(this.clock.now());
    const [profile, balances, todayRow, counts, kpis] = await Promise.all([
      this.db.forTenant(a.tenantId, async (tx) => {
        const x = (
          await tx.query(
            `SELECT e.id, e.staff_no, e.full_name, e.email, e.phone, e.status, e.employment_type, e.hire_date::text AS hire_date,
                    d.name AS department, g.name AS designation, b.name AS branch, m.full_name AS manager, s.name AS shift,
                    s.start_time, s.end_time
               FROM employees e
               LEFT JOIN departments d ON d.id = e.department_id
               LEFT JOIN designations g ON g.id = e.designation_id
               LEFT JOIN branches b ON b.id = e.branch_id
               LEFT JOIN employees m ON m.id = e.manager_id
               LEFT JOIN shifts s ON s.id = e.shift_id
              WHERE e.id=$1`,
            [id],
          )
        ).rows[0];
        return {
          id: x.id as string,
          staffNo: x.staff_no as string,
          fullName: x.full_name as string,
          email: (x.email as string | null) ?? null,
          phone: (x.phone as string | null) ?? null,
          status: x.status as string,
          employmentType: x.employment_type as string,
          hireDate: x.hire_date as string,
          department: (x.department as string | null) ?? null,
          designation: (x.designation as string | null) ?? null,
          branch: (x.branch as string | null) ?? null,
          manager: (x.manager as string | null) ?? null,
          shift: x.shift ? `${x.shift} (${x.start_time}–${x.end_time})` : null,
        };
      }),
      this.hr.employeeLeaveBalances(a.tenantId, id),
      this.db.forTenant(a.tenantId, async (tx) => {
        const r = (
          await tx.query(
            `SELECT clock_in, clock_out, status, late_minutes FROM attendance_records WHERE employee_id=$1 AND work_date=$2`,
            [id, today],
          )
        ).rows[0];
        return r
          ? {
              clockIn: r.clock_in ?? null,
              clockOut: r.clock_out ?? null,
              status: r.status as string,
              lateMinutes: Number(r.late_minutes),
            }
          : null;
      }),
      this.db.forTenant(a.tenantId, async (tx) => {
        const r = (
          await tx.query(
            `SELECT
               (SELECT count(*) FROM appraisals WHERE employee_id=$1 AND stage IN ('self_review','acknowledgement'))::int AS my_appraisals,
               (SELECT count(*) FROM appraisals WHERE reviewer_user_id=$2 AND stage='manager_review')::int AS team_reviews,
               (SELECT count(*) FROM appraisals ap JOIN appraisal_cycles c ON c.id = ap.cycle_id
                  WHERE c.final_approver_id=$2 AND ap.stage='final_approval')::int AS approvals,
               (SELECT count(*) FROM interview_panel p JOIN interviews i ON i.id = p.interview_id
                  WHERE p.user_id=$2 AND p.submitted_at IS NULL AND i.status <> 'cancelled')::int AS interviews,
               (SELECT count(*) FROM leave_requests WHERE employee_id=$1 AND status='pending')::int AS pending_leave,
               (SELECT count(*) FROM leave_requests WHERE manager_user_id=$2 AND manager_status='pending' AND status='pending')::int AS team_leave,
               (SELECT count(*) FROM employees WHERE manager_id=$1 AND status <> 'exited')::int AS reports`,
            [id, a.userId],
          )
        ).rows[0];
        return {
          appraisalsToDo: r.my_appraisals as number,
          teamReviews: r.team_reviews as number,
          finalApprovals: r.approvals as number,
          interviewFeedback: r.interviews as number,
          pendingLeave: r.pending_leave as number,
          teamLeave: r.team_leave as number,
          directReports: r.reports as number,
        };
      }),
      this.db.forTenant(
        a.tenantId,
        async (tx) =>
          (
            await tx.query(
              `SELECT count(*)::int AS n FROM appraisal_kpis k
               LEFT JOIN appraisals ap ON ap.cycle_id = k.cycle_id AND ap.employee_id = k.employee_id
              WHERE k.employee_id=$1 AND (ap.id IS NULL OR ap.stage NOT IN ('acknowledgement','completed'))`,
              [id],
            )
          ).rows[0].n as number,
      ),
    ]);
    return {
      employee: profile,
      leave: balances,
      today: todayRow,
      todo: { ...counts, openKpis: kpis },
    };
  }

  async leaveRequests(a: HrActor) {
    return this.hr.listLeaveRequests(a.tenantId, { employeeId: await this.employeeId(a) });
  }

  /** Asks for leave for oneself. Goes to HR's approval queue like any other request. */
  async requestLeave(a: HrActor, i: Omit<z.infer<typeof leaveRequestSchema>, 'employeeId'>) {
    const employeeId = await this.employeeId(a);
    return this.hr.createLeaveRequest(
      {
        ...a,
        // asking for one's own leave is what self-service is for; it carries the right to submit the request
        permissions: new Set([...(a.permissions ?? []), 'hr:leave:create']),
      },
      { ...i, employeeId },
    );
  }

  async attendance(a: HrActor, q: { from?: string; to?: string }) {
    return this.hr.listAttendance(a.tenantId, { ...q, employeeId: await this.employeeId(a) });
  }

  async clockIn(a: HrActor, note?: string) {
    return this.hr.clockIn(a, { employeeId: await this.employeeId(a), note });
  }
  async clockOut(a: HrActor, note?: string) {
    return this.hr.clockOut(a, { employeeId: await this.employeeId(a), note });
  }
}
