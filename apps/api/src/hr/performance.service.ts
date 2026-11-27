import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type {
  appraisalActionSchema,
  appraisalCycleSchema,
  appraisalTemplateSchema,
  improvementPlanSchema,
  kpiProgressSchema,
  kpiSchema,
  managerAppraisalSchema,
  ratingBandsSchema,
  recommendationDecisionSchema,
  recommendationSchema,
  selfAppraisalSchema,
  updateCycleSchema,
  updateKpiSchema,
  updatePlanSchema,
} from '@barakah/contracts';
import { fail, lagosDate } from '../accounting/shared.js';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { DbService, type Tx } from '../db/db.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { membersWithPermission, userById } from '../notifications/recipients.js';
import { ExportService } from '../reports/export.service.js';
import type { TableDoc } from '../reports/table-doc.js';
import {
  type Band,
  criteriaScore,
  DEFAULT_BANDS,
  type Flow,
  kpiAchievement,
  kpiScore,
  nextStage,
  overallScore,
  previousStage,
  ratingFor,
  type Stage,
} from './performance.logic.js';
import type { TalentActor } from './recruitment.service.js';

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const STAGE_LABEL: Record<Stage, string> = {
  self_review: 'Self-appraisal',
  manager_review: 'Line manager review',
  hr_review: 'HR review',
  final_approval: 'Final approval',
  acknowledgement: 'Employee acknowledgement',
  completed: 'Completed',
};

/** Who is looking at an appraisal, and in what capacity. Decides what they see and what they may do. */
export interface Seat {
  hr: boolean;
  approver: boolean;
  self: boolean;
  reviewer: boolean;
}

/**
 * Performance and appraisals (HR): templates and cycles, KPIs, the appraisal itself as it moves from the employee to the line
 * manager, HR, the final approver and back to the employee, the score and rating, improvement and development plans, and
 * recommendations. Employees see their own; line managers see the people assigned to them; HR sees everyone.
 */
