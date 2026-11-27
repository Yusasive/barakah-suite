import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  appraisalActionSchema,
  appraisalCycleSchema,
  appraisalTemplateSchema,
  APPLICATION_STATUSES,
  applicationFileSchema,
  applicationNoteSchema,
  applicationStatusSchema,
  clockActionSchema,
  hireApplicantSchema,
  improvementPlanSchema,
  interviewFeedbackSchema,
  interviewSchema,
  jobOpeningSchema,
  kpiProgressSchema,
  kpiSchema,
  leaveDecisionSchema,
  leaveRequestSchema,
  managerAppraisalSchema,
  publicApplicationSchema,
  ratingBandsSchema,
  recommendationDecisionSchema,
  recommendationSchema,
  reviewerSchema,
  selfAppraisalSchema,
  updateCycleSchema,
  updateInterviewSchema,
  updateJobOpeningSchema,
  updateKpiSchema,
  updatePlanSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { Public } from '../common/public.decorator.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { PerformanceService } from './performance.service.js';
import { RecruitmentService } from './recruitment.service.js';
import { HrService } from './hr.service.js';
import { SelfService } from './self.service.js';

const uuid = new ParseUUIDPipe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const v = <T extends z.ZodTypeAny>(s: T) => new ZodValidationPipe(s);

// ======================================================================================================== My HR

const selfLeave = leaveRequestSchema.innerType().omit({ employeeId: true }).strict();
const rangeQuery = z.object({ from: date.optional(), to: date.optional() }).strict();

/** Self-service: every member's own HR. Needs only the self-service permission; everything is limited to the person. */
@Controller('hr/me')
@RequireModule('hr')
export class SelfController {
  constructor(
    @Inject(SelfService) private readonly self: SelfService,
    @Inject(HrService) private readonly hr: HrService,
    @Inject(PerformanceService) private readonly perf: PerformanceService,
    @Inject(RecruitmentService) private readonly rec: RecruitmentService,
  ) {}

  @Get()
  @RequirePermission('hr:self:read')
  me() {
    return this.self.me(actor());
  }

  @Get('leave-requests')
  @RequirePermission('hr:self:read')
  leave() {
    return this.self.leaveRequests(actor());
  }

  @Post('leave-requests')
  @RequirePermission('hr:self:create')
  requestLeave(@Body(v(selfLeave)) b: z.infer<typeof selfLeave>) {
    if (b.endDate < b.startDate)
      throw new DomainError('BAD_DATES', 422, 'End date must be on or after start date');
    return this.self.requestLeave(actor(), b);
  }

  /** Leave requests from the people who report to me, for my decision as their line manager. */
  @Get('team/leave-requests')
  @RequirePermission('hr:self:read')
  teamLeave() {
    return this.hr.teamLeave(actor());
  }

  @Post('team/leave-requests/:id/approve')
  @HttpCode(200)
  @RequirePermission('hr:self:read')
  approveTeamLeave(
    @Param('id', uuid) id: string,
    @Body(v(leaveDecisionSchema)) b: z.infer<typeof leaveDecisionSchema>,
  ) {
    return this.hr.managerDecide(actor(), id, 'approve', b.note);
  }

  @Post('team/leave-requests/:id/reject')
  @HttpCode(200)
  @RequirePermission('hr:self:read')
  rejectTeamLeave(
    @Param('id', uuid) id: string,
    @Body(v(leaveDecisionSchema)) b: z.infer<typeof leaveDecisionSchema>,
  ) {
    return this.hr.managerDecide(actor(), id, 'reject', b.note);
  }

  @Get('attendance')
  @RequirePermission('hr:self:read')
  attendance(@Query(v(rangeQuery)) q: z.infer<typeof rangeQuery>) {
    return this.self.attendance(actor(), q);
  }

  @Post('clock-in')
  @RequirePermission('hr:self:create')
  clockIn(@Body(v(clockActionSchema)) b: z.infer<typeof clockActionSchema>) {
    return this.self.clockIn(actor(), b.note);
  }

  @Post('clock-out')
  @HttpCode(200)
  @RequirePermission('hr:self:create')
  clockOut(@Body(v(clockActionSchema)) b: z.infer<typeof clockActionSchema>) {
    return this.self.clockOut(actor(), b.note);
  }

