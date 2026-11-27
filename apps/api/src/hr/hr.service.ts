import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { z } from 'zod';
import type {
  attendanceSchema,
  clockActionSchema,
  departmentSchema,
  designationSchema,
  employeeSchema,
  hrImportSchema,
  leaveDecisionSchema,
  leaveRequestSchema,
  leaveTypeSchema,
  shiftSchema,
  updateDepartmentSchema,
  updateDesignationSchema,
  updateEmployeeSchema,
  updateLeaveTypeSchema,
  updateShiftSchema,
} from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { encrypt } from '../auth/crypto.js';
import { Clock } from '../common/clock.js';
import { ENV, type Env } from '../config/env.js';
import { DbService, type Tx } from '../db/db.service.js';
import { fail, lagosDate, likePattern } from '../accounting/shared.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { userById } from '../notifications/recipients.js';
import { WorkflowService } from '../workflow/workflow.service.js';
import {
  countWorkingDays,
  evaluateAttendance,
  maskBankAccount,
  type ShiftRule,
} from './hr.logic.js';
import { readAttendanceCsv, readEmployeesCsv } from './hr.import.js';

export interface HrActor {
  tenantId: string;
  userId: string;
  roleId?: string;
  roleKey?: string;
  branchScope?: 'all' | string[];
  permissions?: ReadonlySet<string>;
}