@Injectable()
export class PerformanceService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(NotificationsService) private readonly notify: NotificationsService,
    @Inject(ExportService) private readonly exporter: ExportService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  private today = () => lagosDate(this.clock.now());

  private async tell(
    tx: Tx,
    tenantId: string,
    userId: string | null,
    title: string,
    body: string,
    link: string,
  ) {
    if (!userId) return;
    const m = await userById(tx, userId);
    if (m)
      await this.notify.create(tx, tenantId, {
        userId: m.userId,
        email: m.email,
        category: 'reminders',
        title,
        body,
        link,
      });
  }
  private async tellHr(tx: Tx, tenantId: string, title: string, body: string, link: string) {
    for (const m of await membersWithPermission(tx, 'hr:appraisal:approve'))
      await this.notify.create(tx, tenantId, {
        userId: m.userId,
        email: m.email,
        category: 'approvals',
        title,
        body,
        link,
      });
  }

  // ------------------------------------------------------------------------------------------------ rating bands

  private async bandsIn(tx: Tx): Promise<Band[]> {
    const b = (await tx.query(`SELECT appraisal_bands FROM tenant_settings`)).rows[0]
      ?.appraisal_bands;
    return Array.isArray(b) && b.length >= 2 ? (b as Band[]) : DEFAULT_BANDS;
  }
  async bands(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => ({ bands: await this.bandsIn(tx) }));
  }
  async setBands(a: TalentActor, i: z.infer<typeof ratingBandsSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const bands = [...i.bands]
        .map((b) => ({ min: b.min, label: b.label.trim() }))
        .sort((x, y) => y.min - x.min);
      await tx.query(`UPDATE tenant_settings SET appraisal_bands=$1::jsonb, updated_at=now()`, [
        JSON.stringify(bands),
      ]);
      await this.audit.record(tx, {
        module: 'hr',
        action: 'appraisal_bands_changed',
        entityType: 'tenant_settings',
        summary: `Rating ranges set: ${bands.map((b) => `${b.label} from ${b.min}%`).join(', ')}`,
      });
      return { bands };
    });
  }

  // -------------------------------------------------------------------------------------------------- templates

  private templateView(x: Record<string, any>) {
    return {
      id: x.id as string,
      name: x.name as string,
      description: (x.description as string | null) ?? null,
      departmentId: (x.department_id as string | null) ?? null,
      departmentName: (x.department_name as string | null) ?? null,
      designationId: (x.designation_id as string | null) ?? null,
      designationName: (x.designation_name as string | null) ?? null,
      kpiWeight: Number(x.kpi_weight),
      criteria:
        (x.criteria as Array<{
          key: string;
          name: string;
          description: string | null;
          weight: number;
        }>) ?? [],
      isActive: Boolean(x.is_active),
      cycles: Number(x.cycles ?? 0),
    };
  }
  async listTemplates(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => ({
      templates: (
        await tx.query(
          `SELECT t.*, d.name AS department_name, g.name AS designation_name,
                  (SELECT count(*) FROM appraisal_cycles c WHERE c.template_id = t.id) AS cycles
             FROM appraisal_templates t
             LEFT JOIN departments d ON d.id = t.department_id
             LEFT JOIN designations g ON g.id = t.designation_id
            ORDER BY t.is_active DESC, lower(t.name)`,
        )
      ).rows.map((x) => this.templateView(x)),
    }));
  }
  async saveTemplate(
    a: TalentActor,
    id: string | null,
    i: z.infer<typeof appraisalTemplateSchema>,
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const tid = id ?? randomUUID();
      const args = [
        tid,
        a.tenantId,
        i.name.trim(),
        i.description?.trim() || null,
        i.departmentId ?? null,
        i.designationId ?? null,
        i.kpiWeight,
        JSON.stringify(i.criteria.map((c) => ({ ...c, name: c.name.trim() }))),
        i.isActive ?? true,
        a.userId,
      ];
      if (id) {
        const r = await tx.query(
          `UPDATE appraisal_templates SET name=$3, description=$4, department_id=$5, designation_id=$6, kpi_weight=$7,
                  criteria=$8, is_active=$9, updated_at=now() WHERE id=$1 AND tenant_id=$2 AND $10::uuid IS NOT NULL`,
          args,
        );
        if (!r.rowCount) throw fail('TEMPLATE_NOT_FOUND', 404, 'Template not found');
      } else {
        await tx.query(
          `INSERT INTO appraisal_templates (id, tenant_id, name, description, department_id, designation_id, kpi_weight,
                                            criteria, is_active, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          args,
        );
      }
      await this.audit.record(tx, {
        module: 'hr',
        action: id ? 'appraisal_template_updated' : 'appraisal_template_created',
        entityType: 'appraisal_template',
        entityId: tid,
        summary: `Appraisal template ${i.name.trim()} ${id ? 'changed' : 'created'}`,
      });
      return this.templateView(
        (await tx.query(`SELECT t.* FROM appraisal_templates t WHERE t.id=$1`, [tid])).rows[0],
      );
    });
  }

  // ----------------------------------------------------------------------------------------------------- cycles

  private cycleView(x: Record<string, any>) {
    return {
      id: x.id as string,
      name: x.name as string,
      frequency: x.frequency as string,
      startDate: x.start_d as string,
      endDate: x.end_d as string,
      submissionDeadline: x.deadline_d as string,
      templateId: x.template_id as string,
      templateName: (x.template_name as string | null) ?? null,
      departmentIds: (x.department_ids as string[] | null) ?? null,
      employeeIds: (x.employee_ids as string[] | null) ?? null,
      hrReview: Boolean(x.hr_review),
      finalApproverId: (x.final_approver_id as string | null) ?? null,
      finalApproverName: (x.final_approver_name as string | null) ?? null,
      requireAcknowledgement: Boolean(x.require_acknowledgement),
      status: x.status as 'draft' | 'active' | 'closed',
      appraisals: Number(x.appraisals ?? 0),
      completed: Number(x.completed ?? 0),
    };
  }
  private readonly CYCLE_SELECT = `SELECT c.*, c.start_date::text AS start_d, c.end_date::text AS end_d,
        c.submission_deadline::text AS deadline_d, t.name AS template_name, u.name AS final_approver_name,
        (SELECT count(*) FROM appraisals a WHERE a.cycle_id = c.id) AS appraisals,
        (SELECT count(*) FROM appraisals a WHERE a.cycle_id = c.id AND a.stage = 'completed') AS completed
       FROM appraisal_cycles c JOIN appraisal_templates t ON t.id = c.template_id
       LEFT JOIN users u ON u.id = c.final_approver_id`;

  async listCycles(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => ({
      cycles: (
        await tx.query(
          `${this.CYCLE_SELECT} ORDER BY CASE c.status WHEN 'active' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, c.start_date DESC`,
        )
      ).rows.map((x) => this.cycleView(x)),
    }));
  }
  private async cycleIn(tx: Tx, id: string) {
    const x = (await tx.query(`${this.CYCLE_SELECT} WHERE c.id=$1`, [id])).rows[0];
    if (!x) throw fail('CYCLE_NOT_FOUND', 404, 'Appraisal cycle not found');
    return this.cycleView(x);
  }

  async createCycle(a: TalentActor, i: z.infer<typeof appraisalCycleSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const t = await tx.query(`SELECT 1 FROM appraisal_templates WHERE id=$1 AND is_active`, [
        i.templateId,
      ]);
      if (!t.rowCount) throw fail('TEMPLATE_NOT_FOUND', 422, 'Choose an active template');
      if (i.finalApproverId) await this.checkMember(tx, i.finalApproverId);
      const id = randomUUID();
      await tx.query(
        `INSERT INTO appraisal_cycles (id, tenant_id, name, frequency, start_date, end_date, submission_deadline, template_id,
                                       department_ids, employee_ids, hr_review, final_approver_id, require_acknowledgement, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          id,
          a.tenantId,
          i.name.trim(),
          i.frequency,
          i.startDate,
          i.endDate,
          i.submissionDeadline,
          i.templateId,
          i.departmentIds?.length ? i.departmentIds : null,
          i.employeeIds?.length ? i.employeeIds : null,
          i.hrReview,
          i.finalApproverId ?? null,
          i.requireAcknowledgement,
          a.userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'hr',
        action: 'appraisal_cycle_created',
        entityType: 'appraisal_cycle',
        entityId: id,
        summary: `Appraisal cycle ${i.name.trim()} created`,
      });
      return this.cycleIn(tx, id);
    });
  }

  private async checkMember(tx: Tx, userId: string) {
    const ok = await tx.query(`SELECT 1 FROM tenant_users WHERE user_id=$1 AND status='active'`, [
      userId,
    ]);
    if (!ok.rowCount)
      throw fail('USER_NOT_FOUND', 422, 'That person is not an active member of the team');
  }

  /**
   * Changes a cycle. Starting it ("active") makes an appraisal for each employee it covers, with their line manager as the
   * reviewer and the template's criteria fixed as they stand, and tells each employee.
   */
  async updateCycle(a: TalentActor, id: string, i: z.infer<typeof updateCycleSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const c = (await tx.query(`SELECT * FROM appraisal_cycles WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!c) throw fail('CYCLE_NOT_FOUND', 404, 'Appraisal cycle not found');
      if (i.finalApproverId) await this.checkMember(tx, i.finalApproverId);
      const status = i.status ?? c.status;
      if (c.status === 'closed' && status !== 'closed')
        throw fail('CYCLE_CLOSED', 409, 'A closed cycle cannot be reopened');
      if (c.status === 'active' && status === 'draft')
        throw fail('CYCLE_STARTED', 409, 'A cycle that has started cannot go back to draft');
      await tx.query(
        `UPDATE appraisal_cycles SET name=$2, start_date=$3, end_date=$4, submission_deadline=$5, hr_review=$6,
                final_approver_id=$7, require_acknowledgement=$8, status=$9,
                activated_at = CASE WHEN $9 = 'active' THEN COALESCE(activated_at, now()) ELSE activated_at END,
                updated_at=now() WHERE id=$1`,
        [
          id,
          i.name?.trim() ?? c.name,
          i.startDate ?? c.start_date,
          i.endDate ?? c.end_date,
          i.submissionDeadline ?? c.submission_deadline,
          i.hrReview ?? c.hr_review,
          i.finalApproverId !== undefined ? i.finalApproverId : c.final_approver_id,
          i.requireAcknowledgement ?? c.require_acknowledgement,
          status,
        ],
      );
      let started = 0;
      if (status === 'active' && c.status === 'draft') started = await this.start(tx, a, id);
      if (status !== c.status)
        await this.audit.record(tx, {
          module: 'hr',
          action: `appraisal_cycle_${status}`,
          entityType: 'appraisal_cycle',
          entityId: id,
          summary: `Appraisal cycle ${c.name}: ${c.status} to ${status}${started ? ` (${started} appraisals)` : ''}`,
        });
      return this.cycleIn(tx, id);
    });
  }

  private async start(tx: Tx, a: TalentActor, cycleId: string): Promise<number> {
    const c = (
      await tx.query(
        `SELECT c.*, c.submission_deadline::text AS deadline_d, t.criteria, t.kpi_weight
           FROM appraisal_cycles c JOIN appraisal_templates t ON t.id = c.template_id WHERE c.id=$1`,
        [cycleId],
      )
    ).rows[0];
    const emps = await tx.query(
      `SELECT e.id, e.user_id, m.user_id AS manager_user_id
         FROM employees e LEFT JOIN employees m ON m.id = e.manager_id
        WHERE e.status IN ('active','on_leave')
          AND ($1::uuid[] IS NULL OR e.id = ANY($1))
          AND ($2::uuid[] IS NULL OR e.department_id = ANY($2))`,
      [c.employee_ids, c.employee_ids ? null : c.department_ids],
    );
    if (!emps.rowCount)
      throw fail(
        'NO_EMPLOYEES',
        422,
        'Nobody is covered by this cycle. Check its departments and employees',
      );
    let n = 0;
    for (const e of emps.rows) {
      const id = randomUUID();
      const r = await tx.query(
        `INSERT INTO appraisals (id, tenant_id, cycle_id, employee_id, reviewer_user_id, criteria, kpi_weight)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tenant_id, cycle_id, employee_id) DO NOTHING`,
        [
          id,
          a.tenantId,
          cycleId,
          e.id,
          e.manager_user_id ?? null,
          JSON.stringify(c.criteria),
          c.kpi_weight,
        ],
      );
      if (!r.rowCount) continue;
      n++;
      await this.event(tx, a.tenantId, id, 'started', null, 'self_review', null, a.userId);
      await this.tell(
        tx,
        a.tenantId,
        e.user_id,
        `Appraisal started: ${c.name}`,
        `Complete your self-appraisal by ${c.deadline_d}.`,
        `/hr/me/appraisals/${id}`,
      );
    }
    return n;
  }

  // -------------------------------------------------------------------------------------------------------- KPIs

  private kpiView(x: Record<string, any>) {
    const target = Number(x.target);
    const recorded = num(x.verified_actual) ?? num(x.actual);
    const achievement = kpiAchievement({
      kind: x.kind,
      target,
      actual: recorded,
      higherIsBetter: Boolean(x.higher_is_better),
    });
    return {
      id: x.id as string,
      employeeId: x.employee_id as string,
      employeeName: (x.employee_name as string | null) ?? null,
      cycleId: (x.cycle_id as string | null) ?? null,
      cycleName: (x.cycle_name as string | null) ?? null,
      departmentId: (x.department_id as string | null) ?? null,
      name: x.name as string,
      description: (x.description as string | null) ?? null,
      kind: x.kind as 'numeric' | 'milestone' | 'rating',
      target,
      actual: num(x.actual),
      verifiedActual: num(x.verified_actual),
      unit: (x.unit as string | null) ?? null,
      higherIsBetter: Boolean(x.higher_is_better),
      weight: Number(x.weight),
      achievement,
      startDate: x.start_date ? String(x.start_date).slice(0, 10) : null,
      deadline: x.deadline ? String(x.deadline).slice(0, 10) : null,
      employeeComment: (x.employee_comment as string | null) ?? null,
      supervisorComment: (x.supervisor_comment as string | null) ?? null,
    };
  }
  private readonly KPI_SELECT = `SELECT k.*, k.start_date::text AS start_date, k.deadline::text AS deadline,
        e.full_name AS employee_name, c.name AS cycle_name
       FROM appraisal_kpis k JOIN employees e ON e.id = k.employee_id
       LEFT JOIN appraisal_cycles c ON c.id = k.cycle_id`;

  async listKpis(
    tenantId: string,
    q: { employeeId?: string; cycleId?: string; departmentId?: string },
  ) {
    return this.db.forTenant(tenantId, async (tx) => ({
      kpis: (
        await tx.query(
          `${this.KPI_SELECT}
            WHERE ($1::uuid IS NULL OR k.employee_id = $1) AND ($2::uuid IS NULL OR k.cycle_id = $2)
              AND ($3::uuid IS NULL OR e.department_id = $3)
            ORDER BY lower(e.full_name), k.created_at LIMIT 1000`,
          [q.employeeId ?? null, q.cycleId ?? null, q.departmentId ?? null],
        )
      ).rows.map((x) => this.kpiView(x)),
    }));
  }

  /** HR (or the line manager, for their own people) sets targets: for one employee, or a copy for each in a department. */
  async createKpi(a: TalentActor, i: z.infer<typeof kpiSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const hr = a.permissions.has('hr:appraisal:create');
      const emps = i.employeeId
        ? (await tx.query(`SELECT id, user_id FROM employees WHERE id=$1`, [i.employeeId])).rows
        : (
            await tx.query(
              `SELECT id, user_id FROM employees WHERE department_id=$1 AND status IN ('active','on_leave')`,
              [i.departmentId],
            )
          ).rows;
      if (!emps.length) throw fail('EMPLOYEE_NOT_FOUND', 404, 'No employee to set this KPI for');
      if (!hr) {
        if (!i.employeeId)
          throw fail('FORBIDDEN', 403, 'Only HR can set KPIs for a whole department');
        await this.assertManages(tx, a.userId, i.employeeId);
      }
      if (i.cycleId) {
        const c = await tx.query(`SELECT status FROM appraisal_cycles WHERE id=$1`, [i.cycleId]);
        if (!c.rowCount) throw fail('CYCLE_NOT_FOUND', 404, 'Appraisal cycle not found');
        if (c.rows[0].status === 'closed') throw fail('CYCLE_CLOSED', 409, 'That cycle is closed');
      }
      const target = i.kind === 'milestone' ? 1 : i.target;
      const ids: string[] = [];
      for (const e of emps) {
        const id = randomUUID();
        ids.push(id);
        await tx.query(
          `INSERT INTO appraisal_kpis (id, tenant_id, employee_id, cycle_id, department_id, name, description, kind, target,
                                       unit, higher_is_better, weight, start_date, deadline, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            id,
            a.tenantId,
            e.id,
            i.cycleId ?? null,
            i.departmentId ?? null,
            i.name.trim(),
            i.description?.trim() || null,
            i.kind,
            target,
            i.unit?.trim() || null,
            i.higherIsBetter ?? true,
            i.weight,
            i.startDate ?? null,
            i.deadline ?? null,
            a.userId,
          ],
        );
        await this.tell(
          tx,
          a.tenantId,
          e.user_id,
          `New KPI: ${i.name.trim()}`,
          `Target ${target}${i.unit ? ` ${i.unit}` : ''}${i.deadline ? ` by ${i.deadline}` : ''}.`,
          '/hr/me',
        );
      }
      await this.audit.record(tx, {
        module: 'hr',
        action: 'kpi_assigned',
        entityType: 'appraisal_kpi',
        entityId: ids[0],
        summary: `KPI ${i.name.trim()} set for ${emps.length} employee${emps.length === 1 ? '' : 's'}`,
      });
      return { created: ids.length, kpis: ids };
    });
  }

  private async assertManages(tx: Tx, userId: string, employeeId: string) {
    const r = await tx.query(
      `SELECT 1 FROM employees e JOIN employees m ON m.id = e.manager_id WHERE e.id=$1 AND m.user_id=$2`,
      [employeeId, userId],
    );
    if (!r.rowCount)
      throw fail('FORBIDDEN', 403, 'You can only do this for people who report to you');
  }

  private async kpiFor(tx: Tx, id: string) {
    const k = (await tx.query(`${this.KPI_SELECT} WHERE k.id=$1`, [id])).rows[0];
    if (!k) throw fail('KPI_NOT_FOUND', 404, 'KPI not found');
    const locked = k.cycle_id
      ? (
          await tx.query(
            `SELECT 1 FROM appraisals WHERE cycle_id=$1 AND employee_id=$2 AND stage IN ('acknowledgement','completed')`,
            [k.cycle_id, k.employee_id],
          )
        ).rowCount
      : 0;
    return { k, locked: Boolean(locked) };
  }

  async updateKpi(a: TalentActor, id: string, i: z.infer<typeof updateKpiSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const { k, locked } = await this.kpiFor(tx, id);
      if (locked)
        throw fail('APPRAISAL_LOCKED', 409, 'The appraisal this KPI belongs to is finished');
      if (!a.permissions.has('hr:appraisal:edit'))
        await this.assertManages(tx, a.userId, k.employee_id);
      await tx.query(
        `UPDATE appraisal_kpis SET name=$2, description=$3, target=$4, unit=$5, higher_is_better=$6, weight=$7,
                start_date=$8, deadline=$9, supervisor_comment=$10, verified_actual=$11, updated_at=now() WHERE id=$1`,
        [
          id,
          i.name?.trim() ?? k.name,
          i.description !== undefined ? i.description?.trim() || null : k.description,
          k.kind === 'milestone' ? 1 : (i.target ?? k.target),
          i.unit !== undefined ? i.unit?.trim() || null : k.unit,
          i.higherIsBetter ?? k.higher_is_better,
          i.weight ?? k.weight,
          i.startDate !== undefined ? i.startDate : k.start_date,
          i.deadline !== undefined ? i.deadline : k.deadline,
          i.supervisorComment !== undefined
            ? i.supervisorComment?.trim() || null
            : k.supervisor_comment,
          i.verifiedActual !== undefined ? i.verifiedActual : k.verified_actual,
        ],
      );
      return this.kpiView((await tx.query(`${this.KPI_SELECT} WHERE k.id=$1`, [id])).rows[0]);
    });
  }

  /** The employee records what they achieved on their own KPI. */
  async recordProgress(a: TalentActor, id: string, i: z.infer<typeof kpiProgressSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const { k, locked } = await this.kpiFor(tx, id);
      const own = await tx.query(`SELECT 1 FROM employees WHERE id=$1 AND user_id=$2`, [
        k.employee_id,
        a.userId,
      ]);
      if (!own.rowCount) throw fail('KPI_NOT_FOUND', 404, 'KPI not found');
      if (locked)
        throw fail('APPRAISAL_LOCKED', 409, 'The appraisal this KPI belongs to is finished');
      if (k.cycle_id) {
        const st = (
          await tx.query(`SELECT stage FROM appraisals WHERE cycle_id=$1 AND employee_id=$2`, [
            k.cycle_id,
            k.employee_id,
          ])
        ).rows[0]?.stage;
        if (st && st !== 'self_review')
          throw fail(
            'ALREADY_SUBMITTED',
            409,
            'Your appraisal has been submitted. Ask your manager to return it to change this',
          );
      }
      await tx.query(
        `UPDATE appraisal_kpis SET actual=$2, employee_comment=$3, updated_at=now() WHERE id=$1`,
        [
          id,
          k.kind === 'milestone' ? (i.actual >= 1 ? 1 : 0) : i.actual,
          i.employeeComment?.trim() || null,
        ],
      );
      return this.kpiView((await tx.query(`${this.KPI_SELECT} WHERE k.id=$1`, [id])).rows[0]);
    });
  }

  async deleteKpi(a: TalentActor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const { k, locked } = await this.kpiFor(tx, id);
      if (locked)
        throw fail('APPRAISAL_LOCKED', 409, 'The appraisal this KPI belongs to is finished');
      await tx.query(`DELETE FROM appraisal_kpis WHERE id=$1`, [id]);
      await this.audit.record(tx, {
        module: 'hr',
        action: 'kpi_removed',
        entityType: 'appraisal_kpi',
        entityId: id,
        summary: `KPI ${k.name} removed from ${k.employee_name}`,
      });
    });
  }

  // -------------------------------------------------------------------------------------------------- appraisals

  private async seat(tx: Tx, a: TalentActor, x: Record<string, any>): Promise<Seat> {
    return {
      hr: a.permissions.has('hr:appraisal:read'),
      approver: x.final_approver_id === a.userId,
      self: x.employee_user_id === a.userId,
      reviewer: x.reviewer_user_id === a.userId,
    };
  }

  private async rowIn(tx: Tx, id: string, lock = false) {
    const x = (
      await tx.query(
        `SELECT a.*, e.full_name AS employee_name, e.staff_no, e.user_id AS employee_user_id, e.department_id,
                d.name AS department_name, g.name AS designation_name, e.branch_id, ru.name AS reviewer_name,
                c.name AS cycle_name, c.status AS cycle_status, c.submission_deadline::text AS deadline,
                c.start_date::text AS start_d, c.end_date::text AS end_d,
                c.hr_review, c.final_approver_id, c.require_acknowledgement, fu.name AS final_approver_name
           FROM appraisals a
           JOIN employees e ON e.id = a.employee_id
           LEFT JOIN departments d ON d.id = e.department_id
           LEFT JOIN designations g ON g.id = e.designation_id
           LEFT JOIN users ru ON ru.id = a.reviewer_user_id
           JOIN appraisal_cycles c ON c.id = a.cycle_id
           LEFT JOIN users fu ON fu.id = c.final_approver_id
          WHERE a.id=$1 ${lock ? 'FOR UPDATE OF a' : ''}`,
        [id],
      )
    ).rows[0];
    if (!x) throw fail('APPRAISAL_NOT_FOUND', 404, 'Appraisal not found');
    return x;
  }

  private flow(x: Record<string, any>): Flow {
    return {
      hrReview: Boolean(x.hr_review),
      finalApprover: Boolean(x.final_approver_id),
      acknowledgement: Boolean(x.require_acknowledgement),
    };
  }

  /** The score as things stand: KPIs (as verified by the manager where they did) and the manager's ratings. */
  private async computeScore(tx: Tx, x: Record<string, any>) {
    const kpis = (
      await tx.query(`SELECT * FROM appraisal_kpis WHERE employee_id=$1 AND cycle_id=$2`, [
        x.employee_id,
        x.cycle_id,
      ])
    ).rows.map((k) => ({
      weight: Number(k.weight),
      achievement: kpiAchievement({
        kind: k.kind,
        target: Number(k.target),
        actual: num(k.verified_actual) ?? num(k.actual),
        higherIsBetter: Boolean(k.higher_is_better),
      }),
    }));
    const k = kpiScore(kpis);
    const c = criteriaScore(x.criteria ?? [], x.manager_ratings ?? {});
    const score = overallScore(Number(x.kpi_weight), k, c);
    return { kpi: k, criteria: c, score, rating: ratingFor(score, await this.bandsIn(tx)) };
  }

  private async event(
    tx: Tx,
    tenantId: string,
    appraisalId: string,
    action: string,
    from: string | null,
    to: string | null,
    comment: string | null,
    actorId: string | null,
  ) {
    await tx.query(
      `INSERT INTO appraisal_events (id, tenant_id, appraisal_id, action, from_stage, to_stage, comment, actor_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [randomUUID(), tenantId, appraisalId, action, from, to, comment, actorId],
    );
  }

  /**
   * One appraisal, shown to the person asking as their seat allows: the employee sees their manager's assessment only once
   * the result is out; the manager sees the self-appraisal once it is submitted; HR and the final approver see it all.
   */
  async getAppraisal(a: TalentActor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const x = await this.rowIn(tx, id);
      const s = await this.seat(tx, a, x);
      if (!s.hr && !s.approver && !s.self && !s.reviewer)
        throw fail('APPRAISAL_NOT_FOUND', 404, 'Appraisal not found');
      const stage = x.stage as Stage;
      const resultOut = stage === 'acknowledgement' || stage === 'completed';
      const showManager = s.hr || s.approver || s.reviewer || resultOut;
      const showSelf = s.self || s.hr || s.approver || (s.reviewer && Boolean(x.self_submitted_at));
      const [kpis, events, plans, recs] = await Promise.all([
        tx.query(
          `${this.KPI_SELECT} WHERE k.employee_id=$1 AND k.cycle_id=$2 ORDER BY k.created_at`,
          [x.employee_id, x.cycle_id],
        ),
        tx.query(
          `SELECT ev.action, ev.from_stage, ev.to_stage, ev.comment, ev.created_at, u.name AS actor
             FROM appraisal_events ev LEFT JOIN users u ON u.id = ev.actor_id
            WHERE ev.appraisal_id=$1 ORDER BY ev.created_at`,
          [id],
        ),
        tx.query(
          `SELECT p.*, p.deadline::text AS deadline_d, p.review_dates::text[] AS review_dates_t, u.name AS supervisor_name FROM improvement_plans p
             LEFT JOIN users u ON u.id = p.supervisor_user_id WHERE p.appraisal_id=$1 ORDER BY p.created_at`,
          [id],
        ),
        tx.query(
          `SELECT r.*, pu.name AS proposed_by_name, du.name AS decided_by_name FROM appraisal_recommendations r
             LEFT JOIN users pu ON pu.id = r.proposed_by LEFT JOIN users du ON du.id = r.decided_by
            WHERE r.appraisal_id=$1 ORDER BY r.created_at`,
          [id],
        ),
      ]);
      const preview = await this.computeScore(tx, x);
      const flow = this.flow(x);
      const canManage = s.reviewer || (s.hr && a.permissions.has('hr:appraisal:edit'));
      const actions: string[] = [];
      if (stage === 'self_review' && s.self) actions.push('submit');
      if (stage === 'manager_review' && canManage) actions.push('submit', 'return');
      if (stage === 'hr_review' && s.hr && a.permissions.has('hr:appraisal:approve'))
        actions.push('approve', 'return');
      if (stage === 'final_approval' && s.approver) actions.push('approve', 'return');
      if (stage === 'acknowledgement' && s.self) actions.push('acknowledge');
      return {
        id: x.id as string,
        cycle: {
          id: x.cycle_id as string,
          name: x.cycle_name as string,
          status: x.cycle_status as string,
          startDate: x.start_d as string,
          endDate: x.end_d as string,
          deadline: x.deadline as string,
          flow,
          finalApproverName: (x.final_approver_name as string | null) ?? null,
        },
        employee: {
          id: x.employee_id as string,
          name: x.employee_name as string,
          staffNo: x.staff_no as string,
          department: (x.department_name as string | null) ?? null,
          designation: (x.designation_name as string | null) ?? null,
        },
        reviewer: x.reviewer_user_id
          ? { id: x.reviewer_user_id as string, name: x.reviewer_name as string }
          : null,
        stage,
        stageLabel: STAGE_LABEL[stage],
        nextStageLabel: stage === 'completed' ? null : STAGE_LABEL[nextStage(stage, flow)],
        returned: Boolean(x.returned),
        overdue: stage !== 'completed' && (x.deadline as string) < this.today(),
        criteria: x.criteria as Array<{
          key: string;
          name: string;
          description: string | null;
          weight: number;
        }>,
        kpiWeight: Number(x.kpi_weight),
        self: showSelf
          ? {
              ratings: x.self_ratings ?? {},
              summary: x.self_summary ?? {},
              submittedAt: x.self_submitted_at ?? null,
            }
          : null,
        manager: showManager
          ? {
              ratings: x.manager_ratings ?? {},
              comments: (x.manager_comments as string | null) ?? null,
              recommendation: (x.manager_recommendation as string | null) ?? null,
              submittedAt: x.manager_submitted_at ?? null,
            }
          : null,
        hrComments: showManager ? ((x.hr_comments as string | null) ?? null) : null,
        finalComments: showManager ? ((x.final_comments as string | null) ?? null) : null,
        score: showManager ? (x.score === null ? preview.score : Number(x.score)) : null,
        rating: showManager ? ((x.rating_label as string | null) ?? preview.rating) : null,
        breakdown: showManager ? { kpi: preview.kpi, criteria: preview.criteria } : null,
        kpis: kpis.rows.map((k) => this.kpiView(k)),
        history: events.rows.map((e) => ({
          action: e.action as string,
          from: (e.from_stage as string | null) ?? null,
          to: (e.to_stage as string | null) ?? null,
          comment: (e.comment as string | null) ?? null,
          at: e.created_at,
          by: (e.actor as string | null) ?? null,
        })),
        plans: s.self || s.hr || s.reviewer ? plans.rows.map((p) => this.planView(p)) : [],
        recommendations:
          s.hr || s.approver || s.reviewer ? recs.rows.map((r) => this.recView(r)) : [],
        seat: s,
        can: {
          editSelf: stage === 'self_review' && s.self,
          editManager: stage === 'manager_review' && canManage,
          actions,
          recommend:
            (s.hr || s.reviewer) &&
            ['hr_review', 'final_approval', 'acknowledgement', 'completed'].includes(stage),
          plan: s.hr || s.reviewer,
          setReviewer: s.hr && a.permissions.has('hr:appraisal:edit') && stage !== 'completed',
        },
        completedAt: x.completed_at ?? null,
      };
    });
  }

  async saveSelf(a: TalentActor, id: string, i: z.infer<typeof selfAppraisalSchema>) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const x = await this.rowIn(tx, id, true);
      if (x.employee_user_id !== a.userId)
        throw fail('APPRAISAL_NOT_FOUND', 404, 'Appraisal not found');
      if (x.stage !== 'self_review')
        throw fail(
          'ALREADY_SUBMITTED',
          409,
          'Your appraisal has been submitted and can no longer be changed',
        );
      const keys = new Set((x.criteria as Array<{ key: string }>).map((c) => c.key));
      const ratings = Object.fromEntries(
        Object.entries(i.ratings ?? x.self_ratings ?? {}).filter(([k]) => keys.has(k)),
      );
      const summary = {
        ...(x.self_summary ?? {}),
        ...Object.fromEntries(
          (['achievements', 'challenges', 'improvementAreas', 'trainingRequests'] as const)
            .filter((k) => i[k] !== undefined)
            .map((k) => [k, i[k]?.trim() || null]),
        ),
      };
      await tx.query(
        `UPDATE appraisals SET self_ratings=$2, self_summary=$3, updated_at=now() WHERE id=$1`,
        [id, JSON.stringify(ratings), JSON.stringify(summary)],
      );
    });
    return this.getAppraisal(a, id);
  }

  async saveManager(a: TalentActor, id: string, i: z.infer<typeof managerAppraisalSchema>) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const x = await this.rowIn(tx, id, true);
      const reviewer = x.reviewer_user_id === a.userId;
      if (!reviewer && !a.permissions.has('hr:appraisal:edit'))
        throw fail('APPRAISAL_NOT_FOUND', 404, 'Appraisal not found');
      if (x.stage !== 'manager_review')
        throw fail('WRONG_STAGE', 409, `This appraisal is at ${STAGE_LABEL[x.stage as Stage]}`);
      const keys = new Set((x.criteria as Array<{ key: string }>).map((c) => c.key));
      const ratings = Object.fromEntries(
        Object.entries(i.ratings ?? x.manager_ratings ?? {}).filter(([k]) => keys.has(k)),
      );
      await tx.query(
        `UPDATE appraisals SET manager_ratings=$2, manager_comments=$3, manager_recommendation=$4, updated_at=now() WHERE id=$1`,
        [
          id,
          JSON.stringify(ratings),
          i.comments !== undefined ? i.comments?.trim() || null : x.manager_comments,
          i.recommendation !== undefined
            ? i.recommendation?.trim() || null
            : x.manager_recommendation,
        ],
      );
    });
    return this.getAppraisal(a, id);
  }

  /**
   * Moves the appraisal on (or back), recording who, when and why. The score is worked out when the manager submits and again
   * at each approval (in case KPIs were verified). Once completed it is locked.
   */
  async act(a: TalentActor, id: string, i: z.infer<typeof appraisalActionSchema>) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const x = await this.rowIn(tx, id, true);
      const s = await this.seat(tx, a, x);
      const stage = x.stage as Stage;
      const flow = this.flow(x);
      const canManage = s.reviewer || a.permissions.has('hr:appraisal:edit');
      const comment = i.comment?.trim() || null;
      const link = `/hr/me/appraisals/${id}`;
      const hrLink = `/hr/performance/appraisals/${id}`;
      let to: Stage;
      if (i.action === 'submit' && stage === 'self_review' && s.self) {
        to = nextStage(stage, flow);
        await tx.query(
          `UPDATE appraisals SET self_submitted_at=now(), returned=false WHERE id=$1`,
          [id],
        );
        if (x.reviewer_user_id)
          await this.tell(
            tx,
            a.tenantId,
            x.reviewer_user_id,
            `Appraisal to review: ${x.employee_name}`,
            `${x.cycle_name}.`,
            link,
          );
        else
          await this.tellHr(
            tx,
            a.tenantId,
            `Appraisal to review: ${x.employee_name}`,
            `${x.cycle_name}. No line manager is assigned.`,
            hrLink,
          );
      } else if (i.action === 'submit' && stage === 'manager_review' && canManage) {
        const missing = (x.criteria as Array<{ key: string; name: string }>).filter(
          (c) => !(x.manager_ratings ?? {})[c.key]?.rating,
        );
        if (missing.length)
          throw fail(
            'RATINGS_MISSING',
            422,
            `Rate every criterion first: ${missing.map((c) => c.name).join(', ')}`,
          );
        to = nextStage(stage, flow);
        await tx.query(`UPDATE appraisals SET manager_submitted_at=now() WHERE id=$1`, [id]);
      } else if (i.action === 'return' && stage === 'manager_review' && canManage) {
        if (!comment) throw fail('COMMENT_REQUIRED', 422, 'Say what needs clarifying');
        to = previousStage(stage, flow);
        await tx.query(`UPDATE appraisals SET returned=true WHERE id=$1`, [id]);
        await this.tell(
          tx,
          a.tenantId,
          x.employee_user_id,
          'Your appraisal was returned',
          comment,
          link,
        );
      } else if (
        (i.action === 'approve' || i.action === 'return') &&
        stage === 'hr_review' &&
        a.permissions.has('hr:appraisal:approve')
      ) {
        if (i.action === 'return' && !comment)
          throw fail('COMMENT_REQUIRED', 422, 'Say what needs clarifying');
        to = i.action === 'approve' ? nextStage(stage, flow) : previousStage(stage, flow);
        if (i.action === 'approve' && comment)
          await tx.query(`UPDATE appraisals SET hr_comments=$2 WHERE id=$1`, [id, comment]);
      } else if (
        (i.action === 'approve' || i.action === 'return') &&
        stage === 'final_approval' &&
        s.approver
      ) {
        if (i.action === 'return' && !comment)
          throw fail('COMMENT_REQUIRED', 422, 'Say what needs clarifying');
        to = i.action === 'approve' ? nextStage(stage, flow) : previousStage(stage, flow);
        if (i.action === 'approve' && comment)
          await tx.query(`UPDATE appraisals SET final_comments=$2 WHERE id=$1`, [id, comment]);
      } else if (i.action === 'acknowledge' && stage === 'acknowledgement' && s.self) {
        to = 'completed';
      } else {
        throw fail(
          'NOT_ALLOWED',
          403,
          `You cannot ${i.action} this appraisal at ${STAGE_LABEL[stage]}`,
        );
      }

      // score from the manager's submission on; recomputed at each approval
      if (to !== 'self_review' && to !== 'manager_review' && stage !== 'acknowledgement') {
        const fresh = await this.rowIn(tx, id);
        const sc = await this.computeScore(tx, fresh);
        await tx.query(`UPDATE appraisals SET score=$2, rating_label=$3 WHERE id=$1`, [
          id,
          sc.score,
          sc.rating,
        ]);
      }
      await tx.query(
        `UPDATE appraisals SET stage=$2, completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END,
                updated_at=now() WHERE id=$1`,
        [id, to],
      );
      await this.event(tx, a.tenantId, id, i.action, stage, to, comment, a.userId);

      // whoever acts next
      if (to === 'hr_review' && i.action !== 'return')
        await this.tellHr(
          tx,
          a.tenantId,
          `Appraisal for HR review: ${x.employee_name}`,
          `${x.cycle_name}.`,
          hrLink,
        );
      if (to === 'final_approval' && i.action !== 'return')
        await this.tell(
          tx,
          a.tenantId,
          x.final_approver_id,
          `Appraisal to approve: ${x.employee_name}`,
          `${x.cycle_name}.`,
          link,
        );
      if (to === 'manager_review' && i.action === 'return' && x.reviewer_user_id)
        await this.tell(
          tx,
          a.tenantId,
          x.reviewer_user_id,
          `Appraisal returned: ${x.employee_name}`,
          comment ?? '',
          link,
        );
      if ((to === 'acknowledgement' || to === 'completed') && stage !== 'acknowledgement') {
        await this.tell(
          tx,
          a.tenantId,
          x.employee_user_id,
          'Your appraisal result is ready',
          `${x.cycle_name}.`,
          link,
        );
        if (x.reviewer_user_id && x.reviewer_user_id !== a.userId)
          await this.tell(
            tx,
            a.tenantId,
            x.reviewer_user_id,
            `Appraisal finished: ${x.employee_name}`,
            `${x.cycle_name}.`,
            link,
          );
      }
      if (stage === 'manager_review' && i.action === 'submit')
        await this.tell(
          tx,
          a.tenantId,
          x.employee_user_id,
          'Your manager has completed your assessment',
          `${x.cycle_name}.`,
          link,
        );
      await this.audit.record(tx, {
        module: 'hr',
        action: `appraisal_${i.action}`,
        entityType: 'appraisal',
        entityId: id,
        summary: `${x.employee_name} (${x.cycle_name}): ${STAGE_LABEL[stage]} to ${STAGE_LABEL[to]}`,
      });
    });
    return this.getAppraisal(a, id);
  }

  async setReviewer(a: TalentActor, id: string, reviewerUserId: string | null) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const x = await this.rowIn(tx, id, true);
      if (x.stage === 'completed')
        throw fail('APPRAISAL_LOCKED', 409, 'This appraisal is finished');
      if (reviewerUserId) {
        await this.checkMember(tx, reviewerUserId);
        if (reviewerUserId === x.employee_user_id)
          throw fail('SELF_REVIEW', 422, 'An employee cannot review their own appraisal');
      }
      await tx.query(`UPDATE appraisals SET reviewer_user_id=$2, updated_at=now() WHERE id=$1`, [
        id,
        reviewerUserId,
      ]);
      await this.event(tx, a.tenantId, id, 'reviewer_changed', null, null, null, a.userId);
      if (reviewerUserId && x.stage === 'manager_review')
        await this.tell(
          tx,
          a.tenantId,
          reviewerUserId,
          `Appraisal to review: ${x.employee_name}`,
          `${x.cycle_name}.`,
          `/hr/me/appraisals/${id}`,
        );
    });
    return this.getAppraisal(a, id);
  }

  /** The list behind the HR screens and reports. Filters by cycle, department, branch, stage, rating and employee. */
  private async rows(
    tx: Tx,
    q: {
      cycleId?: string;
      departmentId?: string;
      branchId?: string;
      stage?: string;
      rating?: string;
      employeeId?: string;
      reviewerUserId?: string;
      employeeUserId?: string;
      overdue?: boolean;
    },
  ) {
    const r = await tx.query(
      `SELECT a.id, a.stage, a.score, a.rating_label, a.returned, a.completed_at, a.employee_id, a.reviewer_user_id,
              e.full_name, e.staff_no, d.name AS department_name, b.name AS branch_name, ru.name AS reviewer_name,
              c.id AS cycle_id, c.name AS cycle_name, c.submission_deadline::text AS deadline,
              (a.self_summary->>'trainingRequests') AS training
         FROM appraisals a
         JOIN employees e ON e.id = a.employee_id
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN branches b ON b.id = e.branch_id
         LEFT JOIN users ru ON ru.id = a.reviewer_user_id
         JOIN appraisal_cycles c ON c.id = a.cycle_id
        WHERE ($1::uuid IS NULL OR a.cycle_id = $1) AND ($2::uuid IS NULL OR e.department_id = $2)
          AND ($3::uuid IS NULL OR e.branch_id = $3) AND ($4::text IS NULL OR a.stage = $4)
          AND ($5::text IS NULL OR a.rating_label = $5) AND ($6::uuid IS NULL OR a.employee_id = $6)
          AND ($7::uuid IS NULL OR a.reviewer_user_id = $7) AND ($8::uuid IS NULL OR e.user_id = $8)
          AND (NOT $9 OR (a.stage <> 'completed' AND c.submission_deadline < $10::date))
        ORDER BY c.start_date DESC, lower(e.full_name) LIMIT 2000`,
      [
        q.cycleId ?? null,
        q.departmentId ?? null,
        q.branchId ?? null,
        q.stage ?? null,
        q.rating ?? null,
        q.employeeId ?? null,
        q.reviewerUserId ?? null,
        q.employeeUserId ?? null,
        Boolean(q.overdue),
        this.today(),
      ],
    );
    return r.rows.map((x) => ({
      id: x.id as string,
      cycleId: x.cycle_id as string,
      cycleName: x.cycle_name as string,
      deadline: x.deadline as string,
      employeeId: x.employee_id as string,
      employeeName: x.full_name as string,
      staffNo: x.staff_no as string,
      department: (x.department_name as string | null) ?? null,
      branch: (x.branch_name as string | null) ?? null,
      reviewer: (x.reviewer_name as string | null) ?? null,
      stage: x.stage as Stage,
      stageLabel: STAGE_LABEL[x.stage as Stage],
      returned: Boolean(x.returned),
      overdue: x.stage !== 'completed' && (x.deadline as string) < this.today(),
      score: num(x.score),
      rating: (x.rating_label as string | null) ?? null,
      completedAt: x.completed_at ?? null,
      trainingRequest: (x.training as string | null) || null,
    }));
  }

  async listAppraisals(tenantId: string, q: Parameters<PerformanceService['rows']>[1]) {
    return this.db.forTenant(tenantId, async (tx) => ({ appraisals: await this.rows(tx, q) }));
  }
  /** The employee's own appraisals, newest first (their history). */
  async mine(a: TalentActor) {
    return this.db.forTenant(a.tenantId, async (tx) => ({
      appraisals: (await this.rows(tx, { employeeUserId: a.userId })).map((r) => ({
        ...r,
        // the result shows once it is out
        score: r.stage === 'acknowledgement' || r.stage === 'completed' ? r.score : null,
        rating: r.stage === 'acknowledgement' || r.stage === 'completed' ? r.rating : null,
      })),
    }));
  }
  /** The appraisals this person reviews as line manager, and those waiting for them as final approver. */
  async team(a: TalentActor) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const reviews = await this.rows(tx, { reviewerUserId: a.userId });
      const approvals = (
        await tx.query(
          `SELECT a.id FROM appraisals a JOIN appraisal_cycles c ON c.id = a.cycle_id
            WHERE c.final_approver_id = $1 AND a.stage = 'final_approval'`,
          [a.userId],
        )
      ).rows.map((x) => x.id as string);
      const toApprove = approvals.length
        ? (await this.rows(tx, {})).filter((r) => approvals.includes(r.id))
        : [];
      return { reviews, toApprove };
    });
  }

  // ---------------------------------------------------------------------------- improvement & development plans

  private planView(p: Record<string, any>) {
    return {
      id: p.id as string,
      employeeId: p.employee_id as string,
      employeeName: (p.employee_name as string | null) ?? null,
      appraisalId: (p.appraisal_id as string | null) ?? null,
      kind: p.kind as 'pip' | 'development',
      gaps: p.gaps as string,
      improvements: p.improvements as string,
      training: (p.training as string | null) ?? null,
      outcomes: p.outcomes as string,
      supervisorUserId: (p.supervisor_user_id as string | null) ?? null,
      supervisorName: (p.supervisor_name as string | null) ?? null,
      deadline: (p.deadline_d as string) ?? String(p.deadline).slice(0, 10),
      reviewDates: (p.review_dates_t as string[] | null) ?? [],
      status: p.status as string,
      progressNote: (p.progress_note as string | null) ?? null,
      nextReview:
        ((p.review_dates_t as string[] | null) ?? []).filter((d) => d >= this.today()).sort()[0] ??
        null,
    };
  }

  async listPlans(a: TalentActor, q: { employeeId?: string; status?: string; mine?: boolean }) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const hr = a.permissions.has('hr:appraisal:read');
      const r = await tx.query(
        `SELECT p.*, p.deadline::text AS deadline_d, p.review_dates::text[] AS review_dates_t, e.full_name AS employee_name, u.name AS supervisor_name
           FROM improvement_plans p JOIN employees e ON e.id = p.employee_id
           LEFT JOIN users u ON u.id = p.supervisor_user_id
           LEFT JOIN employees m ON m.id = e.manager_id
          WHERE ($1::uuid IS NULL OR p.employee_id = $1) AND ($2::text IS NULL OR p.status = $2)
            AND ($3 OR e.user_id = $4 OR m.user_id = $4 OR p.supervisor_user_id = $4)
          ORDER BY p.status = 'completed', p.deadline LIMIT 500`,
        [q.employeeId ?? null, q.status ?? null, hr && !q.mine, a.userId],
      );
      return { plans: r.rows.map((p) => this.planView(p)) };
    });
  }

  async createPlan(a: TalentActor, i: z.infer<typeof improvementPlanSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      if (!a.permissions.has('hr:appraisal:create'))
        await this.assertManages(tx, a.userId, i.employeeId);
      const e = (
        await tx.query(`SELECT full_name, user_id FROM employees WHERE id=$1`, [i.employeeId])
      ).rows[0];
      if (!e) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');
      if (i.supervisorUserId) await this.checkMember(tx, i.supervisorUserId);
      const id = randomUUID();
      await tx.query(
        `INSERT INTO improvement_plans (id, tenant_id, employee_id, appraisal_id, kind, gaps, improvements, training, outcomes,
                                        supervisor_user_id, deadline, review_dates, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          id,
          a.tenantId,
          i.employeeId,
          i.appraisalId ?? null,
          i.kind,
          i.gaps.trim(),
          i.improvements.trim(),
          i.training?.trim() || null,
          i.outcomes.trim(),
          i.supervisorUserId ?? a.userId,
          i.deadline,
          [...new Set(i.reviewDates ?? [])].sort(),
          a.userId,
        ],
      );
      const label = i.kind === 'pip' ? 'performance improvement plan' : 'development plan';
      await this.tell(
        tx,
        a.tenantId,
        e.user_id,
        `A ${label} was set up for you`,
        `Due ${i.deadline}.`,
        '/hr/me',
      );
      if (i.supervisorUserId && i.supervisorUserId !== a.userId)
        await this.tell(
          tx,
          a.tenantId,
          i.supervisorUserId,
          `You supervise ${e.full_name}'s ${label}`,
          `Due ${i.deadline}.`,
          '/hr/me',
        );
      await this.audit.record(tx, {
        module: 'hr',
        action: 'improvement_plan_created',
        entityType: 'improvement_plan',
        entityId: id,
        summary: `${i.kind === 'pip' ? 'Performance improvement' : 'Development'} plan for ${e.full_name}`,
      });
      return { id };
    });
  }

  async updatePlan(a: TalentActor, id: string, i: z.infer<typeof updatePlanSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const p = (await tx.query(`SELECT * FROM improvement_plans WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!p) throw fail('PLAN_NOT_FOUND', 404, 'Plan not found');
      if (!a.permissions.has('hr:appraisal:edit') && p.supervisor_user_id !== a.userId)
        await this.assertManages(tx, a.userId, p.employee_id);
      if (i.supervisorUserId) await this.checkMember(tx, i.supervisorUserId);
      await tx.query(
        `UPDATE improvement_plans SET gaps=$2, improvements=$3, training=$4, outcomes=$5, supervisor_user_id=$6, deadline=$7,
                review_dates=$8, status=$9, progress_note=$10, updated_at=now() WHERE id=$1`,
        [
          id,
          i.gaps?.trim() ?? p.gaps,
          i.improvements?.trim() ?? p.improvements,
          i.training !== undefined ? i.training?.trim() || null : p.training,
          i.outcomes?.trim() ?? p.outcomes,
          i.supervisorUserId !== undefined ? i.supervisorUserId : p.supervisor_user_id,
          i.deadline ?? p.deadline,
          i.reviewDates ? [...new Set(i.reviewDates)].sort() : p.review_dates,
          i.status ?? p.status,
          i.progressNote !== undefined ? i.progressNote?.trim() || null : p.progress_note,
        ],
      );
      if (i.status && i.status !== p.status)
        await this.audit.record(tx, {
          module: 'hr',
          action: 'improvement_plan_status',
          entityType: 'improvement_plan',
          entityId: id,
          summary: `Plan ${p.status} to ${i.status}`,
        });
      return { id };
    });
  }

  // ------------------------------------------------------------------------------------------- recommendations

  private recView(r: Record<string, any>) {
    return {
      id: r.id as string,
      appraisalId: r.appraisal_id as string,
      employeeId: r.employee_id as string,
      employeeName: (r.employee_name as string | null) ?? null,
      kind: r.kind as string,
      details: r.details as string,
      status: r.status as 'proposed' | 'approved' | 'rejected',
      proposedBy: (r.proposed_by_name as string | null) ?? null,
      decidedBy: (r.decided_by_name as string | null) ?? null,
      decidedAt: r.decided_at ?? null,
      decisionNote: (r.decision_note as string | null) ?? null,
      createdAt: r.created_at,
    };
  }

  /** A recommendation is a proposal: approving it records the decision and changes nothing in payroll or the employee record. */
  async recommend(a: TalentActor, i: z.infer<typeof recommendationSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const x = await this.rowIn(tx, i.appraisalId);
      const s = await this.seat(tx, a, x);
      if (!s.hr && !s.reviewer) throw fail('APPRAISAL_NOT_FOUND', 404, 'Appraisal not found');
      if (['self_review', 'manager_review'].includes(x.stage))
        throw fail('TOO_EARLY', 409, 'Recommendations follow the line manager’s assessment');
      const id = randomUUID();
      await tx.query(
        `INSERT INTO appraisal_recommendations (id, tenant_id, appraisal_id, employee_id, kind, details, proposed_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, a.tenantId, i.appraisalId, x.employee_id, i.kind, i.details.trim(), a.userId],
      );
      await this.tellHr(
        tx,
        a.tenantId,
        `Recommendation to decide: ${x.employee_name}`,
        `${i.kind.replace('_', ' ')}: ${i.details.trim().slice(0, 140)}`,
        '/hr/performance?tab=recommendations',
      );
      await this.audit.record(tx, {
        module: 'hr',
        action: 'appraisal_recommendation_made',
        entityType: 'appraisal',
        entityId: i.appraisalId,
        summary: `Recommended ${i.kind.replace('_', ' ')} for ${x.employee_name}`,
      });
      return { id };
    });
  }

  async listRecommendations(tenantId: string, q: { status?: string; employeeId?: string }) {
    return this.db.forTenant(tenantId, async (tx) => ({
      recommendations: (
        await tx.query(
          `SELECT r.*, e.full_name AS employee_name, pu.name AS proposed_by_name, du.name AS decided_by_name
             FROM appraisal_recommendations r JOIN employees e ON e.id = r.employee_id
             LEFT JOIN users pu ON pu.id = r.proposed_by LEFT JOIN users du ON du.id = r.decided_by
            WHERE ($1::text IS NULL OR r.status = $1) AND ($2::uuid IS NULL OR r.employee_id = $2)
            ORDER BY r.status <> 'proposed', r.created_at DESC LIMIT 500`,
          [q.status ?? null, q.employeeId ?? null],
        )
      ).rows.map((r) => this.recView(r)),
    }));
  }

  async decide(a: TalentActor, id: string, i: z.infer<typeof recommendationDecisionSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = (
        await tx.query(
          `SELECT r.*, e.full_name FROM appraisal_recommendations r JOIN employees e ON e.id = r.employee_id
            WHERE r.id=$1 FOR UPDATE OF r`,
          [id],
        )
      ).rows[0];
      if (!r) throw fail('RECOMMENDATION_NOT_FOUND', 404, 'Recommendation not found');
      if (r.status !== 'proposed')
        throw fail('ALREADY_DECIDED', 409, 'This recommendation was already decided');
      if (r.proposed_by === a.userId && a.roleKey !== 'owner')
        throw fail(
          'SEPARATION_OF_DUTIES',
          403,
          'Someone other than the person who proposed it must decide',
        );
      await tx.query(
        `UPDATE appraisal_recommendations SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1`,
        [id, i.decision, a.userId, i.note?.trim() || null],
      );
      await this.audit.record(tx, {
        module: 'hr',
        action: `appraisal_recommendation_${i.decision}`,
        entityType: 'appraisal',
        entityId: r.appraisal_id,
        summary: `${r.kind.replace('_', ' ')} for ${r.full_name} ${i.decision}`,
      });
      return { id, status: i.decision };
    });
  }

  // ----------------------------------------------------------------------------------------- dashboard & report

  async dashboard(
    tenantId: string,
    q: { cycleId?: string; departmentId?: string; branchId?: string },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const rows = await this.rows(tx, q);
      const bands = await this.bandsIn(tx);
      const sorted = [...bands].sort((x, y) => y.min - x.min);
      // the bottom two ratings need improvement
      const weak = new Set(sorted.slice(-2).map((b) => b.label));
      const done = rows.filter((r) => r.stage === 'completed');
      const scored = rows.filter(
        (r) => r.score !== null && ['acknowledgement', 'completed'].includes(r.stage),
      );
      const avg = (xs: number[]) =>
        xs.length ? Math.round((xs.reduce((t, v) => t + v, 0) / xs.length) * 100) / 100 : null;
      const byDept = new Map<string, number[]>();
      for (const r of scored)
        byDept.set(r.department ?? 'Unassigned', [
          ...(byDept.get(r.department ?? 'Unassigned') ?? []),
          r.score!,
        ]);
      const kpi = (
        await tx.query(
          `SELECT k.* FROM appraisal_kpis k JOIN employees e ON e.id = k.employee_id
            WHERE ($1::uuid IS NULL OR k.cycle_id = $1) AND ($2::uuid IS NULL OR e.department_id = $2)
              AND ($3::uuid IS NULL OR e.branch_id = $3)`,
          [q.cycleId ?? null, q.departmentId ?? null, q.branchId ?? null],
        )
      ).rows
        .map((k) =>
          kpiAchievement({
            kind: k.kind,
            target: Number(k.target),
            actual: num(k.verified_actual) ?? num(k.actual),
            higherIsBetter: Boolean(k.higher_is_better),
          }),
        )
        .filter((v): v is number => v !== null);
      const recs = (
        await tx.query(
          `SELECT r.kind, r.status, r.details, e.full_name FROM appraisal_recommendations r JOIN employees e ON e.id = r.employee_id
            JOIN appraisals a ON a.id = r.appraisal_id
            WHERE r.kind = 'training' AND ($1::uuid IS NULL OR a.cycle_id = $1) ORDER BY r.created_at DESC LIMIT 50`,
          [q.cycleId ?? null],
        )
      ).rows;
      return {
        bands: sorted,
        totals: {
          due: rows.length,
          completed: done.length,
          pending: rows.length - done.length,
          overdue: rows.filter((r) => r.overdue).length,
          averageScore: avg(scored.map((r) => r.score!)),
          kpiAchievement: avg(kpi.map((v) => Math.min(v, 100))),
          kpiCount: kpi.length,
        },
        byStage: Object.fromEntries(
          (
            [
              'self_review',
              'manager_review',
              'hr_review',
              'final_approval',
              'acknowledgement',
              'completed',
            ] as Stage[]
          ).map((s) => [s, rows.filter((r) => r.stage === s).length]),
        ),
        departments: [...byDept]
          .map(([name, xs]) => ({ name, average: avg(xs), count: xs.length }))
          .sort((x, y) => (y.average ?? 0) - (x.average ?? 0)),
        distribution: sorted.map((b) => ({
          label: b.label,
          min: b.min,
          count: scored.filter((r) => r.rating === b.label).length,
        })),
        needsImprovement: scored
          .filter((r) => r.rating && weak.has(r.rating))
          .map((r) => ({
            appraisalId: r.id,
            employeeId: r.employeeId,
            employeeName: r.employeeName,
            department: r.department,
            score: r.score,
            rating: r.rating,
          })),
        training: [
          ...recs.map((r) => ({
            employeeName: r.full_name as string,
            request: r.details as string,
            source: `Recommendation (${r.status})`,
          })),
          ...rows
            .filter((r) => r.trainingRequest)
            .map((r) => ({
              employeeName: r.employeeName,
              request: r.trainingRequest!,
              source: 'Self-appraisal',
            })),
        ].slice(0, 50),
      };
    });
  }

  /** The appraisal report: one row per appraisal, filterable, for the screen or as Excel / PDF. */
  async report(
    tenantId: string,
    q: {
      cycleId?: string;
      departmentId?: string;
      branchId?: string;
      rating?: string;
      employeeId?: string;
    },
    format?: 'xlsx' | 'pdf',
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const rows = await this.rows(tx, q);
      const company = (await tx.query(`SELECT name FROM tenants LIMIT 1`)).rows[0]?.name as string;
      if (!format) return { rows };
      const doc: TableDoc = {
        company,
        title:
          q.employeeId && rows[0]
            ? `Appraisal history: ${rows[0].employeeName}`
            : 'Appraisal report',
        subtitle: `As at ${this.today()}`,
        slug: 'appraisal-report',
        columns: [
          { key: 'employee', label: 'Employee', weight: 3 },
          { key: 'department', label: 'Department', weight: 2 },
          { key: 'cycle', label: 'Cycle', weight: 2.5 },
          { key: 'stage', label: 'Stage', weight: 2 },
          { key: 'score', label: 'Score %', weight: 1.2 },
          { key: 'rating', label: 'Rating', weight: 2.2 },
          { key: 'reviewer', label: 'Reviewer', weight: 2 },
        ],
        rows: rows.map((r) => ({
          cells: {
            employee: `${r.employeeName} (${r.staffNo})`,
            department: r.department ?? '',
            cycle: r.cycleName,
            stage: r.stageLabel + (r.overdue ? ' (overdue)' : ''),
            score: r.score === null ? '' : r.score.toFixed(2),
            rating: r.rating ?? '',
            reviewer: r.reviewer ?? '',
          },
        })),
      };
      return format === 'xlsx'
        ? {
            file: {
              buf: await this.exporter.xlsx(doc),
              mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              ext: 'xlsx',
            },
          }
        : {
            file: {
              buf: await this.exporter.pdf(doc, this.clock.now()),
              mime: 'application/pdf',
              ext: 'pdf',
            },
          };
    });
  }
}