  @Get('appraisals')
  @RequirePermission('hr:self:read')
  appraisals() {
    return this.perf.mine(actor());
  }

  @Get('team')
  @RequirePermission('hr:self:read')
  team() {
    return this.perf.team(actor());
  }

  @Get('kpis')
  @RequirePermission('hr:self:read')
  async kpis() {
    const a = actor();
    return this.perf.listKpis(a.tenantId, { employeeId: await this.self.employeeId(a) });
  }

  @Post('kpis/:id/progress')
  @HttpCode(200)
  @RequirePermission('hr:self:create')
  progress(
    @Param('id', uuid) id: string,
    @Body(v(kpiProgressSchema)) b: z.infer<typeof kpiProgressSchema>,
  ) {
    return this.perf.recordProgress(actor(), id, b);
  }

  @Get('plans')
  @RequirePermission('hr:self:read')
  plans() {
    return this.perf.listPlans(actor(), { mine: true });
  }

  @Get('interviews')
  @RequirePermission('hr:self:read')
  interviews() {
    const a = actor();
    return this.rec.myInterviews(a.tenantId, a.userId);
  }

  @Post('interviews/:id/feedback')
  @HttpCode(200)
  @RequirePermission('hr:self:create')
  feedback(
    @Param('id', uuid) id: string,
    @Body(v(interviewFeedbackSchema)) b: z.infer<typeof interviewFeedbackSchema>,
  ) {
    const a = actor();
    return this.rec.submitFeedback(a.tenantId, a.userId, id, b);
  }
}

// ================================================================================================== recruitment

const jobQuery = z
  .object({
    status: z.enum(['draft', 'open', 'closed']).optional(),
    search: z.string().max(100).optional(),
  })
  .strict();
const appQuery = z
  .object({
    jobId: z.string().uuid().optional(),
    status: z.enum(APPLICATION_STATUSES).optional(),
    search: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  })
  .strict();

@Controller('hr/recruitment')
@RequireModule('hr')
export class RecruitmentController {
  constructor(@Inject(RecruitmentService) private readonly rec: RecruitmentService) {}

  @Get('dashboard')
  @RequirePermission('hr:recruitment:read')
  dashboard() {
    return this.rec.dashboard(actor().tenantId);
  }

  @Get('team')
  @RequirePermission('hr:recruitment:read')
  team() {
    return this.rec.team(actor().tenantId);
  }

  @Get('jobs')
  @RequirePermission('hr:recruitment:read')
  jobs(@Query(v(jobQuery)) q: z.infer<typeof jobQuery>) {
    return this.rec.listJobs(actor().tenantId, q);
  }

  @Get('jobs/:id')
  @RequirePermission('hr:recruitment:read')
  job(@Param('id', uuid) id: string) {
    return this.rec.getJob(actor().tenantId, id);
  }

  @Post('jobs')
  @RequirePermission('hr:recruitment:create')
  createJob(@Body(v(jobOpeningSchema)) b: z.infer<typeof jobOpeningSchema>) {
    return this.rec.createJob(actor(), b);
  }

  @Patch('jobs/:id')
  @RequirePermission('hr:recruitment:edit')
  updateJob(
    @Param('id', uuid) id: string,
    @Body(v(updateJobOpeningSchema)) b: z.infer<typeof updateJobOpeningSchema>,
  ) {
    return this.rec.updateJob(actor(), id, b);
  }

  @Delete('jobs/:id')
  @HttpCode(204)
  @RequirePermission('hr:recruitment:delete')
  async deleteJob(@Param('id', uuid) id: string) {
    await this.rec.deleteJob(actor(), id);
  }

  @Get('applications')
  @RequirePermission('hr:recruitment:read')
  applications(@Query(v(appQuery)) q: z.infer<typeof appQuery>) {
    return this.rec.listApplications(actor().tenantId, q);
  }

  @Get('applications/:id')
  @RequirePermission('hr:recruitment:read')
  application(@Param('id', uuid) id: string) {
    return this.rec.getApplication(actor().tenantId, id);
  }