const isUnique = (e: unknown, constraint: string) =>
  (e as { code?: string; constraint?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === constraint;

const DEFAULT_SHIFT: ShiftRule = {
  startTime: '09:00',
  endTime: '17:00',
  graceMinutes: 15,
  workingDays: [1, 2, 3, 4, 5],
};

@Injectable()
export class HrService implements OnModuleInit {
  private readonly encKey: Buffer;

  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ENV) env: Env,
    @Inject(NotificationsService) private readonly notify: NotificationsService,
  ) {
    this.encKey = Buffer.from(env.TOTP_ENC_KEY, 'base64');
  }

  onModuleInit() {
    // When a leave_request workflow instance receives its final approval (via /approvals or /hr/leave-requests/:id/approve),
    // mark the leave_requests row approved inside the exact same transaction.
    this.workflow.registerApprovedHook('leave_request', async (tx, doc) => {
      const lr = (
        await tx.query(`SELECT * FROM leave_requests WHERE id=$1 FOR UPDATE`, [doc.docId])
      ).rows[0];
      if (!lr || lr.status === 'approved') return;
      const year = Number(String(lr.start_date).slice(0, 4));
      const bal = await this.leaveBalanceIn(
        tx,
        lr.employee_id as string,
        lr.leave_type_id as string,
        year,
      );
      if (Number(lr.days) > bal.remaining) {
        throw fail(
          'INSUFFICIENT_LEAVE_BALANCE',
          409,
          `Only ${bal.remaining} day(s) remaining; cannot approve ${lr.days} day(s)`,
        );
      }
      await tx.query(
        `UPDATE leave_requests SET status='approved', decided_by=$2, decided_at=now(), updated_at=now() WHERE id=$1`,
        [doc.docId, doc.actorId],
      );
    });
  }

  private encryptBankNo(raw: string | null | undefined): {
    enc: Buffer | null;
    last4: string | null;
  } {
    if (!raw?.trim()) return { enc: null, last4: null };
    const clean = raw.replace(/\s+/g, '');
    return {
      enc: Buffer.from(encrypt(clean, this.encKey), 'utf8'),
      last4: clean.slice(-4),
    };
  }

  private today() {
    return lagosDate(this.clock.now());
  }

  // ---------------------------------------------------------------- lazy defaults

  async ensureDefaultShift(tx: Tx, tenantId: string): Promise<{ id: string; rule: ShiftRule }> {
    const r = await tx.query(
      `SELECT id, start_time, end_time, grace_minutes, working_days
         FROM shifts WHERE is_default AND is_active LIMIT 1`,
    );
    if (r.rows[0]) {
      const x = r.rows[0];
      return {
        id: x.id as string,
        rule: {
          startTime: x.start_time as string,
          endTime: x.end_time as string,
          graceMinutes: Number(x.grace_minutes),
          workingDays: (x.working_days as number[]) ?? [1, 2, 3, 4, 5],
        },
      };
    }
    const id = randomUUID();
    await tx.query(
      `INSERT INTO shifts (id, tenant_id, name, start_time, end_time, grace_minutes, working_days, is_default, is_active)
       VALUES ($1,$2,'Standard 9-5','09:00','17:00',15,'{1,2,3,4,5}',true,true)
       ON CONFLICT DO NOTHING`,
      [id, tenantId],
    );
    const again = await tx.query(`SELECT id FROM shifts WHERE is_default AND is_active LIMIT 1`);
    return { id: (again.rows[0]?.id as string) ?? id, rule: DEFAULT_SHIFT };
  }

  private async ensureDefaultLeaveTypes(tx: Tx, tenantId: string) {
    const existing = await tx.query(`SELECT 1 FROM leave_types LIMIT 1`);
    if (existing.rowCount) return;
    const defaults = [
      { name: 'Annual Leave', days: 20, paid: true, carry: 5 },
      { name: 'Sick Leave', days: 10, paid: true, carry: 0 },
      { name: 'Unpaid Leave', days: 30, paid: false, carry: 0 },
    ];
    for (const d of defaults) {
      await tx.query(
        `INSERT INTO leave_types (id, tenant_id, name, days_per_year, is_paid, carry_over_max)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [randomUUID(), tenantId, d.name, d.days, d.paid, d.carry],
      );
    }
  }

  // ---------------------------------------------------------------- departments

  async listDepartments(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT d.id, d.code, d.name, d.description, d.is_active,
                COUNT(e.id) FILTER (WHERE e.status <> 'exited')::int AS headcount
           FROM departments d
           LEFT JOIN employees e ON e.department_id = d.id AND e.tenant_id = d.tenant_id
          WHERE d.is_active
          GROUP BY d.id
          ORDER BY lower(d.name)`,
      );
      return {
        departments: r.rows.map((x) => ({
          id: x.id as string,
          code: (x.code as string | null) ?? null,
          name: x.name as string,
          description: (x.description as string | null) ?? null,
          isActive: x.is_active as boolean,
          headcount: x.headcount as number,
        })),
      };
    });
  }

  async createDepartment(a: HrActor, i: z.infer<typeof departmentSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        const r = await tx.query(
          `INSERT INTO departments (id, tenant_id, code, name, description) VALUES ($1,$2,$3,$4,$5)
           RETURNING id, code, name, description, is_active`,
          [
            id,
            a.tenantId,
            i.code?.trim().toUpperCase() || null,
            i.name.trim(),
            i.description || null,
          ],
        );
        await this.audit.record(tx, {
          module: 'hr',
          action: 'department_created',
          entityType: 'department',
          entityId: id,
          summary: `Department ${i.name.trim()} created`,
        });
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          code: (x.code as string | null) ?? null,
          name: x.name as string,
          description: (x.description as string | null) ?? null,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'departments_name_live'))
        throw fail('DUPLICATE_DEPARTMENT', 409, 'A department with this name already exists');
      throw e;
    }
  }

  async updateDepartment(a: HrActor, id: string, i: z.infer<typeof updateDepartmentSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const cur = (await tx.query(`SELECT * FROM departments WHERE id=$1 FOR UPDATE`, [id]))
          .rows[0];
        if (!cur) throw fail('DEPARTMENT_NOT_FOUND', 404, 'Department not found');
        const r = await tx.query(
          `UPDATE departments SET code=$2, name=$3, description=$4, is_active=$5, updated_at=now()
            WHERE id=$1 RETURNING id, code, name, description, is_active`,
          [
            id,
            i.code !== undefined ? i.code?.trim().toUpperCase() || null : cur.code,
            i.name?.trim() ?? cur.name,
            i.description !== undefined ? i.description || null : cur.description,
            i.isActive ?? cur.is_active,
          ],
        );
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          code: (x.code as string | null) ?? null,
          name: x.name as string,
          description: (x.description as string | null) ?? null,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'departments_name_live'))
        throw fail('DUPLICATE_DEPARTMENT', 409, 'A department with this name already exists');
      throw e;
    }
  }

  // ---------------------------------------------------------------- designations

  async listDesignations(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT d.id, d.name, d.description, d.is_active,
                COUNT(e.id) FILTER (WHERE e.status <> 'exited')::int AS headcount
           FROM designations d
           LEFT JOIN employees e ON e.designation_id = d.id AND e.tenant_id = d.tenant_id
          WHERE d.is_active
          GROUP BY d.id
          ORDER BY lower(d.name)`,
      );
      return {
        designations: r.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          description: (x.description as string | null) ?? null,
          isActive: x.is_active as boolean,
          headcount: x.headcount as number,
        })),
      };
    });
  }

  async createDesignation(a: HrActor, i: z.infer<typeof designationSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        const r = await tx.query(
          `INSERT INTO designations (id, tenant_id, name, description) VALUES ($1,$2,$3,$4)
           RETURNING id, name, description, is_active`,
          [id, a.tenantId, i.name.trim(), i.description || null],
        );
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          name: x.name as string,
          description: (x.description as string | null) ?? null,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'designations_name_live'))
        throw fail('DUPLICATE_DESIGNATION', 409, 'A designation with this name already exists');
      throw e;
    }
  }

  async updateDesignation(a: HrActor, id: string, i: z.infer<typeof updateDesignationSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const cur = (await tx.query(`SELECT * FROM designations WHERE id=$1 FOR UPDATE`, [id]))
          .rows[0];
        if (!cur) throw fail('DESIGNATION_NOT_FOUND', 404, 'Designation not found');
        const r = await tx.query(
          `UPDATE designations SET name=$2, description=$3, is_active=$4, updated_at=now()
            WHERE id=$1 RETURNING id, name, description, is_active`,
          [
            id,
            i.name?.trim() ?? cur.name,
            i.description !== undefined ? i.description || null : cur.description,
            i.isActive ?? cur.is_active,
          ],
        );
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          name: x.name as string,
          description: (x.description as string | null) ?? null,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'designations_name_live'))
        throw fail('DUPLICATE_DESIGNATION', 409, 'A designation with this name already exists');
      throw e;
    }
  }

  // ---------------------------------------------------------------- shifts

  async listShifts(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      await this.ensureDefaultShift(tx, tenantId);
      const r = await tx.query(
        `SELECT id, name, start_time, end_time, grace_minutes, working_days, is_default, is_active
           FROM shifts WHERE is_active ORDER BY is_default DESC, lower(name)`,
      );
      return {
        shifts: r.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          startTime: x.start_time as string,
          endTime: x.end_time as string,
          graceMinutes: Number(x.grace_minutes),
          workingDays: (x.working_days as number[]) ?? [1, 2, 3, 4, 5],
          isDefault: x.is_default as boolean,
          isActive: x.is_active as boolean,
        })),
      };
    });
  }

  async createShift(a: HrActor, i: z.infer<typeof shiftSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        if (i.isDefault) await tx.query(`UPDATE shifts SET is_default = false WHERE is_default`);
        const id = randomUUID();
        const r = await tx.query(
          `INSERT INTO shifts (id, tenant_id, name, start_time, end_time, grace_minutes, working_days, is_default)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, name, start_time, end_time, grace_minutes, working_days, is_default, is_active`,
          [
            id,
            a.tenantId,
            i.name.trim(),
            i.startTime,
            i.endTime,
            i.graceMinutes ?? 15,
            i.workingDays ?? [1, 2, 3, 4, 5],
            i.isDefault ?? false,
          ],
        );
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          name: x.name as string,
          startTime: x.start_time as string,
          endTime: x.end_time as string,
          graceMinutes: Number(x.grace_minutes),
          workingDays: x.working_days as number[],
          isDefault: x.is_default as boolean,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'shifts_name_live'))
        throw fail('DUPLICATE_SHIFT', 409, 'A shift with this name already exists');
      throw e;
    }
  }

  async updateShift(a: HrActor, id: string, i: z.infer<typeof updateShiftSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM shifts WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw fail('SHIFT_NOT_FOUND', 404, 'Shift not found');
      if (i.isDefault)
        await tx.query(`UPDATE shifts SET is_default = false WHERE is_default AND id <> $1`, [id]);
      const r = await tx.query(
        `UPDATE shifts SET name=$2, start_time=$3, end_time=$4, grace_minutes=$5, working_days=$6, is_default=$7, is_active=$8
          WHERE id=$1 RETURNING id, name, start_time, end_time, grace_minutes, working_days, is_default, is_active`,
        [
          id,
          i.name?.trim() ?? cur.name,
          i.startTime ?? cur.start_time,
          i.endTime ?? cur.end_time,
          i.graceMinutes ?? cur.grace_minutes,
          i.workingDays ?? cur.working_days,
          i.isDefault ?? cur.is_default,
          i.isActive ?? cur.is_active,
        ],
      );
      const x = r.rows[0]!;
      return {
        id: x.id as string,
        name: x.name as string,
        startTime: x.start_time as string,
        endTime: x.end_time as string,
        graceMinutes: Number(x.grace_minutes),
        workingDays: x.working_days as number[],
        isDefault: x.is_default as boolean,
        isActive: x.is_active as boolean,
      };
    });
  }

  // ---------------------------------------------------------------- employees

  private mapEmployee(x: Record<string, unknown>) {
    return {
      id: x.id as string,
      staffNo: x.staff_no as string,
      userId: (x.user_id as string | null) ?? null,
      fullName: x.full_name as string,
      gender: (x.gender as string | null) ?? null,
      dateOfBirth: (x.date_of_birth as string | null) ?? null,
      phone: (x.phone as string | null) ?? null,
      email: (x.email as string | null) ?? null,
      address: (x.address as string | null) ?? null,
      nextOfKinName: (x.next_of_kin_name as string | null) ?? null,
      nextOfKinPhone: (x.next_of_kin_phone as string | null) ?? null,
      departmentId: (x.department_id as string | null) ?? null,
      departmentName: (x.department_name as string | null) ?? null,
      designationId: (x.designation_id as string | null) ?? null,
      designationName: (x.designation_name as string | null) ?? null,
      branchId: (x.branch_id as string | null) ?? null,
      branchName: (x.branch_name as string | null) ?? null,
      managerId: (x.manager_id as string | null) ?? null,
      managerName: (x.manager_name as string | null) ?? null,
      shiftId: (x.shift_id as string | null) ?? null,
      shiftName: (x.shift_name as string | null) ?? null,
      employmentType: x.employment_type as string,
      status: x.status as string,
      hireDate: x.hire_date as string,
      exitDate: (x.exit_date as string | null) ?? null,
      bankName: (x.bank_name as string | null) ?? null,
      bankAccountName: (x.bank_account_name as string | null) ?? null,
      bankAccountMasked: x.bank_account_last4
        ? `******${String(x.bank_account_last4)}`
        : maskBankAccount(x.bank_account_no as string | null),
    };
  }

  async listEmployees(
    tenantId: string,
    q: {
      search?: string;
      departmentId?: string;
      status?: string;
      employmentType?: string;
      limit?: number;
      offset?: number;
    },
    branchScope: 'all' | string[] = 'all',
  ) {
    const limit = q.limit ?? 50;
    const branchIds = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT e.id, e.staff_no, e.user_id, e.full_name, e.gender, e.date_of_birth::text AS date_of_birth,
                e.phone, e.email, e.address, e.next_of_kin_name, e.next_of_kin_phone,
                e.department_id, d.name AS department_name,
                e.designation_id, g.name AS designation_name,
                e.branch_id, b.name AS branch_name,
                e.manager_id, m.full_name AS manager_name,
                e.shift_id, s.name AS shift_name,
                e.employment_type, e.status, e.hire_date::text AS hire_date, e.exit_date::text AS exit_date,
                e.bank_name, e.bank_account_name, e.bank_account_no, e.bank_account_last4
           FROM employees e
           LEFT JOIN departments d ON d.id = e.department_id
           LEFT JOIN designations g ON g.id = e.designation_id
           LEFT JOIN branches b ON b.id = e.branch_id
           LEFT JOIN employees m ON m.id = e.manager_id
           LEFT JOIN shifts s ON s.id = e.shift_id
          WHERE ($1::text IS NULL OR e.full_name ILIKE $1 OR e.staff_no ILIKE $1 OR e.email ILIKE $1)
            AND ($2::uuid IS NULL OR e.department_id = $2)
            AND ($3::text IS NULL OR e.status = $3)
            AND ($4::text IS NULL OR e.employment_type = $4)
            AND ($7::uuid[] IS NULL OR e.branch_id IS NULL OR e.branch_id = ANY($7::uuid[]))
          ORDER BY lower(e.full_name)
          LIMIT $5 OFFSET $6`,
        [
          likePattern(q.search),
          q.departmentId ?? null,
          q.status ?? null,
          q.employmentType ?? null,
          limit + 1,
          q.offset ?? 0,
          branchIds,
        ],
      );
      const page = r.rows.slice(0, limit);
      return {
        employees: page.map((x) => this.mapEmployee(x)),
        more: r.rows.length > limit,
      };
    });
  }

  private async getEmployeeIn(tx: Tx, id: string) {
    const r = await tx.query(
      `SELECT e.id, e.staff_no, e.user_id, e.full_name, e.gender, e.date_of_birth::text AS date_of_birth,
              e.phone, e.email, e.address, e.next_of_kin_name, e.next_of_kin_phone,
              e.department_id, d.name AS department_name,
              e.designation_id, g.name AS designation_name,
              e.branch_id, b.name AS branch_name,
              e.manager_id, m.full_name AS manager_name,
              e.shift_id, s.name AS shift_name,
              e.employment_type, e.status, e.hire_date::text AS hire_date, e.exit_date::text AS exit_date,
              e.bank_name, e.bank_account_name, e.bank_account_no, e.bank_account_last4
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN designations g ON g.id = e.designation_id
         LEFT JOIN branches b ON b.id = e.branch_id
         LEFT JOIN employees m ON m.id = e.manager_id
         LEFT JOIN shifts s ON s.id = e.shift_id
        WHERE e.id = $1`,
      [id],
    );
    if (!r.rows[0]) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');
    return this.mapEmployee(r.rows[0]);
  }

  async getEmployee(tenantId: string, id: string, branchScope: 'all' | string[] = 'all') {
    return this.db.forTenant(tenantId, async (tx) => {
      const emp = await this.getEmployeeIn(tx, id);
      if (branchScope !== 'all' && emp.branchId && !branchScope.includes(emp.branchId)) {
        throw fail('FORBIDDEN', 403, 'You do not have access to employees in this branch');
      }
      return emp;
    });
  }

  async createEmployee(a: HrActor, i: z.infer<typeof employeeSchema>) {
    if (
      a.branchScope &&
      a.branchScope !== 'all' &&
      i.branchId &&
      !a.branchScope.includes(i.branchId)
    ) {
      throw fail('FORBIDDEN', 403, 'You do not have access to create employees in this branch');
    }
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        const bank = this.encryptBankNo(i.bankAccountNo);
        await tx.query(
          `INSERT INTO employees
             (id, tenant_id, staff_no, user_id, full_name, gender, date_of_birth, phone, email, address,
              next_of_kin_name, next_of_kin_phone, department_id, designation_id, branch_id, manager_id,
              shift_id, employment_type, status, hire_date, exit_date, bank_name, bank_account_name, bank_account_no_enc, bank_account_last4, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)`,
          [
            id,
            a.tenantId,
            i.staffNo.trim(),
            i.userId ?? null,
            i.fullName.trim(),
            i.gender ?? null,
            i.dateOfBirth ?? null,
            i.phone || null,
            i.email ?? null,
            i.address || null,
            i.nextOfKinName || null,
            i.nextOfKinPhone || null,
            i.departmentId ?? null,
            i.designationId ?? null,
            i.branchId ?? null,
            i.managerId ?? null,
            i.shiftId ?? null,
            i.employmentType ?? 'full_time',
            i.status ?? 'active',
            i.hireDate,
            i.exitDate ?? null,
            i.bankName || null,
            i.bankAccountName || null,
            bank.enc,
            bank.last4,
            a.userId,
          ],
        );
        await this.audit.record(tx, {
          module: 'hr',
          action: 'employee_created',
          entityType: 'employee',
          entityId: id,
          summary: `Employee ${i.fullName.trim()} (${i.staffNo.trim()}) added`,
        });
        return this.getEmployeeIn(tx, id);
      });
    } catch (e) {
      if (isUnique(e, 'employees_staff_no_uniq'))
        throw fail('DUPLICATE_STAFF_NO', 409, 'Another employee already has this staff number');
      if (isUnique(e, 'employees_user_uniq'))
        throw fail(
          'USER_ALREADY_LINKED',
          409,
          'That login user is already linked to another employee',
        );
      throw e;
    }
  }

  async updateEmployee(a: HrActor, id: string, i: z.infer<typeof updateEmployeeSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const cur = (await tx.query(`SELECT * FROM employees WHERE id=$1 FOR UPDATE`, [id]))
          .rows[0];
        if (!cur) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');
        if (a.branchScope && a.branchScope !== 'all') {
          if (cur.branch_id && !a.branchScope.includes(cur.branch_id as string)) {
            throw fail('FORBIDDEN', 403, 'You do not have access to employees in this branch');
          }
          if (i.branchId && !a.branchScope.includes(i.branchId)) {
            throw fail('FORBIDDEN', 403, 'You do not have access to move employees to this branch');
          }
        }
        if (i.managerId && i.managerId === id) {
          throw fail('INVALID_MANAGER', 422, 'An employee cannot be their own manager');
        }
        const bank =
          i.bankAccountNo !== undefined
            ? this.encryptBankNo(i.bankAccountNo)
            : { enc: cur.bank_account_no_enc, last4: cur.bank_account_last4 };
        await tx.query(
          `UPDATE employees
              SET staff_no=$2, user_id=$3, full_name=$4, gender=$5, date_of_birth=$6, phone=$7, email=$8,
                  address=$9, next_of_kin_name=$10, next_of_kin_phone=$11, department_id=$12, designation_id=$13,
                  branch_id=$14, manager_id=$15, shift_id=$16, employment_type=$17, status=$18, hire_date=$19,
                  exit_date=$20, bank_name=$21, bank_account_name=$22, bank_account_no=NULL, bank_account_no_enc=$23, bank_account_last4=$24, updated_at=now()
            WHERE id=$1`,
          [
            id,
            i.staffNo?.trim() ?? cur.staff_no,
            i.userId !== undefined ? i.userId : cur.user_id,
            i.fullName?.trim() ?? cur.full_name,
            i.gender !== undefined ? i.gender : cur.gender,
            i.dateOfBirth !== undefined ? i.dateOfBirth : cur.date_of_birth,
            i.phone !== undefined ? i.phone || null : cur.phone,
            i.email !== undefined ? i.email : cur.email,
            i.address !== undefined ? i.address || null : cur.address,
            i.nextOfKinName !== undefined ? i.nextOfKinName || null : cur.next_of_kin_name,
            i.nextOfKinPhone !== undefined ? i.nextOfKinPhone || null : cur.next_of_kin_phone,
            i.departmentId !== undefined ? i.departmentId : cur.department_id,
            i.designationId !== undefined ? i.designationId : cur.designation_id,
            i.branchId !== undefined ? i.branchId : cur.branch_id,
            i.managerId !== undefined ? i.managerId : cur.manager_id,
            i.shiftId !== undefined ? i.shiftId : cur.shift_id,
            i.employmentType ?? cur.employment_type,
            i.status ?? cur.status,
            i.hireDate ?? cur.hire_date,
            i.exitDate !== undefined ? i.exitDate : cur.exit_date,
            i.bankName !== undefined ? i.bankName || null : cur.bank_name,
            i.bankAccountName !== undefined ? i.bankAccountName || null : cur.bank_account_name,
            bank.enc,
            bank.last4,
          ],
        );
        await this.audit.record(tx, {
          module: 'hr',
          action: 'employee_updated',
          entityType: 'employee',
          entityId: id,
          summary: `Employee ${i.fullName?.trim() ?? cur.full_name} updated`,
        });
        return this.getEmployeeIn(tx, id);
      });
    } catch (e) {
      if (isUnique(e, 'employees_staff_no_uniq'))
        throw fail('DUPLICATE_STAFF_NO', 409, 'Another employee already has this staff number');
      if (isUnique(e, 'employees_user_uniq'))
        throw fail(
          'USER_ALREADY_LINKED',
          409,
          'That login user is already linked to another employee',
        );
      throw e;
    }
  }

  async importEmployeesCsv(a: HrActor, i: z.infer<typeof hrImportSchema>) {
    let parsed: ReturnType<typeof readEmployeesCsv>;
    try {
      parsed = readEmployeesCsv(i.csv, this.today());
    } catch (e) {
      throw fail('INVALID_CSV', 422, (e as Error).message);
    }

    return this.db.forTenant(a.tenantId, async (tx) => {
      const existing = await tx.query(`SELECT lower(btrim(staff_no)) AS s FROM employees`);
      const existingNos = new Set(existing.rows.map((r) => r.s as string));

      const rows = parsed.rows.map((row) => {
        if (row.status !== 'ok' || !row.data) return row;
        if (existingNos.has(row.data.staffNo.toLowerCase())) {
          return {
            ...row,
            status: 'duplicate' as const,
            reason: 'An employee with this staff number already exists',
          };
        }
        return row;
      });

      const okRows = rows.filter((r) => r.status === 'ok' && r.data);
      const summary = {
        total: rows.length,
        valid: okRows.length,
        duplicates: rows.filter((r) => r.status === 'duplicate').length,
        invalid: rows.filter((r) => r.status === 'invalid').length,
        ignoredColumns: parsed.ignoredColumns,
      };

      if (!i.commit || okRows.length === 0) {
        return { committed: false, imported: 0, summary, rows };
      }

      const deptMap = new Map<string, string>();
      for (const r of (
        await tx.query(`SELECT id, lower(btrim(name)) AS n FROM departments WHERE is_active`)
      ).rows) {
        deptMap.set(r.n as string, r.id as string);
      }
      const desigMap = new Map<string, string>();
      for (const r of (
        await tx.query(`SELECT id, lower(btrim(name)) AS n FROM designations WHERE is_active`)
      ).rows) {
        desigMap.set(r.n as string, r.id as string);
      }

      for (const row of okRows) {
        const d = row.data!;
        let deptId: string | null = null;
        if (d.departmentName) {
          const k = d.departmentName.toLowerCase();
          deptId = deptMap.get(k) ?? null;
          if (!deptId) {
            deptId = randomUUID();
            await tx.query(`INSERT INTO departments (id, tenant_id, name) VALUES ($1,$2,$3)`, [
              deptId,
              a.tenantId,
              d.departmentName,
            ]);
            deptMap.set(k, deptId);
          }
        }
        let desigId: string | null = null;
        if (d.designationName) {
          const k = d.designationName.toLowerCase();
          desigId = desigMap.get(k) ?? null;
          if (!desigId) {
            desigId = randomUUID();
            await tx.query(`INSERT INTO designations (id, tenant_id, name) VALUES ($1,$2,$3)`, [
              desigId,
              a.tenantId,
              d.designationName,
            ]);
            desigMap.set(k, desigId);
          }
        }
        await tx.query(
          `INSERT INTO employees
             (id, tenant_id, staff_no, full_name, email, phone, gender, department_id, designation_id,
              employment_type, hire_date, address, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            randomUUID(),
            a.tenantId,
            d.staffNo,
            d.fullName,
            d.email ?? null,
            d.phone ?? null,
            d.gender ?? null,
            deptId,
            desigId,
            d.employmentType,
            d.hireDate,
            d.address ?? null,
            a.userId,
          ],
        );
      }

      await this.audit.record(tx, {
        module: 'hr',
        action: 'employees_imported',
        category: 'data',
        summary: `Imported ${okRows.length} employee${okRows.length === 1 ? '' : 's'} from CSV`,
      });

      return { committed: true, imported: okRows.length, summary, rows };
    });
  }

  // ---------------------------------------------------------------- leave types & balances

  async listLeaveTypes(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      await this.ensureDefaultLeaveTypes(tx, tenantId);
      const r = await tx.query(
        `SELECT id, name, days_per_year, is_paid, carry_over_max, is_active
           FROM leave_types WHERE is_active ORDER BY lower(name)`,
      );
      return {
        leaveTypes: r.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          daysPerYear: Number(x.days_per_year),
          isPaid: x.is_paid as boolean,
          carryOverMax: Number(x.carry_over_max),
          isActive: x.is_active as boolean,
        })),
      };
    });
  }

  async createLeaveType(a: HrActor, i: z.infer<typeof leaveTypeSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        const r = await tx.query(
          `INSERT INTO leave_types (id, tenant_id, name, days_per_year, is_paid, carry_over_max)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id, name, days_per_year, is_paid, carry_over_max, is_active`,
          [id, a.tenantId, i.name.trim(), i.daysPerYear, i.isPaid ?? true, i.carryOverMax ?? 0],
        );
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          name: x.name as string,
          daysPerYear: Number(x.days_per_year),
          isPaid: x.is_paid as boolean,
          carryOverMax: Number(x.carry_over_max),
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'leave_types_name_live'))
        throw fail('DUPLICATE_LEAVE_TYPE', 409, 'A leave type with this name already exists');
      throw e;
    }
  }

  async updateLeaveType(a: HrActor, id: string, i: z.infer<typeof updateLeaveTypeSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM leave_types WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!cur) throw fail('LEAVE_TYPE_NOT_FOUND', 404, 'Leave type not found');
      const r = await tx.query(
        `UPDATE leave_types SET name=$2, days_per_year=$3, is_paid=$4, carry_over_max=$5, is_active=$6
          WHERE id=$1 RETURNING id, name, days_per_year, is_paid, carry_over_max, is_active`,
        [
          id,
          i.name?.trim() ?? cur.name,
          i.daysPerYear ?? cur.days_per_year,
          i.isPaid ?? cur.is_paid,
          i.carryOverMax ?? cur.carry_over_max,
          i.isActive ?? cur.is_active,
        ],
      );
      const x = r.rows[0]!;
      return {
        id: x.id as string,
        name: x.name as string,
        daysPerYear: Number(x.days_per_year),
        isPaid: x.is_paid as boolean,
        carryOverMax: Number(x.carry_over_max),
        isActive: x.is_active as boolean,
      };
    });
  }

  /** Remaining leave balance for one employee and leave type in a calendar year. */
  private async leaveBalanceIn(tx: Tx, employeeId: string, leaveTypeId: string, year: number) {
    const lt = (
      await tx.query(`SELECT days_per_year, name FROM leave_types WHERE id=$1`, [leaveTypeId])
    ).rows[0];
    if (!lt) throw fail('LEAVE_TYPE_NOT_FOUND', 404, 'Leave type not found');
    const usedRes = await tx.query(
      `SELECT COALESCE(SUM(days), 0) AS used
         FROM leave_requests
        WHERE employee_id=$1 AND leave_type_id=$2 AND status='approved'
          AND EXTRACT(YEAR FROM start_date) = $3`,
      [employeeId, leaveTypeId, year],
    );
    const entitled = Number(lt.days_per_year);
    const used = Number(usedRes.rows[0]!.used);
    return {
      entitled,
      used,
      remaining: Math.max(0, entitled - used),
      leaveTypeName: lt.name as string,
    };
  }

  async employeeLeaveBalances(
    tenantId: string,
    employeeId: string,
    year?: number,
    branchScope: 'all' | string[] = 'all',
  ) {
    const yr = year ?? Number(this.today().slice(0, 4));
    return this.db.forTenant(tenantId, async (tx) => {
      if (branchScope !== 'all') {
        const emp = (await tx.query(`SELECT branch_id FROM employees WHERE id=$1`, [employeeId]))
          .rows[0];
        if (!emp) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');
        if (emp.branch_id && !branchScope.includes(emp.branch_id as string)) {
          throw fail('FORBIDDEN', 403, 'You do not have access to employees in this branch');
        }
      }
      await this.ensureDefaultLeaveTypes(tx, tenantId);
      const types = await tx.query(
        `SELECT id, name, days_per_year, is_paid FROM leave_types WHERE is_active ORDER BY lower(name)`,
      );
      const balances = [];
      for (const t of types.rows) {
        const b = await this.leaveBalanceIn(tx, employeeId, t.id as string, yr);
        balances.push({
          leaveTypeId: t.id as string,
          leaveTypeName: t.name as string,
          isPaid: t.is_paid as boolean,
          entitled: b.entitled,
          used: b.used,
          remaining: b.remaining,
        });
      }
      return { year: yr, employeeId, balances };
    });
  }

  // ---------------------------------------------------------------- leave requests (HR-006)

  async listLeaveRequests(
    tenantId: string,
    q: { employeeId?: string; status?: string; from?: string; to?: string },
    branchScope: 'all' | string[] = 'all',
  ) {
    const allowedBranches = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT lr.id, lr.employee_id, e.full_name AS employee_name, e.staff_no, d.name AS department_name,
                lr.leave_type_id, lt.name AS leave_type_name, lt.is_paid,
                lr.start_date::text AS start_date, lr.end_date::text AS end_date,
                lr.days, lr.reason, lr.status, lr.decision_note,
                u.name AS decided_by_name, lr.decided_at,
                lr.manager_status, lr.manager_note, mu.name AS manager_name
           FROM leave_requests lr
           LEFT JOIN users mu ON mu.id = lr.manager_user_id
           JOIN employees e ON e.id = lr.employee_id
           LEFT JOIN departments d ON d.id = e.department_id
           JOIN leave_types lt ON lt.id = lr.leave_type_id
           LEFT JOIN users u ON u.id = lr.decided_by
          WHERE ($1::uuid IS NULL OR lr.employee_id = $1)
            AND ($2::text IS NULL OR lr.status = $2)
            AND ($3::date IS NULL OR lr.end_date >= $3)
            AND ($4::date IS NULL OR lr.start_date <= $4)
            AND ($5::uuid[] IS NULL OR e.branch_id IS NULL OR e.branch_id = ANY($5))
          ORDER BY lr.start_date DESC, lr.created_at DESC`,
        [q.employeeId ?? null, q.status ?? null, q.from ?? null, q.to ?? null, allowedBranches],
      );

      // Highlight overlapping approved leave dates (HR-006)
      const rows = r.rows.map((x) => ({
        id: x.id as string,
        employeeId: x.employee_id as string,
        employeeName: x.employee_name as string,
        staffNo: x.staff_no as string,
        departmentName: (x.department_name as string | null) ?? null,
        leaveTypeId: x.leave_type_id as string,
        leaveTypeName: x.leave_type_name as string,
        isPaid: x.is_paid as boolean,
        startDate: x.start_date as string,
        endDate: x.end_date as string,
        days: Number(x.days),
        reason: (x.reason as string | null) ?? null,
        status: x.status as string,
        decisionNote: (x.decision_note as string | null) ?? null,
        decidedByName: (x.decided_by_name as string | null) ?? null,
        /** The line manager's step, when the request had one: pending, approved, rejected, or skipped by HR. */
        managerStatus: (x.manager_status as string | null) ?? null,
        managerName: (x.manager_name as string | null) ?? null,
        managerNote: (x.manager_note as string | null) ?? null,
        overlapsApproved: false,
      }));

      const approved = rows.filter((x) => x.status === 'approved');
      for (const row of rows) {
        row.overlapsApproved = approved.some(
          (a) => a.id !== row.id && a.startDate <= row.endDate && a.endDate >= row.startDate,
        );
      }

      return { requests: rows };
    });
  }

  async createLeaveRequest(a: HrActor, i: z.infer<typeof leaveRequestSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const emp = (
        await tx.query(
          `SELECT e.id, e.full_name, e.shift_id, s.working_days
             FROM employees e LEFT JOIN shifts s ON s.id = e.shift_id
            WHERE e.id=$1`,
          [i.employeeId],
        )
      ).rows[0];
      if (!emp) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');

      const workingDays = (emp.working_days as number[] | null) ?? [1, 2, 3, 4, 5];
      const days = i.days ?? countWorkingDays(i.startDate, i.endDate, workingDays);
      if (days <= 0) {
        throw fail(
          'NO_WORKING_DAYS',
          422,
          'The chosen date range contains no working days. Pick working days or specify the number of days.',
        );
      }

      // Check overlapping request for the same employee
      const selfOverlap = await tx.query(
        `SELECT 1 FROM leave_requests
          WHERE employee_id=$1 AND status IN ('pending','approved')
            AND start_date <= $3 AND end_date >= $2 LIMIT 1`,
        [i.employeeId, i.startDate, i.endDate],
      );
      if (selfOverlap.rowCount) {
        throw fail(
          'OVERLAPPING_LEAVE',
          409,
          'This employee already has a pending or approved leave request during those dates',
        );
      }

      // Check remaining balance
      const year = Number(i.startDate.slice(0, 4));
      const bal = await this.leaveBalanceIn(tx, i.employeeId, i.leaveTypeId, year);
      if (days > bal.remaining) {
        throw fail(
          'INSUFFICIENT_LEAVE_BALANCE',
          409,
          `Only ${bal.remaining} day(s) of ${bal.leaveTypeName} remaining in ${year} (requested ${days})`,
        );
      }

      const id = randomUUID();
      await tx.query(
        `INSERT INTO leave_requests (id, tenant_id, employee_id, leave_type_id, start_date, end_date, days, reason, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9)`,
        [
          id,
          a.tenantId,
          i.employeeId,
          i.leaveTypeId,
          i.startDate,
          i.endDate,
          days,
          i.reason || null,
          a.userId,
        ],
      );

      // Register in the unified approval workflow so the request shows in /approvals and triggers notifications (WF-001).
      const wf = await this.workflow.create(tx, a, {
        docType: 'leave_request',
        docId: id,
        title: `${emp.full_name} — ${bal.leaveTypeName} (${days}d: ${i.startDate} to ${i.endDate})`,
      });
      await tx.query(`UPDATE leave_requests SET workflow_id=$2 WHERE id=$1`, [id, wf.id]);
      // The line manager decides first, when the employee has one who can sign in. HR sees the request once they approve.
      const manager = await this.lineManagerOf(tx, i.employeeId, a.userId);
      if (manager) {
        await tx.query(
          `UPDATE leave_requests SET manager_user_id=$2, manager_status='pending' WHERE id=$1`,
          [id, manager.userId],
        );
        await this.notify.create(tx, a.tenantId, {
          userId: manager.userId,
          email: manager.email,
          category: 'approvals',
          title: `Leave request from ${emp.full_name}`,
          body: `${bal.leaveTypeName}, ${days} day(s): ${i.startDate} to ${i.endDate}.${i.reason ? ` ${i.reason}` : ''}`,
          link: '/hr/me',
        });
      } else {
        await this.workflow.transition(
          tx,
          {
            userId: a.userId,
            tenantId: a.tenantId,
            roleId: a.roleId,
            roleKey: a.roleKey,
            branchScope: a.branchScope ?? 'all',
            permissions: a.permissions ?? new Set(['hr:leave:create']),
          },
          wf.id,
          'submit',
          { comment: i.reason },
        );
      }

      await this.audit.record(tx, {
        module: 'hr',
        action: 'leave_requested',
        entityType: 'leave_request',
        entityId: id,
        summary: `Leave request for ${emp.full_name}: ${days} day(s) (${i.startDate} to ${i.endDate})`,
      });

      return {
        id,
        workflowId: wf.id,
        status: 'pending',
        waitingFor: manager ? ('line_manager' as const) : ('hr' as const),
        managerName: manager?.name ?? null,
        days,
        remainingAfterIfApproved: bal.remaining - days,
      };
    });
  }

  async approveLeaveRequest(a: HrActor, id: string, i: z.infer<typeof leaveDecisionSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const lr = (await tx.query(`SELECT * FROM leave_requests WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!lr) throw fail('LEAVE_REQUEST_NOT_FOUND', 404, 'Leave request not found');
      if (lr.status !== 'pending') {
        throw fail(
          'INVALID_TRANSITION',
          409,
          `Cannot approve a leave request that is ${lr.status}`,
        );
      }
      // HR deciding before the line manager has (they are away, say): the manager step is recorded as skipped
      if (lr.manager_status === 'pending') await this.skipManager(tx, a, lr);
      if (lr.workflow_id) {
        await this.workflow.transition(
          tx,
          {
            userId: a.userId,
            tenantId: a.tenantId,
            roleId: a.roleId,
            roleKey: a.roleKey,
            branchScope: a.branchScope ?? 'all',
            permissions: a.permissions ?? new Set(['hr:leave:approve']),
          },
          lr.workflow_id as string,
          'approve',
          { comment: i.note },
        );
        if (i.note) {
          await tx.query(`UPDATE leave_requests SET decision_note=$2 WHERE id=$1`, [id, i.note]);
        }
        return { id, status: 'approved' };
      }

      const year = Number(String(lr.start_date).slice(0, 4));
      const bal = await this.leaveBalanceIn(
        tx,
        lr.employee_id as string,
        lr.leave_type_id as string,
        year,
      );
      if (Number(lr.days) > bal.remaining) {
        throw fail(
          'INSUFFICIENT_LEAVE_BALANCE',
          409,
          `Only ${bal.remaining} day(s) remaining; cannot approve ${lr.days} day(s)`,
        );
      }

      await tx.query(
        `UPDATE leave_requests
            SET status='approved', decided_by=$2, decided_at=now(), decision_note=$3, updated_at=now()
          WHERE id=$1`,
        [id, a.userId, i.note || null],
      );
      await this.audit.record(tx, {
        module: 'hr',
        action: 'leave_approved',
        entityType: 'leave_request',
        entityId: id,
        summary: `Leave request approved (${lr.days} day(s))`,
      });
      return { id, status: 'approved' };
    });
  }

  async rejectLeaveRequest(a: HrActor, id: string, i: z.infer<typeof leaveDecisionSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const lr = (await tx.query(`SELECT * FROM leave_requests WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!lr) throw fail('LEAVE_REQUEST_NOT_FOUND', 404, 'Leave request not found');
      if (lr.status !== 'pending') {
        throw fail('INVALID_TRANSITION', 409, `Cannot reject a leave request that is ${lr.status}`);
      }
      if (lr.manager_status === 'pending') {
        // never reached HR's queue: the draft workflow is closed rather than rejected
        await tx.query(
          `UPDATE leave_requests SET manager_status='skipped', manager_decided_at=now() WHERE id=$1`,
          [id],
        );
        if (lr.workflow_id)
          await this.workflow.transition(
            tx,
            this.asRequester(lr, a.tenantId),
            lr.workflow_id,
            'cancel',
            {
              comment: i.note || 'Rejected by HR',
            },
          );
      } else if (lr.workflow_id) {
        await this.workflow.transition(
          tx,
          {
            userId: a.userId,
            tenantId: a.tenantId,
            roleId: a.roleId,
            roleKey: a.roleKey,
            branchScope: a.branchScope ?? 'all',
            permissions: a.permissions ?? new Set(['hr:leave:approve']),
          },
          lr.workflow_id as string,
          'reject',
          { comment: i.note || 'Rejected' },
        );
      }
      await tx.query(
        `UPDATE leave_requests
            SET status='rejected', decided_by=$2, decided_at=now(), decision_note=$3, updated_at=now()
          WHERE id=$1`,
        [id, a.userId, i.note || null],
      );
      await this.audit.record(tx, {
        module: 'hr',
        action: 'leave_rejected',
        entityType: 'leave_request',
        entityId: id,
        summary: `Leave request rejected${i.note ? `: ${i.note}` : ''}`,
      });
      return { id, status: 'rejected' };
    });
  }

  // ---------------------------------------------------------------- line manager approval

  /** The employee's line manager, when they have a login and are not the person asking (HR filing for their own report). */
  private async lineManagerOf(tx: Tx, employeeId: string, requesterUserId: string) {
    const r = (
      await tx.query(
        `SELECT m.user_id FROM employees e JOIN employees m ON m.id = e.manager_id
          WHERE e.id=$1 AND m.user_id IS NOT NULL AND m.status <> 'exited'
            AND m.user_id IS DISTINCT FROM e.user_id AND m.user_id <> $2`,
        [employeeId, requesterUserId],
      )
    ).rows[0];
    if (!r) return null;
    const u = await userById(tx, r.user_id as string);
    return u ? { userId: u.userId, email: u.email, name: u.name } : null;
  }

  /** The workflow's submit and cancel belong to whoever filed the request; the manager step acts for them. */
  private asRequester(lr: Record<string, any>, tenantId: string) {
    return {
      userId: lr.created_by as string,
      tenantId,
      branchScope: 'all' as const,
      permissions: new Set(['hr:leave:create']),
    };
  }

  private async skipManager(tx: Tx, a: HrActor, lr: Record<string, any>) {
    await tx.query(
      `UPDATE leave_requests SET manager_status='skipped', manager_decided_at=now(),
              manager_note=COALESCE(manager_note, 'Decided by HR before the line manager') WHERE id=$1`,
      [lr.id],
    );
    if (lr.workflow_id)
      await this.workflow.transition(
        tx,
        this.asRequester(lr, a.tenantId),
        lr.workflow_id,
        'submit',
        {
          comment: 'Sent to HR without the line manager',
        },
      );
  }

  /** Leave requests from the people who report to this person: waiting for them first, then what they decided recently. */
  async teamLeave(a: HrActor) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT lr.id, e.full_name, e.staff_no, lt.name AS leave_type, lr.start_date::text AS start_date,
                lr.end_date::text AS end_date, lr.days, lr.reason, lr.status, lr.manager_status, lr.manager_note,
                lr.created_at
           FROM leave_requests lr
           JOIN employees e ON e.id = lr.employee_id
           JOIN leave_types lt ON lt.id = lr.leave_type_id
          WHERE lr.manager_user_id = $1
          ORDER BY lr.manager_status <> 'pending', lr.start_date DESC LIMIT 100`,
        [a.userId],
      );
      const rows = r.rows.map((x) => ({
        id: x.id as string,
        employeeName: x.full_name as string,
        staffNo: x.staff_no as string,
        leaveType: x.leave_type as string,
        startDate: x.start_date as string,
        endDate: x.end_date as string,
        days: Number(x.days),
        reason: (x.reason as string | null) ?? null,
        status: x.status as string,
        managerStatus: x.manager_status as 'pending' | 'approved' | 'rejected' | 'skipped',
        managerNote: (x.manager_note as string | null) ?? null,
      }));
      // who else in the team is away at the same time, to help the manager decide
      for (const row of rows.filter((x) => x.managerStatus === 'pending')) {
        const clash = await tx.query(
          `SELECT e.full_name FROM leave_requests lr2 JOIN employees e ON e.id = lr2.employee_id
            WHERE lr2.manager_user_id = $1 AND lr2.id <> $2 AND lr2.status IN ('pending','approved')
              AND lr2.start_date <= $4 AND lr2.end_date >= $3`,
          [a.userId, row.id, row.startDate, row.endDate],
        );
        (row as typeof row & { overlaps?: string[] }).overlaps = clash.rows.map(
          (c) => c.full_name as string,
        );
      }
      return { requests: rows };
    });
  }

  /** The line manager's decision. Approving passes the request to HR; declining ends it and tells the employee. */
  async managerDecide(a: HrActor, id: string, decision: 'approve' | 'reject', note?: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const lr = (
        await tx.query(
          `SELECT lr.*, e.full_name, e.user_id AS employee_user_id FROM leave_requests lr
             JOIN employees e ON e.id = lr.employee_id WHERE lr.id=$1 FOR UPDATE OF lr`,
          [id],
        )
      ).rows[0];
      if (!lr || lr.manager_user_id !== a.userId)
        throw fail('LEAVE_REQUEST_NOT_FOUND', 404, 'Leave request not found');
      if (lr.manager_status !== 'pending' || lr.status !== 'pending')
        throw fail('ALREADY_DECIDED', 409, 'This request has already been decided');
      if (decision === 'reject' && !note?.trim())
        throw fail('NOTE_REQUIRED', 422, 'Say why the request is declined');
      const comment = note?.trim() || null;
      if (decision === 'approve') {
        await tx.query(
          `UPDATE leave_requests SET manager_status='approved', manager_note=$2, manager_decided_at=now(), updated_at=now()
            WHERE id=$1`,
          [id, comment],
        );
        // now it reaches HR's approval queue (and HR is notified by the workflow)
        if (lr.workflow_id)
          await this.workflow.transition(
            tx,
            this.asRequester(lr, a.tenantId),
            lr.workflow_id,
            'submit',
            {
              comment: `Approved by line manager${comment ? `: ${comment}` : ''}`,
            },
          );
      } else {
        await tx.query(
          `UPDATE leave_requests SET manager_status='rejected', manager_note=$2, manager_decided_at=now(),
                  status='rejected', decided_by=$3, decided_at=now(), decision_note=$2, updated_at=now()
            WHERE id=$1`,
          [id, comment, a.userId],
        );
        if (lr.workflow_id)
          await this.workflow.transition(
            tx,
            this.asRequester(lr, a.tenantId),
            lr.workflow_id,
            'cancel',
            {
              comment: `Declined by line manager: ${comment}`,
            },
          );
      }
      const emp = lr.employee_user_id ? await userById(tx, lr.employee_user_id) : undefined;
      if (emp)
        await this.notify.create(tx, a.tenantId, {
          userId: emp.userId,
          email: emp.email,
          category: 'approvals',
          title:
            decision === 'approve'
              ? 'Your manager approved your leave request'
              : 'Your manager declined your leave request',
          body:
            decision === 'approve'
              ? `It now goes to HR for the final decision.${comment ? ` Note: ${comment}` : ''}`
              : (comment ?? ''),
          link: '/hr/me',
        });
      await this.audit.record(tx, {
        module: 'hr',
        action: decision === 'approve' ? 'leave_manager_approved' : 'leave_manager_rejected',
        entityType: 'leave_request',
        entityId: id,
        summary: `Line manager ${decision === 'approve' ? 'approved' : 'declined'} leave for ${lr.full_name}`,
      });
      return { id, managerStatus: decision === 'approve' ? 'approved' : 'rejected' };
    });
  }

  // ---------------------------------------------------------------- attendance (HR-007)

  private async shiftForEmployee(tx: Tx, tenantId: string, employeeId: string) {
    const r = await tx.query(
      `SELECT s.id, s.start_time, s.end_time, s.grace_minutes, s.working_days
         FROM employees e JOIN shifts s ON s.id = e.shift_id WHERE e.id=$1`,
      [employeeId],
    );
    if (r.rows[0]) {
      const x = r.rows[0];
      return {
        id: x.id as string,
        rule: {
          startTime: x.start_time as string,
          endTime: x.end_time as string,
          graceMinutes: Number(x.grace_minutes),
          workingDays: (x.working_days as number[]) ?? [1, 2, 3, 4, 5],
        },
      };
    }
    return this.ensureDefaultShift(tx, tenantId);
  }

  async listAttendance(
    tenantId: string,
    q: { employeeId?: string; from?: string; to?: string; status?: string },
    branchScope: 'all' | string[] = 'all',
  ) {
    const allowedBranches = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT a.id, a.employee_id, e.full_name AS employee_name, e.staff_no, d.name AS department_name,
                a.work_date::text AS work_date, a.clock_in, a.clock_out, a.status,
                a.late_minutes, a.overtime_minutes, a.worked_minutes, a.source, a.note
           FROM attendance_records a
           JOIN employees e ON e.id = a.employee_id
           LEFT JOIN departments d ON d.id = e.department_id
          WHERE ($1::uuid IS NULL OR a.employee_id = $1)
            AND ($2::date IS NULL OR a.work_date >= $2)
            AND ($3::date IS NULL OR a.work_date <= $3)
            AND ($4::text IS NULL OR a.status = $4)
            AND ($5::uuid[] IS NULL OR e.branch_id IS NULL OR e.branch_id = ANY($5))
          ORDER BY a.work_date DESC, lower(e.full_name)
          LIMIT 200`,
        [q.employeeId ?? null, q.from ?? null, q.to ?? null, q.status ?? null, allowedBranches],
      );
      return {
        records: r.rows.map((x) => ({
          id: x.id as string,
          employeeId: x.employee_id as string,
          employeeName: x.employee_name as string,
          staffNo: x.staff_no as string,
          departmentName: (x.department_name as string | null) ?? null,
          workDate: x.work_date as string,
          clockIn: (x.clock_in as string | null) ?? null,
          clockOut: (x.clock_out as string | null) ?? null,
          status: x.status as string,
          lateMinutes: Number(x.late_minutes),
          overtimeMinutes: Number(x.overtime_minutes),
          workedMinutes: Number(x.worked_minutes),
          source: x.source as string,
          note: (x.note as string | null) ?? null,
        })),
      };
    });
  }

  async recordAttendance(a: HrActor, i: z.infer<typeof attendanceSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const emp = await tx.query(`SELECT id FROM employees WHERE id=$1`, [i.employeeId]);
      if (!emp.rowCount) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');

      const shift = await this.shiftForEmployee(tx, a.tenantId, i.employeeId);
      const clockIn = i.clockIn ? new Date(i.clockIn) : null;
      const clockOut = i.clockOut ? new Date(i.clockOut) : null;
      const evaluated = evaluateAttendance(shift.rule, clockIn, clockOut);
      const status = i.status ?? evaluated.status;

      const r = await tx.query(
        `INSERT INTO attendance_records
           (id, tenant_id, employee_id, work_date, shift_id, clock_in, clock_out, status,
            late_minutes, overtime_minutes, worked_minutes, source, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'manual',$12,$13)
         ON CONFLICT (tenant_id, employee_id, work_date) DO UPDATE
            SET shift_id = EXCLUDED.shift_id,
                clock_in = EXCLUDED.clock_in,
                clock_out = EXCLUDED.clock_out,
                status = EXCLUDED.status,
                late_minutes = EXCLUDED.late_minutes,
                overtime_minutes = EXCLUDED.overtime_minutes,
                worked_minutes = EXCLUDED.worked_minutes,
                note = EXCLUDED.note,
                updated_at = now()
         RETURNING id, work_date::text AS work_date, status, late_minutes, overtime_minutes, worked_minutes`,
        [
          randomUUID(),
          a.tenantId,
          i.employeeId,
          i.workDate,
          shift.id,
          clockIn ? clockIn.toISOString() : null,
          clockOut ? clockOut.toISOString() : null,
          status,
          evaluated.lateMinutes,
          evaluated.overtimeMinutes,
          evaluated.workedMinutes,
          i.note || null,
          a.userId,
        ],
      );
      const x = r.rows[0]!;
      return {
        id: x.id as string,
        workDate: x.work_date as string,
        status: x.status as string,
        lateMinutes: Number(x.late_minutes),
        overtimeMinutes: Number(x.overtime_minutes),
        workedMinutes: Number(x.worked_minutes),
      };
    });
  }

  /** Web clock-in for an employee (or the logged-in user's linked employee record). */
  async clockIn(a: HrActor, i: z.infer<typeof clockActionSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const empId = await this.resolveSelfOrTargetEmployee(tx, a.userId, i.employeeId);
      const now = this.clock.now();
      const today = lagosDate(now);
      const shift = await this.shiftForEmployee(tx, a.tenantId, empId);
      const evaluated = evaluateAttendance(shift.rule, now, null);

      const existing = await tx.query(
        `SELECT id, clock_in FROM attendance_records WHERE employee_id=$1 AND work_date=$2 FOR UPDATE`,
        [empId, today],
      );
      if (existing.rows[0]?.clock_in) {
        throw fail('ALREADY_CLOCKED_IN', 409, 'Already clocked in for today');
      }

      const id = (existing.rows[0]?.id as string | undefined) ?? randomUUID();
      await tx.query(
        `INSERT INTO attendance_records
           (id, tenant_id, employee_id, work_date, shift_id, clock_in, status, late_minutes, source, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'web',$9,$10)
         ON CONFLICT (tenant_id, employee_id, work_date) DO UPDATE
            SET clock_in = EXCLUDED.clock_in, status = EXCLUDED.status, late_minutes = EXCLUDED.late_minutes, updated_at = now()`,
        [
          id,
          a.tenantId,
          empId,
          today,
          shift.id,
          now.toISOString(),
          evaluated.status,
          evaluated.lateMinutes,
          i.note || null,
          a.userId,
        ],
      );
      return {
        id,
        employeeId: empId,
        workDate: today,
        clockIn: now.toISOString(),
        status: evaluated.status,
        lateMinutes: evaluated.lateMinutes,
      };
    });
  }

  /** Web clock-out for an employee (or the logged-in user's linked employee record). */
  async clockOut(a: HrActor, i: z.infer<typeof clockActionSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const empId = await this.resolveSelfOrTargetEmployee(tx, a.userId, i.employeeId);
      const now = this.clock.now();
      const today = lagosDate(now);
      const cur = (
        await tx.query(
          `SELECT id, clock_in, clock_out FROM attendance_records WHERE employee_id=$1 AND work_date=$2 FOR UPDATE`,
          [empId, today],
        )
      ).rows[0];
      if (!cur || !cur.clock_in) {
        throw fail('NOT_CLOCKED_IN', 409, 'Clock in first before clocking out');
      }
      if (cur.clock_out) {
        throw fail('ALREADY_CLOCKED_OUT', 409, 'Already clocked out for today');
      }
      const shift = await this.shiftForEmployee(tx, a.tenantId, empId);
      const evaluated = evaluateAttendance(shift.rule, new Date(cur.clock_in as string), now);

      await tx.query(
        `UPDATE attendance_records
            SET clock_out=$2, status=$3, late_minutes=$4, overtime_minutes=$5, worked_minutes=$6, updated_at=now()
          WHERE id=$1`,
        [
          cur.id,
          now.toISOString(),
          evaluated.status,
          evaluated.lateMinutes,
          evaluated.overtimeMinutes,
          evaluated.workedMinutes,
        ],
      );
      return {
        id: cur.id as string,
        employeeId: empId,
        workDate: today,
        clockOut: now.toISOString(),
        status: evaluated.status,
        workedMinutes: evaluated.workedMinutes,
        overtimeMinutes: evaluated.overtimeMinutes,
      };
    });
  }

  async importAttendanceCsv(a: HrActor, i: z.infer<typeof hrImportSchema>) {
    let parsed: ReturnType<typeof readAttendanceCsv>;
    try {
      parsed = readAttendanceCsv(i.csv);
    } catch (e) {
      throw fail('INVALID_CSV', 422, (e as Error).message);
    }

    return this.db.forTenant(a.tenantId, async (tx) => {
      const empRows = await tx.query(`SELECT id, lower(btrim(staff_no)) AS s FROM employees`);
      const staffMap = new Map(empRows.rows.map((r) => [r.s as string, r.id as string]));

      const rows = parsed.rows.map((row) => {
        if (row.status !== 'ok' || !row.data) return row;
        if (!staffMap.has(row.data.staffNo.toLowerCase())) {
          return {
            ...row,
            status: 'invalid' as const,
            reason: `No employee found with staff number "${row.data.staffNo}"`,
          };
        }
        return row;
      });

      const okRows = rows.filter((r) => r.status === 'ok' && r.data);
      const summary = {
        total: rows.length,
        valid: okRows.length,
        invalid: rows.filter((r) => r.status === 'invalid').length,
        ignoredColumns: parsed.ignoredColumns,
      };

      if (!i.commit || okRows.length === 0) {
        return { committed: false, imported: 0, summary, rows };
      }

      for (const row of okRows) {
        const d = row.data!;
        const employeeId = staffMap.get(d.staffNo.toLowerCase())!;
        const shift = await this.shiftForEmployee(tx, a.tenantId, employeeId);
        const clockIn = d.clockIn ? new Date(d.clockIn) : null;
        const clockOut = d.clockOut ? new Date(d.clockOut) : null;
        const evaluated = evaluateAttendance(shift.rule, clockIn, clockOut);
        const status = d.status ?? evaluated.status;

        await tx.query(
          `INSERT INTO attendance_records
             (id, tenant_id, employee_id, work_date, shift_id, clock_in, clock_out, status,
              late_minutes, overtime_minutes, worked_minutes, source, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'csv',$12,$13)
           ON CONFLICT (tenant_id, employee_id, work_date) DO UPDATE
              SET shift_id = EXCLUDED.shift_id,
                  clock_in = EXCLUDED.clock_in,
                  clock_out = EXCLUDED.clock_out,
                  status = EXCLUDED.status,
                  late_minutes = EXCLUDED.late_minutes,
                  overtime_minutes = EXCLUDED.overtime_minutes,
                  worked_minutes = EXCLUDED.worked_minutes,
                  source = 'csv',
                  note = EXCLUDED.note,
                  updated_at = now()`,
          [
            randomUUID(),
            a.tenantId,
            employeeId,
            d.workDate,
            shift.id,
            clockIn ? clockIn.toISOString() : null,
            clockOut ? clockOut.toISOString() : null,
            status,
            evaluated.lateMinutes,
            evaluated.overtimeMinutes,
            evaluated.workedMinutes,
            d.note ?? null,
            a.userId,
          ],
        );
      }

      await this.audit.record(tx, {
        module: 'hr',
        action: 'attendance_imported',
        category: 'data',
        summary: `Imported ${okRows.length} attendance record${okRows.length === 1 ? '' : 's'} from CSV`,
      });

      return { committed: true, imported: okRows.length, summary, rows };
    });
  }

  private async resolveSelfOrTargetEmployee(
    tx: Tx,
    userId: string,
    employeeId?: string,
  ): Promise<string> {
    if (employeeId) {
      const r = await tx.query(`SELECT id FROM employees WHERE id=$1`, [employeeId]);
      if (!r.rowCount) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');
      return employeeId;
    }
    const r = await tx.query(`SELECT id FROM employees WHERE user_id=$1 LIMIT 1`, [userId]);
    if (!r.rows[0]) {
      throw fail(
        'NO_LINKED_EMPLOYEE',
        404,
        'Your login is not linked to an employee record yet. Ask HR to link it or select an employee.',
      );
    }
    return r.rows[0].id as string;
  }

  /** Export employees to CSV (HR-013), respecting branchScope and neutralizing spreadsheet formulas. */
  async exportEmployeesCsv(a: HrActor): Promise<string> {
    const allowedBranches = !a.branchScope || a.branchScope === 'all' ? null : a.branchScope;
    const rows = await this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT e.staff_no, e.full_name, e.email, e.phone, e.gender, e.employment_type, e.status,
                e.hire_date::text AS hire_date, d.name AS department, g.name AS designation,
                b.name AS branch
           FROM employees e
           LEFT JOIN departments d ON d.id = e.department_id
           LEFT JOIN designations g ON g.id = e.designation_id
           LEFT JOIN branches b ON b.id = e.branch_id
          WHERE ($1::uuid[] IS NULL OR e.branch_id IS NULL OR e.branch_id = ANY($1))
          ORDER BY lower(e.full_name)`,
        [allowedBranches],
      );
      await this.audit.record(tx, {
        module: 'hr',
        action: 'employees_exported',
        category: 'data',
        summary: `Exported ${r.rows.length} employee(s) to CSV`,
      });
      return r.rows;
    });
    const cell = (v: unknown): string => {
      const raw = v === null || v === undefined ? '' : String(v);
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const header = [
      'staff_no',
      'full_name',
      'email',
      'phone',
      'gender',
      'employment_type',
      'status',
      'hire_date',
      'department',
      'designation',
      'branch',
    ];
    return [
      header.join(','),
      ...rows.map((x) =>
        [
          x.staff_no,
          x.full_name,
          x.email,
          x.phone,
          x.gender,
          x.employment_type,
          x.status,
          x.hire_date,
          x.department,
          x.designation,
          x.branch,
        ]
          .map(cell)
          .join(','),
      ),
    ].join('\n');
  }

  // ---------------------------------------------------------------- announcements & memos

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private announcementView(x: any) {
    return {
      id: x.id as string,
      title: x.title as string,
      body: x.body as string,
      category: x.category as 'announcement' | 'memo' | 'policy' | 'event',
      audience: x.audience as 'all' | 'department' | 'employee',
      departmentId: (x.department_id as string | null) ?? null,
      departmentName: (x.department_name as string | null) ?? null,
      employeeId: (x.employee_id as string | null) ?? null,
      employeeName: (x.employee_name as string | null) ?? null,
      employeeStaffNo: (x.employee_staff_no as string | null) ?? null,
      pinned: Boolean(x.pinned),
      authorId: x.author_id as string,
      authorName: x.author_name as string,
      createdAt: new Date(x.created_at).toISOString(),
      updatedAt: new Date(x.updated_at).toISOString(),
    };
  }

  async listAnnouncements(
    tenantId: string,
    q: { search?: string; category?: string; audience?: string; limit?: number } = {},
  ) {
    const limit = Math.min(q.limit ?? 50, 100);
    const term = q.search?.trim() ? likePattern(q.search.trim()) : null;
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT a.id, a.title, a.body, a.category, a.audience, a.department_id, a.employee_id,
                a.pinned, a.author_id, u.name AS author_name,
                d.name AS department_name, e.full_name AS employee_name, e.staff_no AS employee_staff_no,
                a.created_at, a.updated_at
           FROM hr_announcements a
           JOIN users u ON u.id = a.author_id
           LEFT JOIN departments d ON d.id = a.department_id
           LEFT JOIN employees e ON e.id = a.employee_id
          WHERE ($1::text IS NULL OR a.category = $1)
            AND ($2::text IS NULL OR a.audience = $2)
            AND ($3::text IS NULL OR a.title ILIKE $3 OR a.body ILIKE $3)
          ORDER BY a.pinned DESC, a.created_at DESC
          LIMIT $4`,
        [q.category ?? null, q.audience ?? null, term, limit],
      );
      return { announcements: r.rows.map((x) => this.announcementView(x)) };
    });
  }

  /** Announcements visible to the signed-in employee under My HR: company-wide, their department, or addressed directly to them. */
  async myAnnouncements(a: HrActor, limit = 20) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const emp = (
        await tx.query(
          `SELECT id, department_id FROM employees WHERE user_id = $1 AND status <> 'exited' LIMIT 1`,
          [a.userId],
        )
      ).rows[0];
      const empId = (emp?.id as string | undefined) ?? null;
      const deptId = (emp?.department_id as string | undefined) ?? null;
      const r = await tx.query(
        `SELECT a.id, a.title, a.body, a.category, a.audience, a.department_id, a.employee_id,
                a.pinned, a.author_id, u.name AS author_name,
                d.name AS department_name, e.full_name AS employee_name, e.staff_no AS employee_staff_no,
                a.created_at, a.updated_at
           FROM hr_announcements a
           JOIN users u ON u.id = a.author_id
           LEFT JOIN departments d ON d.id = a.department_id
           LEFT JOIN employees e ON e.id = a.employee_id
          WHERE a.audience = 'all'
             OR (a.audience = 'department' AND $1::uuid IS NOT NULL AND a.department_id = $1)
             OR (a.audience = 'employee' AND $2::uuid IS NOT NULL AND a.employee_id = $2)
          ORDER BY a.pinned DESC, a.created_at DESC
          LIMIT $3`,
        [deptId, empId, Math.min(limit, 50)],
      );
      return { announcements: r.rows.map((x) => this.announcementView(x)) };
    });
  }

  async createAnnouncement(
    a: HrActor,
    i: {
      title: string;
      body: string;
      category?: 'announcement' | 'memo' | 'policy' | 'event';
      audience?: 'all' | 'department' | 'employee';
      departmentId?: string | null;
      employeeId?: string | null;
      pinned?: boolean;
    },
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const id = randomUUID();
      const title = i.title.trim();
      const body = i.body.trim();
      const category = i.category ?? 'announcement';
      const audience = i.audience ?? 'all';
      const departmentId = audience === 'department' ? (i.departmentId ?? null) : null;
      const employeeId = audience === 'employee' ? (i.employeeId ?? null) : null;
      const pinned = Boolean(i.pinned);

      if (audience === 'department') {
        if (!departmentId) throw fail('DEPARTMENT_REQUIRED', 422, 'Choose a department');
        const exists = await tx.query(`SELECT 1 FROM departments WHERE id=$1`, [departmentId]);
        if (!exists.rowCount) throw fail('DEPARTMENT_NOT_FOUND', 404, 'Department not found');
      }
      if (audience === 'employee') {
        if (!employeeId) throw fail('EMPLOYEE_REQUIRED', 422, 'Choose an employee');
        const exists = await tx.query(`SELECT 1 FROM employees WHERE id=$1`, [employeeId]);
        if (!exists.rowCount) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');
      }

      await tx.query(
        `INSERT INTO hr_announcements
           (id, tenant_id, title, body, category, audience, department_id, employee_id, pinned, author_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          a.tenantId,
          title,
          body,
          category,
          audience,
          departmentId,
          employeeId,
          pinned,
          a.userId,
        ],
      );

      // Notify all targeted staff (in-app notification + queued e-mail per their notification preferences)
      let recipients: Array<{ userId: string; email: string }> = [];
      if (audience === 'all') {
        const res = await tx.query(
          `SELECT DISTINCT u.id AS user_id, u.email
             FROM tenant_memberships tm
             JOIN users u ON u.id = tm.user_id
            WHERE tm.tenant_id = $1 AND tm.status = 'active' AND u.id <> $2`,
          [a.tenantId, a.userId],
        );
        recipients = res.rows.map((x) => ({
          userId: x.user_id as string,
          email: x.email as string,
        }));
      } else if (audience === 'department' && departmentId) {
        const res = await tx.query(
          `SELECT DISTINCT u.id AS user_id, u.email
             FROM employees e
             JOIN users u ON u.id = e.user_id
            WHERE e.department_id = $1 AND e.status <> 'exited' AND u.id <> $2`,
          [departmentId, a.userId],
        );
        recipients = res.rows.map((x) => ({
          userId: x.user_id as string,
          email: x.email as string,
        }));
      } else if (audience === 'employee' && employeeId) {
        const res = await tx.query(
          `SELECT u.id AS user_id, u.email
             FROM employees e
             JOIN users u ON u.id = e.user_id
            WHERE e.id = $1`,
          [employeeId],
        );
        recipients = res.rows.map((x) => ({
          userId: x.user_id as string,
          email: x.email as string,
        }));
      }

      const label =
        category === 'memo'
          ? 'New memo'
          : category === 'policy'
            ? 'Policy update'
            : category === 'event'
              ? 'New event'
              : 'New announcement';
      const snippet = body.length > 180 ? `${body.slice(0, 180)}…` : body;
      for (const r of recipients) {
        await this.notify.create(tx, a.tenantId, {
          userId: r.userId,
          email: r.email,
          category: 'system',
          title: `${label}: ${title}`,
          body: snippet,
          link: '/hr/me',
        });
      }

      await this.audit.record(tx, {
        module: 'hr',
        action: 'announcement_posted',
        entityType: 'hr_announcement',
        entityId: id,
        summary: `Posted ${category} (${audience}): ${title}`,
      });
      return { id, title, category, audience, pinned, notifiedCount: recipients.length };
    });
  }

  async updateAnnouncement(
    a: HrActor,
    id: string,
    i: {
      title?: string;
      body?: string;
      category?: 'announcement' | 'memo' | 'policy' | 'event';
      pinned?: boolean;
    },
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE hr_announcements
            SET title = COALESCE($2, title),
                body = COALESCE($3, body),
                category = COALESCE($4, category),
                pinned = COALESCE($5, pinned),
                updated_at = now()
          WHERE id = $1
          RETURNING id, title, category, pinned`,
        [
          id,
          i.title !== undefined ? i.title.trim() : null,
          i.body !== undefined ? i.body.trim() : null,
          i.category ?? null,
          i.pinned === undefined ? null : i.pinned,
        ],
      );
      if (!r.rowCount) throw fail('ANNOUNCEMENT_NOT_FOUND', 404, 'Announcement not found');
      const x = r.rows[0]!;
      return {
        id: x.id as string,
        title: x.title as string,
        category: x.category as string,
        pinned: Boolean(x.pinned),
      };
    });
  }

  async deleteAnnouncement(a: HrActor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(`DELETE FROM hr_announcements WHERE id=$1 RETURNING title`, [id]);
      if (!r.rowCount) throw fail('ANNOUNCEMENT_NOT_FOUND', 404, 'Announcement not found');
      await this.audit.record(tx, {
        module: 'hr',
        action: 'announcement_deleted',
        entityType: 'hr_announcement',
        entityId: id,
        summary: `Deleted announcement: ${r.rows[0]!.title}`,
      });
      return { deleted: true };
    });
  }
}
