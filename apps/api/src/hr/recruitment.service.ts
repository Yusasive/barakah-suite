import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type {
  applicationFileSchema,
  applicationNoteSchema,
  applicationStatusSchema,
  ApplicationStatus,
  hireApplicantSchema,
  interviewFeedbackSchema,
  interviewSchema,
  jobOpeningSchema,
  publicApplicationSchema,
  updateInterviewSchema,
  updateJobOpeningSchema,
} from '@barakah/contracts';
import { fail, lagosDate, likePattern } from '../accounting/shared.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { AuditService } from '../audit/audit.service.js';
import { randomToken, sha256Hex } from '../auth/crypto.js';
import { Clock } from '../common/clock.js';
import { type Env, ENV } from '../config/env.js';
import { DbService, type Tx } from '../db/db.service.js';
import { MailService } from '../notifications/email.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { membersWithPermission, userById } from '../notifications/recipients.js';
import { nextStaffNo } from './employee-link.js';

export interface TalentActor {
  tenantId: string;
  userId: string;
  roleKey?: string;
  permissions: ReadonlySet<string>;
}

const TOKEN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[A-Za-z0-9_-]{16,64}$/i;
const STATUS_LABEL: Record<ApplicationStatus, string> = {
  received: 'Application received',
  under_review: 'Under review',
  shortlisted: 'Shortlisted',
  interview_scheduled: 'Interview scheduled',
  interview_completed: 'Interview completed',
  offer_extended: 'Offer extended',
  hired: 'Hired',
  rejected: 'Not successful',
  withdrawn: 'Withdrawn',
};
const isUnique = (e: unknown, constraint: string) =>
  (e as { code?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === constraint;
const money = (v: unknown) => (v === null || v === undefined ? null : String(v));

/**
 * Recruitment (HR): vacancies with a public application link, applicants and their documents, the hiring pipeline, interviews
 * and feedback, and turning a hired applicant into an employee. Applicant data is personal: only people with the recruitment
 * permission see it, and interviewers see only the interviews they sit on.
 */
@Injectable()
export class RecruitmentService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AttachmentsService) private readonly files: AttachmentsService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(NotificationsService) private readonly notify: NotificationsService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private today = () => lagosDate(this.clock.now());
  private publicUrl = (token: string) => `${this.env.APP_BASE_URL}/careers/${token}`;

  // ------------------------------------------------------------------------------------------------- vacancies

  private jobView(x: Record<string, any>) {
    return {
      id: x.id as string,
      title: x.title as string,
      departmentId: (x.department_id as string | null) ?? null,
      departmentName: (x.department_name as string | null) ?? null,
      description: x.description as string,
      requirements: (x.requirements as string | null) ?? null,
      employmentType: x.employment_type as string,
      location: (x.location as string | null) ?? null,
      deadline: x.deadline ? String(x.deadline).slice(0, 10) : null,
      positions: Number(x.positions),
      salaryMin: money(x.salary_min),
      salaryMax: money(x.salary_max),
      showSalary: Boolean(x.show_salary),
      questions: (x.questions as unknown[]) ?? [],
      status: x.status as 'draft' | 'open' | 'closed',
      publicUrl: this.publicUrl(x.public_token as string),
      publishedAt: x.published_at ?? null,
      closedAt: x.closed_at ?? null,
      createdAt: x.created_at,
      applications: Number(x.applications ?? 0),
      shortlisted: Number(x.shortlisted ?? 0),
      hired: Number(x.hired ?? 0),
    };
  }

  private readonly JOB_SELECT = `SELECT j.*, j.deadline::text AS deadline, d.name AS department_name,
      (SELECT count(*) FROM job_applications a WHERE a.job_id = j.id AND a.submitted_at IS NOT NULL) AS applications,
      (SELECT count(*) FROM job_applications a WHERE a.job_id = j.id AND a.submitted_at IS NOT NULL
          AND a.status IN ('shortlisted','interview_scheduled','interview_completed','offer_extended')) AS shortlisted,
      (SELECT count(*) FROM job_applications a WHERE a.job_id = j.id AND a.status = 'hired') AS hired
     FROM job_openings j LEFT JOIN departments d ON d.id = j.department_id`;

  async listJobs(tenantId: string, q: { status?: string; search?: string }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `${this.JOB_SELECT}
          WHERE ($1::text IS NULL OR j.status = $1) AND ($2::text IS NULL OR j.title ILIKE $2)
          ORDER BY CASE j.status WHEN 'open' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, j.created_at DESC
          LIMIT 500`,
        [q.status ?? null, likePattern(q.search)],
      );
      return { jobs: r.rows.map((x) => this.jobView(x)) };
    });
  }

  private async jobIn(tx: Tx, id: string) {
    const x = (await tx.query(`${this.JOB_SELECT} WHERE j.id=$1`, [id])).rows[0];
    if (!x) throw fail('JOB_NOT_FOUND', 404, 'Job opening not found');
    return this.jobView(x);
  }
  getJob(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.jobIn(tx, id));
  }

  async createJob(a: TalentActor, i: z.infer<typeof jobOpeningSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO job_openings (id, tenant_id, title, department_id, description, requirements, employment_type, location,
                                   deadline, positions, salary_min, salary_max, show_salary, questions, public_token, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [
          id,
          a.tenantId,
          i.title.trim(),
          i.departmentId ?? null,
          i.description.trim(),
          i.requirements?.trim() || null,
          i.employmentType,
          i.location?.trim() || null,
          i.deadline ?? null,
          i.positions,
          i.salaryMin ?? null,
          i.salaryMax ?? null,
          i.showSalary ?? false,
          JSON.stringify(i.questions ?? []),
          `${a.tenantId}.${randomToken(18)}`,
          a.userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'hr',
        action: 'job_opening_created',
        entityType: 'job_opening',
        entityId: id,
        summary: `Job opening ${i.title.trim()} created`,
      });
      return this.jobIn(tx, id);
    });
  }

  async updateJob(a: TalentActor, id: string, i: z.infer<typeof updateJobOpeningSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM job_openings WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!cur) throw fail('JOB_NOT_FOUND', 404, 'Job opening not found');
      const pick = <T>(v: T | undefined, c: T) => (v === undefined ? c : v);
      const status = i.status ?? cur.status;
      const salaryMin = pick(i.salaryMin, money(cur.salary_min));
      const salaryMax = pick(i.salaryMax, money(cur.salary_max));
      if (salaryMin && salaryMax && BigInt(salaryMax) < BigInt(salaryMin))
        throw fail(
          'BAD_SALARY_RANGE',
          422,
          'The top of the salary range cannot be below the bottom',
        );
      await tx.query(
        `UPDATE job_openings SET title=$2, department_id=$3, description=$4, requirements=$5, employment_type=$6, location=$7,
                deadline=$8, positions=$9, salary_min=$10, salary_max=$11, show_salary=$12, questions=$13, status=$14,
                published_at = CASE WHEN $14 = 'open' AND published_at IS NULL THEN now() ELSE published_at END,
                closed_at = CASE WHEN $14 = 'closed' THEN COALESCE(closed_at, now()) WHEN $14 = 'open' THEN NULL ELSE closed_at END,
                updated_at=now()
          WHERE id=$1`,
        [
          id,
          i.title?.trim() ?? cur.title,
          pick(i.departmentId, cur.department_id),
          i.description?.trim() ?? cur.description,
          i.requirements !== undefined ? i.requirements?.trim() || null : cur.requirements,
          i.employmentType ?? cur.employment_type,
          i.location !== undefined ? i.location?.trim() || null : cur.location,
          pick(i.deadline, cur.deadline),
          i.positions ?? cur.positions,
          salaryMin,
          salaryMax,
          i.showSalary ?? cur.show_salary,
          JSON.stringify(i.questions ?? cur.questions ?? []),
          status,
        ],
      );
      if (status !== cur.status)
        await this.audit.record(tx, {
          module: 'hr',
          action: status === 'open' ? 'job_opening_published' : `job_opening_${status}`,
          entityType: 'job_opening',
          entityId: id,
          summary: `Job opening ${cur.title}: ${cur.status} to ${status}`,
        });
      return this.jobIn(tx, id);
    });
  }

  async deleteJob(a: TalentActor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT title FROM job_openings WHERE id=$1`, [id])).rows[0];
      if (!cur) throw fail('JOB_NOT_FOUND', 404, 'Job opening not found');
      if ((await tx.query(`SELECT 1 FROM job_applications WHERE job_id=$1 LIMIT 1`, [id])).rowCount)
        throw fail(
          'JOB_HAS_APPLICATIONS',
          409,
          'People have applied for this job. Close it instead',
        );
      await tx.query(`DELETE FROM job_openings WHERE id=$1`, [id]);
      await this.audit.record(tx, {
        module: 'hr',
        action: 'job_opening_deleted',
        entityType: 'job_opening',
        entityId: id,
        summary: `Job opening ${cur.title} deleted`,
      });
    });
  }

  // ------------------------------------------------------------------------------------------------- dashboard

  async dashboard(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const j = (
        await tx.query(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE status = 'open')::int AS open,
                  count(*) FILTER (WHERE status = 'closed')::int AS closed,
                  count(*) FILTER (WHERE status = 'draft')::int AS draft
             FROM job_openings`,
        )
      ).rows[0];
      const a = (
        await tx.query(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE status = 'shortlisted')::int AS shortlisted,
                  count(*) FILTER (WHERE status IN ('shortlisted','interview_scheduled','interview_completed','offer_extended'))::int AS in_progress,
                  count(*) FILTER (WHERE status = 'hired')::int AS hired,
                  count(*) FILTER (WHERE status = 'received')::int AS new
             FROM job_applications WHERE submitted_at IS NOT NULL`,
        )
      ).rows[0];
      const iv = (
        await tx.query(
          `SELECT count(*)::int AS n FROM interviews WHERE status = 'scheduled' AND scheduled_at >= now()`,
        )
      ).rows[0];
      const byJob = await tx.query(
        `SELECT j.id, j.title, j.status, count(a.id)::int AS applications,
                count(a.id) FILTER (WHERE a.status = 'hired')::int AS hired
           FROM job_openings j
           LEFT JOIN job_applications a ON a.job_id = j.id AND a.submitted_at IS NOT NULL
          GROUP BY j.id ORDER BY count(a.id) DESC, j.created_at DESC LIMIT 20`,
      );
      const byStatus = await tx.query(
        `SELECT status, count(*)::int AS n FROM job_applications WHERE submitted_at IS NOT NULL GROUP BY status`,
      );
      return {
        jobs: { total: j.total, open: j.open, closed: j.closed, draft: j.draft },
        applications: {
          total: a.total,
          new: a.new,
          shortlisted: a.shortlisted,
          inProgress: a.in_progress,
          hired: a.hired,
        },
        upcomingInterviews: iv.n as number,
        byJob: byJob.rows.map((x) => ({
          jobId: x.id as string,
          title: x.title as string,
          status: x.status as string,
          applications: x.applications as number,
          hired: x.hired as number,
        })),
        byStatus: Object.fromEntries(byStatus.rows.map((x) => [x.status, x.n])),
      };
    });
  }

  // ---------------------------------------------------------------------------------------------- applications

  async listApplications(
    tenantId: string,
    q: { jobId?: string; status?: string; search?: string; limit?: number; offset?: number },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const where = `a.submitted_at IS NOT NULL AND ($1::uuid IS NULL OR a.job_id = $1) AND ($2::text IS NULL OR a.status = $2)
           AND ($3::text IS NULL OR a.full_name ILIKE $3 OR a.email ILIKE $3 OR a.phone ILIKE $3)`;
      const args = [q.jobId ?? null, q.status ?? null, likePattern(q.search)];
      const r = await tx.query(
        `SELECT a.id, a.job_id, j.title AS job_title, a.full_name, a.email, a.phone, a.status, a.rating,
                a.submitted_at, a.employee_id,
                (SELECT count(*) FROM attachments t WHERE t.entity_id = a.id AND t.entity_type = 'job_application_cv') > 0 AS has_cv,
                (SELECT min(i.scheduled_at) FROM interviews i WHERE i.application_id = a.id AND i.status = 'scheduled'
                    AND i.scheduled_at >= now()) AS next_interview
           FROM job_applications a JOIN job_openings j ON j.id = a.job_id
          WHERE ${where}
          ORDER BY a.submitted_at DESC LIMIT $4 OFFSET $5`,
        [...args, q.limit ?? 50, q.offset ?? 0],
      );
      const total = (
        await tx.query(`SELECT count(*)::int AS n FROM job_applications a WHERE ${where}`, args)
      ).rows[0].n as number;
      return {
        total,
        applications: r.rows.map((x) => ({
          id: x.id as string,
          jobId: x.job_id as string,
          jobTitle: x.job_title as string,
          fullName: x.full_name as string,
          email: x.email as string,
          phone: x.phone as string,
          status: x.status as ApplicationStatus,
          rating: (x.rating as number | null) ?? null,
          submittedAt: x.submitted_at,
          hasCv: Boolean(x.has_cv),
          nextInterview: x.next_interview ?? null,
          employeeId: (x.employee_id as string | null) ?? null,
        })),
      };
    });
  }

  private async applicationIn(tx: Tx, id: string) {
    const x = (
      await tx.query(
        `SELECT a.*, j.title AS job_title, j.questions, j.department_id AS job_department_id, j.employment_type AS job_type
           FROM job_applications a JOIN job_openings j ON j.id = a.job_id
          WHERE a.id=$1 AND a.submitted_at IS NOT NULL`,
        [id],
      )
    ).rows[0];
    if (!x) throw fail('APPLICATION_NOT_FOUND', 404, 'Application not found');
    const [docs, events, ivs] = await Promise.all([
      tx.query(
        `SELECT id, entity_type, file_name, mime, size_bytes, scan_status FROM attachments
          WHERE entity_id=$1 AND entity_type IN ('job_application_cv','job_application') ORDER BY uploaded_at`,
        [id],
      ),
      tx.query(
        `SELECT e.from_status, e.to_status, e.note, e.created_at, u.name AS actor
           FROM application_events e LEFT JOIN users u ON u.id = e.actor_id
          WHERE e.application_id=$1 ORDER BY e.created_at`,
        [id],
      ),
      this.interviewsFor(tx, id),
    ]);
    const questions = (x.questions as Array<{ id: string; label: string }>) ?? [];
    const answers = (x.answers as Record<string, string>) ?? {};
    return {
      id: x.id as string,
      jobId: x.job_id as string,
      jobTitle: x.job_title as string,
      jobDepartmentId: (x.job_department_id as string | null) ?? null,
      jobEmploymentType: x.job_type as string,
      fullName: x.full_name as string,
      email: x.email as string,
      phone: x.phone as string,
      address: x.address as string,
      education: x.education as string,
      experience: x.experience as string,
      coverLetter: (x.cover_letter as string | null) ?? null,
      answers: questions.map((q) => ({ question: q.label, answer: answers[q.id] ?? '' })),
      status: x.status as ApplicationStatus,
      rating: (x.rating as number | null) ?? null,
      notes: (x.notes as string | null) ?? null,
      submittedAt: x.submitted_at,
      employeeId: (x.employee_id as string | null) ?? null,
      documents: docs.rows.map((d) => ({
        id: d.id as string,
        kind: d.entity_type === 'job_application_cv' ? ('cv' as const) : ('supporting' as const),
        type: d.entity_type as string,
        fileName: d.file_name as string,
        mime: d.mime as string,
        size: d.size_bytes as number,
        scanStatus: d.scan_status as string,
      })),
      history: events.rows.map((e) => ({
        from: (e.from_status as string | null) ?? null,
        to: (e.to_status as string | null) ?? null,
        note: (e.note as string | null) ?? null,
        at: e.created_at,
        by: (e.actor as string | null) ?? null,
      })),
      interviews: ivs,
    };
  }
  getApplication(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.applicationIn(tx, id));
  }

  private async event(
    tx: Tx,
    tenantId: string,
    applicationId: string,
    from: string | null,
    to: string | null,
    note: string | null,
    actorId: string | null,
  ) {
    await tx.query(
      `INSERT INTO application_events (id, tenant_id, application_id, from_status, to_status, note, actor_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [randomUUID(), tenantId, applicationId, from, to, note, actorId],
    );
  }

  private async companyName(tx: Tx) {
    return (await tx.query(`SELECT name FROM tenants LIMIT 1`)).rows[0]?.name as string;
  }

  /** E-mails the applicant. A failure is logged by the mail service and never undoes what HR did. */
  private async tellApplicant(tenantId: string, to: string, subject: string, text: string) {
    await this.mail
      .send({ to, subject, text, kind: 'notification', token: '' }, { tenantId })
      .catch(() => false);
  }

  async setStatus(a: TalentActor, id: string, i: z.infer<typeof applicationStatusSchema>) {
    const done = await this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (
        await tx.query(
          `SELECT a.*, j.title FROM job_applications a JOIN job_openings j ON j.id = a.job_id
            WHERE a.id=$1 AND a.submitted_at IS NOT NULL FOR UPDATE OF a`,
          [id],
        )
      ).rows[0];
      if (!cur) throw fail('APPLICATION_NOT_FOUND', 404, 'Application not found');
      if (cur.status === i.status) return { cur, company: null };
      if (cur.employee_id)
        throw fail('ALREADY_EMPLOYED', 409, 'This applicant is already an employee');
      if (i.status === 'hired')
        throw fail(
          'USE_HIRE',
          422,
          'Use "Make employee" to hire an applicant, so their employee record is made at the same time',
        );
      await tx.query(`UPDATE job_applications SET status=$2, updated_at=now() WHERE id=$1`, [
        id,
        i.status,
      ]);
      await this.event(tx, a.tenantId, id, cur.status, i.status, i.note ?? null, a.userId);
      await this.audit.record(tx, {
        module: 'hr',
        action: 'application_status_changed',
        entityType: 'job_application',
        entityId: id,
        summary: `${cur.full_name} (${cur.title}): ${STATUS_LABEL[cur.status as ApplicationStatus]} to ${STATUS_LABEL[i.status]}`,
      });
      return { cur, company: await this.companyName(tx) };
    });
    if (i.notify && done.company)
      await this.tellApplicant(
        a.tenantId,
        done.cur.email,
        `Your application for ${done.cur.title} at ${done.company}`,
        statusEmail(done.cur.full_name, done.cur.title, done.company, i.status, i.note),
      );
    return this.getApplication(a.tenantId, id);
  }

  async updateNotes(a: TalentActor, id: string, i: z.infer<typeof applicationNoteSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE job_applications SET rating = CASE WHEN $2 THEN $3 ELSE rating END,
                notes = CASE WHEN $4 THEN $5 ELSE notes END, updated_at=now()
          WHERE id=$1 AND submitted_at IS NOT NULL`,
        [id, i.rating !== undefined, i.rating ?? null, i.notes !== undefined, i.notes ?? null],
      );
      if (!r.rowCount) throw fail('APPLICATION_NOT_FOUND', 404, 'Application not found');
      return this.applicationIn(tx, id);
    });
  }

  /** Active members by name, to pick interviewers (and reviewers, approvers and supervisors in performance). Names only. */
  async team(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => ({
      people: (
        await tx.query(
          `SELECT u.id, u.name FROM tenant_users tu JOIN users u ON u.id = tu.user_id
            WHERE tu.status = 'active' ORDER BY lower(u.name)`,
        )
      ).rows.map((x) => ({ userId: x.id as string, name: x.name as string })),
    }));
  }

  // ------------------------------------------------------------------------------------------------ interviews

  private async interviewsFor(tx: Tx, applicationId: string) {
    const r = await tx.query(
      `SELECT i.*, (SELECT json_agg(json_build_object('userId', p.user_id, 'name', u.name, 'rating', p.rating,
                      'recommendation', p.recommendation, 'feedback', p.feedback, 'submittedAt', p.submitted_at)
                      ORDER BY u.name)
                      FROM interview_panel p JOIN users u ON u.id = p.user_id WHERE p.interview_id = i.id) AS panel
         FROM interviews i WHERE i.application_id=$1 ORDER BY i.scheduled_at`,
      [applicationId],
    );
    return r.rows.map((x) => ({
      id: x.id as string,
      scheduledAt: x.scheduled_at,
      durationMinutes: Number(x.duration_minutes),
      mode: x.mode as string,
      location: (x.location as string | null) ?? null,
      status: x.status as string,
      notes: (x.notes as string | null) ?? null,
      panel: (x.panel as Array<Record<string, unknown>>) ?? [],
    }));
  }

  private async checkPanel(tx: Tx, ids: string[]) {
    const ok = await tx.query(
      `SELECT user_id FROM tenant_users WHERE user_id = ANY($1::uuid[]) AND status='active'`,
      [ids],
    );
    if (ok.rowCount !== new Set(ids).size)
      throw fail(
        'INTERVIEWER_NOT_FOUND',
        422,
        'Every interviewer must be an active member of the team',
      );
  }

  async scheduleInterview(
    a: TalentActor,
    applicationId: string,
    i: z.infer<typeof interviewSchema>,
  ) {
    const out = await this.db.forTenant(a.tenantId, async (tx) => {
      const app = (
        await tx.query(
          `SELECT a.*, j.title FROM job_applications a JOIN job_openings j ON j.id = a.job_id
            WHERE a.id=$1 AND a.submitted_at IS NOT NULL FOR UPDATE OF a`,
          [applicationId],
        )
      ).rows[0];
      if (!app) throw fail('APPLICATION_NOT_FOUND', 404, 'Application not found');
      if (['hired', 'rejected', 'withdrawn'].includes(app.status))
        throw fail('APPLICATION_CLOSED', 409, 'This application is closed');
      await this.checkPanel(tx, i.interviewerIds);
      const id = randomUUID();
      await tx.query(
        `INSERT INTO interviews (id, tenant_id, application_id, scheduled_at, duration_minutes, mode, location, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          id,
          a.tenantId,
          applicationId,
          i.scheduledAt,
          i.durationMinutes,
          i.mode,
          i.location?.trim() || null,
          i.notes?.trim() || null,
          a.userId,
        ],
      );
      for (const u of new Set(i.interviewerIds))
        await tx.query(
          `INSERT INTO interview_panel (tenant_id, interview_id, user_id) VALUES ($1,$2,$3)`,
          [a.tenantId, id, u],
        );
      if (['received', 'under_review', 'shortlisted'].includes(app.status)) {
        await tx.query(
          `UPDATE job_applications SET status='interview_scheduled', updated_at=now() WHERE id=$1`,
          [applicationId],
        );
        await this.event(
          tx,
          a.tenantId,
          applicationId,
          app.status,
          'interview_scheduled',
          null,
          a.userId,
        );
      }
      const when = whenText(i.scheduledAt);
      for (const u of new Set(i.interviewerIds)) {
        const m = await userById(tx, u);
        if (m)
          await this.notify.create(tx, a.tenantId, {
            userId: m.userId,
            email: m.email,
            category: 'reminders',
            title: `Interview: ${app.full_name} for ${app.title}`,
            body: `${when}, ${modeText(i.mode)}${i.location ? ` (${i.location})` : ''}. Give your feedback in My HR afterwards.`,
            link: '/hr/me',
          });
      }
      await this.audit.record(tx, {
        module: 'hr',
        action: 'interview_scheduled',
        entityType: 'job_application',
        entityId: applicationId,
        summary: `Interview with ${app.full_name} for ${app.title} on ${when}`,
      });
      return { app, company: await this.companyName(tx), when };
    });
    if (i.notifyApplicant !== false)
      await this.tellApplicant(
        a.tenantId,
        out.app.email,
        `Interview invitation: ${out.app.title} at ${out.company}`,
        `Dear ${out.app.full_name},\n\nThank you for applying for ${out.app.title}. We would like to invite you to an interview.\n\n` +
          `When: ${out.when}\nHow: ${modeText(i.mode)}${i.location ? `\nWhere / link: ${i.location}` : ''}\nLength: about ${i.durationMinutes} minutes\n\n` +
          `Please reply to confirm you can attend.\n\n${out.company}`,
      );
    return this.getApplication(a.tenantId, applicationId);
  }

  async updateInterview(a: TalentActor, id: string, i: z.infer<typeof updateInterviewSchema>) {
    const out = await this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (
        await tx.query(
          `SELECT i.*, a.full_name, a.email, a.status AS app_status, j.title
             FROM interviews i JOIN job_applications a ON a.id = i.application_id JOIN job_openings j ON j.id = a.job_id
            WHERE i.id=$1 FOR UPDATE OF i`,
          [id],
        )
      ).rows[0];
      if (!cur) throw fail('INTERVIEW_NOT_FOUND', 404, 'Interview not found');
      const status = i.status ?? cur.status;
      await tx.query(
        `UPDATE interviews SET scheduled_at=$2, duration_minutes=$3, mode=$4, location=$5, status=$6, notes=$7, updated_at=now()
          WHERE id=$1`,
        [
          id,
          i.scheduledAt ?? cur.scheduled_at,
          i.durationMinutes ?? cur.duration_minutes,
          i.mode ?? cur.mode,
          i.location !== undefined ? i.location?.trim() || null : cur.location,
          status,
          i.notes !== undefined ? i.notes?.trim() || null : cur.notes,
        ],
      );
      if (status === 'completed' && cur.app_status === 'interview_scheduled') {
        await tx.query(
          `UPDATE job_applications SET status='interview_completed', updated_at=now() WHERE id=$1`,
          [cur.application_id],
        );
        await this.event(
          tx,
          a.tenantId,
          cur.application_id,
          'interview_scheduled',
          'interview_completed',
          null,
          a.userId,
        );
      }
      return {
        cur,
        rescheduled: Boolean(i.scheduledAt) && status === 'scheduled',
        cancelled: status === 'cancelled' && cur.status !== 'cancelled',
        company: await this.companyName(tx),
        when: whenText(i.scheduledAt ?? new Date(cur.scheduled_at).toISOString()),
      };
    });
    if (i.notifyApplicant && (out.rescheduled || out.cancelled))
      await this.tellApplicant(
        a.tenantId,
        out.cur.email,
        `${out.cancelled ? 'Interview cancelled' : 'Interview moved'}: ${out.cur.title} at ${out.company}`,
        out.cancelled
          ? `Dear ${out.cur.full_name},\n\nYour interview for ${out.cur.title} has been cancelled. We will be in touch.\n\n${out.company}`
          : `Dear ${out.cur.full_name},\n\nYour interview for ${out.cur.title} has moved to ${out.when}.\n\n${out.company}`,
      );
    return this.getApplication(a.tenantId, out.cur.application_id);
  }

  /** The interviews this person sits on, for My HR. Only what they need: the applicant, the role, the time, their feedback. */
  async myInterviews(tenantId: string, userId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT i.id, i.scheduled_at, i.duration_minutes, i.mode, i.location, i.status, a.id AS application_id,
                a.full_name, j.title, p.rating, p.recommendation, p.feedback, p.submitted_at
           FROM interview_panel p
           JOIN interviews i ON i.id = p.interview_id
           JOIN job_applications a ON a.id = i.application_id
           JOIN job_openings j ON j.id = a.job_id
          WHERE p.user_id = $1 AND i.status <> 'cancelled'
          ORDER BY i.scheduled_at DESC LIMIT 50`,
        [userId],
      );
      return {
        interviews: r.rows.map((x) => ({
          id: x.id as string,
          scheduledAt: x.scheduled_at,
          durationMinutes: Number(x.duration_minutes),
          mode: x.mode as string,
          location: (x.location as string | null) ?? null,
          status: x.status as string,
          applicationId: x.application_id as string,
          applicantName: x.full_name as string,
          jobTitle: x.title as string,
          myFeedback: x.submitted_at
            ? {
                rating: Number(x.rating),
                recommendation: x.recommendation as string,
                feedback: x.feedback as string,
                submittedAt: x.submitted_at,
              }
            : null,
        })),
      };
    });
  }

  async submitFeedback(
    tenantId: string,
    userId: string,
    interviewId: string,
    i: z.infer<typeof interviewFeedbackSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE interview_panel p SET rating=$3, recommendation=$4, feedback=$5, submitted_at=now()
           FROM interviews i
          WHERE p.interview_id = i.id AND p.interview_id=$1 AND p.user_id=$2 AND i.status <> 'cancelled'
          RETURNING i.application_id`,
        [interviewId, userId, i.rating, i.recommendation, i.feedback.trim()],
      );
      if (!r.rowCount)
        throw fail('NOT_ON_PANEL', 404, 'You are not on the panel for this interview');
      await this.audit.record(tx, {
        module: 'hr',
        action: 'interview_feedback_given',
        entityType: 'job_application',
        entityId: r.rows[0].application_id,
        summary: `Interview feedback recorded (${i.recommendation.replace('_', ' ')})`,
      });
      return { ok: true };
    });
  }

  // ---------------------------------------------------------------------------------------------------- hiring

  /**
   * Makes the hired applicant an employee, carrying over everything they gave (name, contacts, address). The profile starts
   * as "onboarding": HR completes the rest (shift, bank, next of kin) and then activates it.
   */
  async hire(a: TalentActor, id: string, i: z.infer<typeof hireApplicantSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const app = (
        await tx.query(
          `SELECT a.*, j.title, j.department_id AS job_department FROM job_applications a JOIN job_openings j ON j.id = a.job_id
            WHERE a.id=$1 AND a.submitted_at IS NOT NULL FOR UPDATE OF a`,
          [id],
        )
      ).rows[0];
      if (!app) throw fail('APPLICATION_NOT_FOUND', 404, 'Application not found');
      if (app.employee_id)
        throw fail('ALREADY_EMPLOYED', 409, 'This applicant is already an employee');
      if (['rejected', 'withdrawn'].includes(app.status))
        throw fail('APPLICATION_CLOSED', 409, 'This application was closed. Reopen it first');
      const employeeId = randomUUID();
      const staffNo = i.staffNo?.trim() || (await nextStaffNo(tx));
      try {
        await tx.query(
          `INSERT INTO employees (id, tenant_id, staff_no, full_name, email, phone, address, department_id, designation_id,
                                  branch_id, manager_id, employment_type, status, hire_date, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'onboarding',$13,$14)`,
          [
            employeeId,
            a.tenantId,
            staffNo,
            app.full_name,
            app.email,
            app.phone,
            app.address,
            i.departmentId !== undefined ? i.departmentId : app.job_department,
            i.designationId ?? null,
            i.branchId ?? null,
            i.managerId ?? null,
            i.employmentType,
            i.hireDate,
            a.userId,
          ],
        );
      } catch (e) {
        if (isUnique(e, 'employees_staff_no_uniq'))
          throw fail('DUPLICATE_STAFF_NO', 409, 'Another employee already has this staff number');
        throw e;
      }
      await tx.query(
        `UPDATE job_applications SET status='hired', employee_id=$2, updated_at=now() WHERE id=$1`,
        [id, employeeId],
      );
      await this.event(tx, a.tenantId, id, app.status, 'hired', `Employee ${staffNo}`, a.userId);
      await this.audit.record(tx, {
        module: 'hr',
        action: 'applicant_hired',
        entityType: 'employee',
        entityId: employeeId,
        summary: `${app.full_name} hired for ${app.title} (${staffNo}), onboarding`,
      });
      return { employeeId, staffNo, status: 'onboarding' };
    });
  }

  // ---------------------------------------------------------------------------------------- the public page

  /** Who the link belongs to. A malformed, unknown or unpublished link is the same "not found". */
  private tenantOf(token: string): string {
    const m = TOKEN.exec(token);
    if (!m) throw fail('JOB_NOT_FOUND', 404, 'This job is not available');
    return m[1]!.toLowerCase();
  }

  private async openJob(tx: Tx, token: string) {
    const j = (
      await tx.query(
        `SELECT j.*, j.deadline::text AS deadline, d.name AS department_name FROM job_openings j
           LEFT JOIN departments d ON d.id = j.department_id
          WHERE j.public_token=$1 AND j.status <> 'draft'`,
        [token],
      )
    ).rows[0];
    if (!j) throw fail('JOB_NOT_FOUND', 404, 'This job is not available');
    const closed = j.status === 'closed' || (j.deadline && j.deadline < this.today());
    return { j, closed: Boolean(closed) };
  }

  /** What an applicant sees: the vacancy and the company, never anything internal. */
  async publicJob(token: string) {
    const tenantId = this.tenantOf(token);
    return this.db.forTenant(tenantId, async (tx) => {
      const { j, closed } = await this.openJob(tx, token);
      const co = (await tx.query(`SELECT name, state FROM tenants LIMIT 1`)).rows[0];
      return {
        company: { name: co.name as string, state: (co.state as string | null) ?? null },
        title: j.title as string,
        department: (j.department_name as string | null) ?? null,
        description: j.description as string,
        requirements: (j.requirements as string | null) ?? null,
        employmentType: j.employment_type as string,
        location: (j.location as string | null) ?? null,
        deadline: (j.deadline as string | null) ?? null,
        positions: Number(j.positions),
        salary: j.show_salary ? { min: money(j.salary_min), max: money(j.salary_max) } : null,
        questions: j.questions as unknown[],
        open: !closed,
      };
    });
  }

  /** Step one of applying: the form. Returns a key for uploading the CV and documents, then submitting. */
  async startApplication(token: string, i: z.infer<typeof publicApplicationSchema>) {
    if (i.website) throw fail('REJECTED', 422, 'The application could not be accepted');
    const tenantId = this.tenantOf(token);
    return this.db.forTenant(tenantId, async (tx) => {
      const { j, closed } = await this.openJob(tx, token);
      if (closed) throw fail('JOB_CLOSED', 409, 'Applications for this job have closed');
      const dup = await tx.query(
        `SELECT 1 FROM job_applications WHERE job_id=$1 AND lower(email)=lower($2) AND submitted_at IS NOT NULL`,
        [j.id, i.email],
      );
      if (dup.rowCount)
        throw fail(
          'ALREADY_APPLIED',
          409,
          'You have already applied for this job with this e-mail address',
        );
      const questions =
        (j.questions as Array<{ id: string; label: string; required: boolean }>) ?? [];
      const answers: Record<string, string> = {};
      for (const q of questions) {
        const v = (i.answers?.[q.id] ?? '').trim();
        if (q.required && !v) throw fail('ANSWER_REQUIRED', 422, `Please answer: ${q.label}`);
        if (v) answers[q.id] = v;
      }
      const id = randomUUID();
      const upload = randomToken(24);
      await tx.query(
        `INSERT INTO job_applications (id, tenant_id, job_id, full_name, email, phone, address, education, experience,
                                       cover_letter, answers, upload_token_hash, upload_expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now() + interval '2 hours')`,
        [
          id,
          tenantId,
          j.id,
          i.fullName.trim(),
          i.email,
          i.phone.trim(),
          i.address.trim(),
          i.education.trim(),
          i.experience.trim(),
          i.coverLetter?.trim() || null,
          JSON.stringify(answers),
          sha256Hex(upload),
        ],
      );
      return { applicationId: id, uploadKey: upload };
    });
  }

  private async pending(tx: Tx, token: string, applicationId: string, key: string) {
    const r = (
      await tx.query(
        `SELECT a.*, j.title, j.public_token FROM job_applications a JOIN job_openings j ON j.id = a.job_id
          WHERE a.id=$1 AND j.public_token=$2 AND a.submitted_at IS NULL AND a.upload_token_hash=$3
            AND a.upload_expires_at > now() FOR UPDATE OF a`,
        [applicationId, token, sha256Hex(key)],
      )
    ).rows[0];
    if (!r)
      throw fail('APPLICATION_EXPIRED', 404, 'This application has expired. Please start again');
    return r;
  }

  /** Step two: each file. The CV is one file; up to four supporting documents. 5 MB each. */
  async uploadFile(
    token: string,
    applicationId: string,
    key: string,
    f: z.infer<typeof applicationFileSchema>,
  ) {
    const tenantId = this.tenantOf(token);
    await this.db.forTenant(tenantId, (tx) => this.pending(tx, token, applicationId, key));
    const type = f.kind === 'cv' ? 'job_application_cv' : 'job_application';
    const saved = await this.files.addFor(
      { tenantId, userId: null },
      type,
      applicationId,
      { name: f.name, dataBase64: f.dataBase64 },
      {
        maxFiles: f.kind === 'cv' ? 1 : 4,
        maxBytes: 5 * 1024 * 1024,
        check: async (tx) => {
          await this.pending(tx, token, applicationId, key);
        },
      },
    );
    return { id: saved.id, fileName: saved.fileName };
  }

  /** Step three: submit. Needs the CV. The applicant gets a confirmation and HR a notice. */
  async submitApplication(token: string, applicationId: string, key: string) {
    const tenantId = this.tenantOf(token);
    const out = await this.db.forTenant(tenantId, async (tx) => {
      const app = await this.pending(tx, token, applicationId, key);
      const cv = await tx.query(
        `SELECT 1 FROM attachments WHERE entity_type='job_application_cv' AND entity_id=$1`,
        [applicationId],
      );
      if (!cv.rowCount) throw fail('CV_REQUIRED', 422, 'Please upload your CV before submitting');
      try {
        await tx.query(
          `UPDATE job_applications SET submitted_at=now(), upload_token_hash=NULL, upload_expires_at=NULL, updated_at=now()
            WHERE id=$1`,
          [applicationId],
        );
      } catch (e) {
        if (isUnique(e, 'job_applications_once_idx'))
          throw fail(
            'ALREADY_APPLIED',
            409,
            'You have already applied for this job with this e-mail address',
          );
        throw e;
      }
      await this.event(tx, tenantId, applicationId, null, 'received', 'Applied online', null);
      await this.audit.record(tx, {
        module: 'hr',
        action: 'application_received',
        entityType: 'job_application',
        entityId: applicationId,
        summary: `${app.full_name} applied for ${app.title}`,
      });
      // tell the people who handle recruitment
      for (const s of await membersWithPermission(tx, 'hr:recruitment:read'))
        await this.notify.create(tx, tenantId, {
          userId: s.userId,
          email: s.email,
          category: 'reminders',
          title: `New application: ${app.full_name}`,
          body: `For ${app.title}.`,
          link: `/hr/recruitment/applications/${applicationId}`,
        });
      return { app, company: await this.companyName(tx) };
    });
    await this.tellApplicant(
      tenantId,
      out.app.email,
      `Application received: ${out.app.title} at ${out.company}`,
      `Dear ${out.app.full_name},\n\nThank you for applying for ${out.app.title} at ${out.company}. We have received your application and will be in touch if you are shortlisted.\n\n${out.company}`,
    );
    return { submitted: true };
  }
}

const modeText = (m: string) =>
  m === 'in_person' ? 'In person' : m === 'phone' ? 'By phone' : 'By video call';
const whenText = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    timeZone: 'Africa/Lagos',
    dateStyle: 'full',
    timeStyle: 'short',
  });

function statusEmail(
  name: string,
  job: string,
  company: string,
  status: ApplicationStatus,
  note?: string,
): string {
  const body: Partial<Record<ApplicationStatus, string>> = {
    under_review: 'Your application is now being reviewed.',
    shortlisted: 'Good news: you have been shortlisted. We will contact you about the next step.',
    interview_completed: 'Thank you for attending the interview. We will let you know the outcome.',
    offer_extended:
      'We are pleased to offer you the position. We will send you the details of the offer.',
    rejected:
      'Thank you for your interest. After careful consideration, we will not be taking your application further at this time.',
    withdrawn: 'Your application has been withdrawn as requested.',
  };
  return `Dear ${name},\n\n${body[status] ?? `Your application status is now: ${STATUS_LABEL[status]}.`}${
    note ? `\n\n${note}` : ''
  }\n\nRegarding: ${job}\n\n${company}`;
}