  @Post('applications/:id/status')
  @HttpCode(200)
  @RequirePermission('hr:recruitment:edit')
  status(
    @Param('id', uuid) id: string,
    @Body(v(applicationStatusSchema)) b: z.infer<typeof applicationStatusSchema>,
  ) {
    return this.rec.setStatus(actor(), id, b);
  }

  @Patch('applications/:id')
  @RequirePermission('hr:recruitment:edit')
  notes(
    @Param('id', uuid) id: string,
    @Body(v(applicationNoteSchema)) b: z.infer<typeof applicationNoteSchema>,
  ) {
    return this.rec.updateNotes(actor(), id, b);
  }

  @Post('applications/:id/interviews')
  @RequirePermission('hr:recruitment:edit')
  interview(
    @Param('id', uuid) id: string,
    @Body(v(interviewSchema)) b: z.infer<typeof interviewSchema>,
  ) {
    return this.rec.scheduleInterview(actor(), id, b);
  }

  @Patch('interviews/:id')
  @RequirePermission('hr:recruitment:edit')
  updateInterview(
    @Param('id', uuid) id: string,
    @Body(v(updateInterviewSchema)) b: z.infer<typeof updateInterviewSchema>,
  ) {
    return this.rec.updateInterview(actor(), id, b);
  }

  /** Hiring is the decision, so it takes the approve permission. */
  @Post('applications/:id/hire')
  @RequirePermission('hr:recruitment:approve', 'hr:employee:create')
  hire(
    @Param('id', uuid) id: string,
    @Body(v(hireApplicantSchema)) b: z.infer<typeof hireApplicantSchema>,
  ) {
    return this.rec.hire(actor(), id, b);
  }
}

/** The page applicants open from a shared link. No account: the link is the vacancy, and each application gets its own key. */
@Controller('public/careers')
export class PublicCareersController {
  constructor(@Inject(RecruitmentService) private readonly rec: RecruitmentService) {}

  @Get(':token')
  @Public()
  @RateLimit({ name: 'careers-view', limit: 120, windowSeconds: 60, by: 'ip' })
  job(@Param('token') token: string) {
    return this.rec.publicJob(token);
  }

  @Post(':token/applications')
  @Public()
  @RateLimit({ name: 'careers-apply', limit: 10, windowSeconds: 3600, by: 'ip' })
  start(
    @Param('token') token: string,
    @Body(v(publicApplicationSchema)) b: z.infer<typeof publicApplicationSchema>,
  ) {
    return this.rec.startApplication(token, b);
  }

  @Post(':token/applications/:id/files')
  @Public()
  @RateLimit({ name: 'careers-upload', limit: 40, windowSeconds: 3600, by: 'ip' })
  file(
    @Param('token') token: string,
    @Param('id', uuid) id: string,
    @Headers('x-upload-key') key: string | undefined,
    @Body(v(applicationFileSchema)) b: z.infer<typeof applicationFileSchema>,
  ) {
    return this.rec.uploadFile(token, id, key ?? '', b);
  }

  @Post(':token/applications/:id/submit')
  @HttpCode(200)
  @Public()
  @RateLimit({ name: 'careers-submit', limit: 20, windowSeconds: 3600, by: 'ip' })
  submit(
    @Param('token') token: string,
    @Param('id', uuid) id: string,
    @Headers('x-upload-key') key: string | undefined,
  ) {
    return this.rec.submitApplication(token, id, key ?? '');
  }
}

// ================================================================================================== performance

const appraisalQuery = z
  .object({
    cycleId: z.string().uuid().optional(),
    departmentId: z.string().uuid().optional(),
    branchId: z.string().uuid().optional(),
    stage: z
      .enum([
        'self_review',
        'manager_review',
        'hr_review',
        'final_approval',
        'acknowledgement',
        'completed',
      ])
      .optional(),
    rating: z.string().max(60).optional(),
    employeeId: z.string().uuid().optional(),
    overdue: z.enum(['true', 'false']).optional(),
  })
  .strict();
const reportQuery = appraisalQuery
  .omit({ stage: true, overdue: true })
  .extend({ format: z.enum(['json', 'xlsx', 'pdf']).optional() })
  .strict();
const kpiQuery = z
  .object({
    employeeId: z.string().uuid().optional(),
    cycleId: z.string().uuid().optional(),
    departmentId: z.string().uuid().optional(),
  })
  .strict();
