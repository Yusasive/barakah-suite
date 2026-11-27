import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { lagosDate } from '../accounting/shared.js';
import { Clock } from '../common/clock.js';
import { type Env, ENV } from '../config/env.js';
import { DbService, type Tx } from '../db/db.service.js';
import { Logger } from '../logger/logger.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { membersWithPermission, userById } from '../notifications/recipients.js';
import { WorkerDbService } from '../notifications/worker-db.service.js';
import { deadlineReminder, dueText, kpiReminder, reviewReminder } from './hr-reminders.logic.js';

const EVERY_MS = 15 * 60_000;
/** Soon after waking: on the free plan the API sleeps, and this is when whatever fell due overnight is caught up. */
const FIRST_RUN_MS = 30_000;

export interface HrReminderResult {
  companies: number;
  appraisals: number;
  plans: number;
  kpis: number;
}

const STAGE_TASK: Record<string, string> = {
  self_review: 'Your self-appraisal',
  manager_review: 'An appraisal you review',
  hr_review: 'An appraisal waiting for HR',
  final_approval: 'An appraisal waiting for your approval',
  acknowledgement: 'Acknowledging your appraisal result',
};

/**
 * HR reminders: appraisal deadlines coming up and missed (to whoever has to act at that stage), plan review dates (to the
 * supervisor and the employee) and KPI deadlines with nothing recorded (to the employee). Runs in whichever process has
 * JOBS_ENABLED (the API itself on the free plan, while it is awake), and on demand from the wake-up endpoint.
 * The worker connection only lists the companies; each company's work runs in its own scoped transaction.
 */