const planQuery = z
  .object({
    employeeId: z.string().uuid().optional(),
    status: z.enum(['open', 'in_progress', 'completed', 'cancelled']).optional(),
  })
  .strict();
const recQuery = z
  .object({
    status: z.enum(['proposed', 'approved', 'rejected']).optional(),
    employeeId: z.string().uuid().optional(),
  })
  .strict();

@Controller('hr/performance')
@RequireModule('hr')
export class PerformanceController {
  constructor(
    @Inject(PerformanceService) private readonly perf: PerformanceService,
    @Inject(RecruitmentService) private readonly rec: RecruitmentService,
  ) {}

  /** People to choose as reviewers, final approvers and plan supervisors. HR, or a manager setting up a plan. */
  @Get('team')
  @RequirePermission('hr:self:read')
  team() {
    return this.rec.team(actor().tenantId);
  }

  @Get('dashboard')
  @RequirePermission('hr:appraisal:read')
  dashboard(
    @Query(v(appraisalQuery.pick({ cycleId: true, departmentId: true, branchId: true }).strict()))
    q: {
      cycleId?: string;
      departmentId?: string;
      branchId?: string;
    },
  ) {
    return this.perf.dashboard(actor().tenantId, q);
  }

  @Get('report')
  @RequirePermission('hr:appraisal:read')
  async report(
    @Query(v(reportQuery)) q: z.infer<typeof reportQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const { format, ...filters } = q;
    if (format === 'xlsx' || format === 'pdf') {
      if (!a.permissions.has('hr:appraisal:export'))
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      const out = (await this.perf.report(a.tenantId, filters, format)) as {
        file: { buf: Buffer; mime: string; ext: string };
      };
      res.setHeader('Content-Type', out.file.mime);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="appraisal-report.${out.file.ext}"`,
      );
      res.end(out.file.buf);
      return;
    }
    return this.perf.report(a.tenantId, filters);
  }

  @Get('bands')
  @RequirePermission('hr:self:read')
  bands() {
    return this.perf.bands(actor().tenantId);
  }

  @Put('bands')
  @RequirePermission('hr:appraisal:edit')
  setBands(@Body(v(ratingBandsSchema)) b: z.infer<typeof ratingBandsSchema>) {
    return this.perf.setBands(actor(), b);
  }

  @Get('templates')
  @RequirePermission('hr:appraisal:read')
  templates() {
    return this.perf.listTemplates(actor().tenantId);
  }

  @Post('templates')
  @RequirePermission('hr:appraisal:create')
  createTemplate(@Body(v(appraisalTemplateSchema)) b: z.infer<typeof appraisalTemplateSchema>) {
    return this.perf.saveTemplate(actor(), null, b);
  }

  @Put('templates/:id')
  @RequirePermission('hr:appraisal:edit')
  updateTemplate(
    @Param('id', uuid) id: string,
    @Body(v(appraisalTemplateSchema)) b: z.infer<typeof appraisalTemplateSchema>,
  ) {
    return this.perf.saveTemplate(actor(), id, b);
  }

  @Get('cycles')
  @RequirePermission('hr:appraisal:read')
  cycles() {
    return this.perf.listCycles(actor().tenantId);
  }

  @Post('cycles')
  @RequirePermission('hr:appraisal:create')
  createCycle(@Body(v(appraisalCycleSchema)) b: z.infer<typeof appraisalCycleSchema>) {
    return this.perf.createCycle(actor(), b);
  }

  @Patch('cycles/:id')
  @RequirePermission('hr:appraisal:edit')
  updateCycle(
    @Param('id', uuid) id: string,
    @Body(v(updateCycleSchema)) b: z.infer<typeof updateCycleSchema>,
  ) {
    return this.perf.updateCycle(actor(), id, b);
  }

  @Get('kpis')
  @RequirePermission('hr:appraisal:read')
  kpis(@Query(v(kpiQuery)) q: z.infer<typeof kpiQuery>) {
    return this.perf.listKpis(actor().tenantId, q);
  }

  /** HR, or a line manager for the people who report to them (checked in the service). */
  @Post('kpis')
  @RequirePermission('hr:self:read')
  createKpi(@Body(v(kpiSchema)) b: z.infer<typeof kpiSchema>) {
    return this.perf.createKpi(actor(), b);
  }

  @Patch('kpis/:id')
  @RequirePermission('hr:self:read')
  updateKpi(
    @Param('id', uuid) id: string,
    @Body(v(updateKpiSchema)) b: z.infer<typeof updateKpiSchema>,
  ) {
    return this.perf.updateKpi(actor(), id, b);
  }

  @Delete('kpis/:id')
  @HttpCode(204)
  @RequirePermission('hr:appraisal:delete')
  async deleteKpi(@Param('id', uuid) id: string) {
    await this.perf.deleteKpi(actor(), id);
  }

  @Get('appraisals')
  @RequirePermission('hr:appraisal:read')
  appraisals(@Query(v(appraisalQuery)) q: z.infer<typeof appraisalQuery>) {
    return this.perf.listAppraisals(actor().tenantId, { ...q, overdue: q.overdue === 'true' });
  }

  /** The employee, their reviewer, the final approver or HR: the service decides what each sees. */
  @Get('appraisals/:id')
  @RequirePermission('hr:self:read')
  appraisal(@Param('id', uuid) id: string) {
    return this.perf.getAppraisal(actor(), id);
  }

  @Put('appraisals/:id/self')
  @RequirePermission('hr:self:create')
  saveSelf(
    @Param('id', uuid) id: string,
    @Body(v(selfAppraisalSchema)) b: z.infer<typeof selfAppraisalSchema>,
  ) {
    return this.perf.saveSelf(actor(), id, b);
  }

  @Put('appraisals/:id/manager')
  @RequirePermission('hr:self:read')
  saveManager(
    @Param('id', uuid) id: string,
    @Body(v(managerAppraisalSchema)) b: z.infer<typeof managerAppraisalSchema>,
  ) {
    return this.perf.saveManager(actor(), id, b);
  }

  @Post('appraisals/:id/actions')
  @HttpCode(200)
  @RequirePermission('hr:self:read')
  act(
    @Param('id', uuid) id: string,
    @Body(v(appraisalActionSchema)) b: z.infer<typeof appraisalActionSchema>,
  ) {
    return this.perf.act(actor(), id, b);
  }

  @Put('appraisals/:id/reviewer')
  @RequirePermission('hr:appraisal:edit')
  reviewer(
    @Param('id', uuid) id: string,
    @Body(v(reviewerSchema)) b: z.infer<typeof reviewerSchema>,
  ) {
    return this.perf.setReviewer(actor(), id, b.reviewerUserId);
  }

  @Get('plans')
  @RequirePermission('hr:self:read')
  plans(@Query(v(planQuery)) q: z.infer<typeof planQuery>) {
    return this.perf.listPlans(actor(), q);
  }

  @Post('plans')
  @RequirePermission('hr:self:read')
  createPlan(@Body(v(improvementPlanSchema)) b: z.infer<typeof improvementPlanSchema>) {
    return this.perf.createPlan(actor(), b);
  }

  @Patch('plans/:id')
  @RequirePermission('hr:self:read')
  updatePlan(
    @Param('id', uuid) id: string,
    @Body(v(updatePlanSchema)) b: z.infer<typeof updatePlanSchema>,
  ) {
    return this.perf.updatePlan(actor(), id, b);
  }

  @Get('recommendations')
  @RequirePermission('hr:appraisal:read')
  recommendations(@Query(v(recQuery)) q: z.infer<typeof recQuery>) {
    return this.perf.listRecommendations(actor().tenantId, q);
  }

  @Post('recommendations')
  @RequirePermission('hr:self:read')
  recommend(@Body(v(recommendationSchema)) b: z.infer<typeof recommendationSchema>) {
    return this.perf.recommend(actor(), b);
  }

  @Post('recommendations/:id/decision')
  @HttpCode(200)
  @RequirePermission('hr:appraisal:approve')
  decide(
    @Param('id', uuid) id: string,
    @Body(v(recommendationDecisionSchema)) b: z.infer<typeof recommendationDecisionSchema>,
  ) {
    return this.perf.decide(actor(), id, b);
  }
}