@Injectable()
export class HrReminderJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(WorkerDbService) private readonly worker: WorkerDbService,
    @Inject(DbService) private readonly db: DbService,
    @Inject(NotificationsService) private readonly notify: NotificationsService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Logger) private readonly log: Logger,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.JOBS_ENABLED !== 'true' || !this.worker.enabled) return;
    const run = () =>
      void this.tick().catch((err) => this.log.error({ err }, 'HR reminders failed'));
    this.first = setTimeout(run, FIRST_RUN_MS);
    this.timer = setInterval(run, EVERY_MS);
  }
  onModuleDestroy(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<HrReminderResult> {
    const out: HrReminderResult = { companies: 0, appraisals: 0, plans: 0, kpis: 0 };
    if (this.running || !this.worker.enabled) return out;
    this.running = true;
    try {
      // companies whose subscription is live: a lapsed company is read-only and gets no nudges
      const tenants = await this.worker.run(async (tx) =>
        (
          await tx.query(
            `SELECT DISTINCT tenant_id FROM subscriptions WHERE status IN ('trialing','active','past_due')`,
          )
        ).rows.map((r) => r.tenant_id as string),
      );
      const today = lagosDate(this.clock.now());
      for (const tenantId of tenants) {
        try {
          const r = await this.db.forTenant(tenantId, (tx) => this.remindIn(tx, tenantId, today));
          out.companies++;
          out.appraisals += r.appraisals;
          out.plans += r.plans;
          out.kpis += r.kpis;
        } catch (err) {
          // one company's problem never stops the others
          this.log.error({ err, tenantId }, 'HR reminders failed for a company');
        }
      }
      if (out.appraisals + out.plans + out.kpis > 0) this.log.info(out, 'HR reminders sent');
      return out;
    } finally {
      this.running = false;
    }
  }

  /** Records the reminder; false when it was already sent (by an earlier run, or one running at the same moment). */
  private async claim(tx: Tx, tenantId: string, kind: string, subjectId: string, due: string) {
    const r = await tx.query(
      `INSERT INTO hr_reminders (tenant_id, kind, subject_id, due_date) VALUES ($1,$2,$3,$4)
       ON CONFLICT DO NOTHING RETURNING 1`,
      [tenantId, kind, subjectId, due],
    );
    return Boolean(r.rowCount);
  }

  private async send(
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

  /** Everything due today for one company. Runs inside that company's transaction. */
  async remindIn(tx: Tx, tenantId: string, today: string) {
    const out = { appraisals: 0, plans: 0, kpis: 0 };
    let hr: Awaited<ReturnType<typeof membersWithPermission>> | undefined;
    const hrPeople = async () => (hr ??= await membersWithPermission(tx, 'hr:appraisal:approve'));

    // ---- appraisal deadlines, to whoever must act at the appraisal's stage
    const appraisals = await tx.query(
      `SELECT a.id, a.stage, a.reviewer_user_id, e.user_id AS employee_user_id, e.full_name, c.name AS cycle,
              c.submission_deadline::text AS deadline, c.final_approver_id
         FROM appraisals a
         JOIN appraisal_cycles c ON c.id = a.cycle_id
         JOIN employees e ON e.id = a.employee_id
        WHERE c.status = 'active' AND a.stage <> 'completed'
          AND c.submission_deadline BETWEEN $1::date - 14 AND $1::date + 3`,
      [today],
    );
    for (const a of appraisals.rows) {
      const r = deadlineReminder(today, a.deadline);
      if (!r || !(await this.claim(tx, tenantId, `appraisal_${r}:${a.stage}`, a.id, a.deadline)))
        continue;
      out.appraisals++;
      const own = a.stage === 'self_review' || a.stage === 'acknowledgement';
      const task = STAGE_TASK[a.stage] ?? 'An appraisal';
      const subject = own ? `${a.cycle}` : `${a.full_name}, ${a.cycle}`;
      const title =
        r === 'overdue'
          ? `Overdue: ${task.toLowerCase()} (${subject})`
          : `Due soon: ${task.toLowerCase()} (${subject})`;
      const body = dueText(r, a.deadline, task);
      const meLink = `/hr/me/appraisals/${a.id}`;
      const hrLink = `/hr/performance/appraisals/${a.id}`;
      if (own) await this.send(tx, tenantId, a.employee_user_id, title, body, meLink);
      else if (a.stage === 'manager_review' && a.reviewer_user_id)
        await this.send(tx, tenantId, a.reviewer_user_id, title, body, meLink);
      else if (a.stage === 'final_approval')
        await this.send(tx, tenantId, a.final_approver_id, title, body, meLink);
      else
        for (const m of await hrPeople())
          await this.send(tx, tenantId, m.userId, title, body, hrLink);
      // a missed deadline is HR's business too, whoever was meant to act
      if (
        r === 'overdue' &&
        a.stage !== 'hr_review' &&
        !(a.stage === 'manager_review' && !a.reviewer_user_id)
      )
        for (const m of await hrPeople())
          await this.send(
            tx,
            tenantId,
            m.userId,
            `Overdue appraisal: ${a.full_name} (${a.cycle})`,
            `${task} was due on ${a.deadline}.`,
            hrLink,
          );
    }

    // ---- improvement and development plan reviews, to the supervisor and the employee
    const reviews = await tx.query(
      `SELECT p.id, p.kind, p.supervisor_user_id, e.user_id AS employee_user_id, e.full_name, d::text AS review_date
         FROM improvement_plans p
         JOIN employees e ON e.id = p.employee_id
         CROSS JOIN LATERAL unnest(p.review_dates) AS d
        WHERE p.status IN ('open','in_progress') AND d BETWEEN $1::date - 1 AND $1::date + 2`,
      [today],
    );
    for (const p of reviews.rows) {
      const r = reviewReminder(today, p.review_date);
      if (!r || !(await this.claim(tx, tenantId, `plan_${r}`, p.id, p.review_date))) continue;
      out.plans++;
      const plan = p.kind === 'pip' ? 'performance improvement plan' : 'development plan';
      const when = r === 'review_today' ? 'today' : `on ${p.review_date}`;
      if (p.supervisor_user_id && p.supervisor_user_id !== p.employee_user_id)
        await this.send(
          tx,
          tenantId,
          p.supervisor_user_id,
          `Plan review ${r === 'review_today' ? 'today' : 'coming up'}: ${p.full_name}`,
          `A review of ${p.full_name}'s ${plan} is due ${when}. Record the progress on the plan.`,
          '/hr/me',
        );
      await this.send(
        tx,
        tenantId,
        p.employee_user_id,
        `Your ${plan} review is ${r === 'review_today' ? 'today' : 'coming up'}`,
        `It is due ${when}.`,
        '/hr/me',
      );
    }

    // ---- KPI deadlines with nothing recorded, to the employee
    const kpis = await tx.query(
      `SELECT k.id, k.name, k.deadline::text AS deadline, k.actual, e.user_id AS employee_user_id
         FROM appraisal_kpis k
         JOIN employees e ON e.id = k.employee_id
         LEFT JOIN appraisals a ON a.cycle_id = k.cycle_id AND a.employee_id = k.employee_id
        WHERE k.deadline BETWEEN $1::date AND $1::date + 3 AND k.actual IS NULL
          AND (a.id IS NULL OR a.stage = 'self_review')`,
      [today],
    );
    for (const k of kpis.rows) {
      const r = kpiReminder(today, k.deadline, k.actual !== null);
      if (!r || !(await this.claim(tx, tenantId, r, k.id, k.deadline))) continue;
      out.kpis++;
      await this.send(
        tx,
        tenantId,
        k.employee_user_id,
        `KPI due ${k.deadline === today ? 'today' : `on ${k.deadline}`}: ${k.name}`,
        'Nothing has been recorded against it yet. Record your progress in My HR.',
        '/hr/me',
      );
    }
    return out;
  }
}
