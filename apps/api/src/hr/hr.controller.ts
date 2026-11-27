import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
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
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { HrReportsService } from './hr-reports.service.js';
import { HrService } from './hr.service.js';

const uuid = new ParseUUIDPipe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const page = {
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
};

const employeeQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
    departmentId: z.string().uuid().optional(),
    status: z.enum(['onboarding', 'active', 'on_leave', 'suspended', 'exited']).optional(),
    employmentType: z.enum(['full_time', 'part_time', 'contract']).optional(),
    ...page,
  })
  .strict();

const leaveQuery = z
  .object({
    employeeId: z.string().uuid().optional(),
    status: z.enum(['draft', 'pending', 'approved', 'rejected', 'cancelled']).optional(),
    from: date.optional(),
    to: date.optional(),
  })
  .strict();

const attendanceQuery = z
  .object({
    employeeId: z.string().uuid().optional(),
    from: date.optional(),
    to: date.optional(),
    status: z.enum(['present', 'late', 'absent', 'half_day', 'on_leave']).optional(),
  })
  .strict();

const formatQuery = z.object({ format: z.enum(['json', 'xlsx', 'pdf']).optional() }).strict();
const yearQuery = z
  .object({ year: z.coerce.number().int().min(2000).max(2100).optional() })
  .strict();
const rangeFormatQuery = z
  .object({
    from: date.optional(),
    to: date.optional(),
    format: z.enum(['json', 'xlsx', 'pdf']).optional(),
  })
  .strict();

const announcementCategory = z.enum(['announcement', 'memo', 'policy', 'event']);
const announcementAudience = z.enum(['all', 'department', 'employee']);
const announcementQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
    category: announcementCategory.optional(),
    audience: announcementAudience.optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();
const createAnnouncementBody = z
  .object({
    title: z.string().trim().min(1, 'Enter a title').max(200),
    body: z.string().trim().min(1, 'Enter the announcement details').max(10000),
    category: announcementCategory.optional(),
    audience: announcementAudience.optional(),
    departmentId: z.string().uuid().nullable().optional(),
    employeeId: z.string().uuid().nullable().optional(),
    pinned: z.boolean().optional(),
  })
  .strict();
const updateAnnouncementBody = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    body: z.string().trim().min(1).max(10000).optional(),
    category: announcementCategory.optional(),
    pinned: z.boolean().optional(),
  })
  .strict();

@Controller('hr')
@RequireModule('hr')
export class HrController {
  constructor(
    @Inject(HrService) private readonly hr: HrService,
    @Inject(HrReportsService) private readonly reports: HrReportsService,
  ) {}

  // ---------------------------------------------------------------- departments

  @Get('departments')
  @RequirePermission('hr:employee:read')
  listDepartments() {
    return this.hr.listDepartments(actor().tenantId);
  }

  @Post('departments')
  @RequirePermission('hr:employee:create')
  createDepartment(
    @Body(new ZodValidationPipe(departmentSchema)) body: z.infer<typeof departmentSchema>,
  ) {
    return this.hr.createDepartment(actor(), body);
  }

  @Patch('departments/:id')
  @RequirePermission('hr:employee:edit')
  updateDepartment(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateDepartmentSchema))
    body: z.infer<typeof updateDepartmentSchema>,
  ) {
    return this.hr.updateDepartment(actor(), id, body);
  }

  // ---------------------------------------------------------------- designations

  @Get('designations')
  @RequirePermission('hr:employee:read')
  listDesignations() {
    return this.hr.listDesignations(actor().tenantId);
  }

  @Post('designations')
  @RequirePermission('hr:employee:create')
  createDesignation(
    @Body(new ZodValidationPipe(designationSchema)) body: z.infer<typeof designationSchema>,
  ) {
    return this.hr.createDesignation(actor(), body);
  }

  @Patch('designations/:id')
  @RequirePermission('hr:employee:edit')
  updateDesignation(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateDesignationSchema))
    body: z.infer<typeof updateDesignationSchema>,
  ) {
    return this.hr.updateDesignation(actor(), id, body);
  }

  // ---------------------------------------------------------------- shifts

  @Get('shifts')
  @RequirePermission('hr:attendance:read')
  listShifts() {
    return this.hr.listShifts(actor().tenantId);
  }

  @Post('shifts')
  @RequirePermission('hr:attendance:create')
  createShift(@Body(new ZodValidationPipe(shiftSchema)) body: z.infer<typeof shiftSchema>) {
    return this.hr.createShift(actor(), body);
  }

  @Patch('shifts/:id')
  @RequirePermission('hr:attendance:edit')
  updateShift(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateShiftSchema)) body: z.infer<typeof updateShiftSchema>,
  ) {
    return this.hr.updateShift(actor(), id, body);
  }

  // ---------------------------------------------------------------- employees

  @Get('employees')
  @RequirePermission('hr:employee:read')
  listEmployees(@Query(new ZodValidationPipe(employeeQuery)) q: z.infer<typeof employeeQuery>) {
    const a = actor();
    return this.hr.listEmployees(a.tenantId, q, a.branchScope);
  }

  @Get('employees/export')
  @RequirePermission('hr:employee:export')
  async exportEmployees(@Res() res: Response) {
    const csv = await this.hr.exportEmployeesCsv(actor());
    res
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      .setHeader('Content-Disposition', 'attachment; filename="employees.csv"')
      .send(csv);
  }

  @Get('employees/:id')
  @RequirePermission('hr:employee:read')
  getEmployee(@Param('id', uuid) id: string) {
    const a = actor();
    return this.hr.getEmployee(a.tenantId, id, a.branchScope);
  }

  @Get('employees/:id/leave-balances')
  @RequirePermission('hr:leave:read')
  employeeLeaveBalances(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(yearQuery)) q: z.infer<typeof yearQuery>,
  ) {
    const a = actor();
    return this.hr.employeeLeaveBalances(a.tenantId, id, q.year, a.branchScope);
  }

  @Post('employees')
  @RequirePermission('hr:employee:create')
  createEmployee(
    @Body(new ZodValidationPipe(employeeSchema)) body: z.infer<typeof employeeSchema>,
  ) {
    return this.hr.createEmployee(actor(), body);
  }

  @Patch('employees/:id')
  @RequirePermission('hr:employee:edit')
  updateEmployee(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateEmployeeSchema)) body: z.infer<typeof updateEmployeeSchema>,
  ) {
    return this.hr.updateEmployee(actor(), id, body);
  }

  @Post('employees/import')
  @HttpCode(200)
  @RequirePermission('hr:employee:create')
  importEmployees(
    @Body(new ZodValidationPipe(hrImportSchema)) body: z.infer<typeof hrImportSchema>,
  ) {
    return this.hr.importEmployeesCsv(actor(), body);
  }

  // ---------------------------------------------------------------- leave types & requests

  @Get('leave-types')
  @RequirePermission('hr:leave:read')
  listLeaveTypes() {
    return this.hr.listLeaveTypes(actor().tenantId);
  }

  @Post('leave-types')
  @RequirePermission('hr:leave:create')
  createLeaveType(
    @Body(new ZodValidationPipe(leaveTypeSchema)) body: z.infer<typeof leaveTypeSchema>,
  ) {
    return this.hr.createLeaveType(actor(), body);
  }

  @Patch('leave-types/:id')
  @RequirePermission('hr:leave:edit')
  updateLeaveType(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateLeaveTypeSchema)) body: z.infer<typeof updateLeaveTypeSchema>,
  ) {
    return this.hr.updateLeaveType(actor(), id, body);
  }

  @Get('leave-requests')
  @RequirePermission('hr:leave:read')
  listLeaveRequests(@Query(new ZodValidationPipe(leaveQuery)) q: z.infer<typeof leaveQuery>) {
    const a = actor();
    return this.hr.listLeaveRequests(a.tenantId, q, a.branchScope);
  }

  @Post('leave-requests')
  @RequirePermission('hr:leave:create')
  createLeaveRequest(
    @Body(new ZodValidationPipe(leaveRequestSchema)) body: z.infer<typeof leaveRequestSchema>,
  ) {
    return this.hr.createLeaveRequest(actor(), body);
  }

  @Post('leave-requests/:id/approve')
  @HttpCode(200)
  @RequirePermission('hr:leave:approve')
  approveLeaveRequest(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(leaveDecisionSchema)) body: z.infer<typeof leaveDecisionSchema>,
  ) {
    return this.hr.approveLeaveRequest(actor(), id, body);
  }

  @Post('leave-requests/:id/reject')
  @HttpCode(200)
  @RequirePermission('hr:leave:approve')
  rejectLeaveRequest(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(leaveDecisionSchema)) body: z.infer<typeof leaveDecisionSchema>,
  ) {
    return this.hr.rejectLeaveRequest(actor(), id, body);
  }

  // ---------------------------------------------------------------- attendance

  @Get('attendance')
  @RequirePermission('hr:attendance:read')
  listAttendance(
    @Query(new ZodValidationPipe(attendanceQuery)) q: z.infer<typeof attendanceQuery>,
  ) {
    const a = actor();
    return this.hr.listAttendance(a.tenantId, q, a.branchScope);
  }

  @Post('attendance/import')
  @HttpCode(200)
  @RequirePermission('hr:attendance:create')
  importAttendance(
    @Body(new ZodValidationPipe(hrImportSchema)) body: z.infer<typeof hrImportSchema>,
  ) {
    return this.hr.importAttendanceCsv(actor(), body);
  }

  @Post('attendance')
  @RequirePermission('hr:attendance:create')
  recordAttendance(
    @Body(new ZodValidationPipe(attendanceSchema)) body: z.infer<typeof attendanceSchema>,
  ) {
    return this.hr.recordAttendance(actor(), body);
  }

  @Post('attendance/clock-in')
  @RequirePermission('hr:attendance:create')
  clockIn(@Body(new ZodValidationPipe(clockActionSchema)) body: z.infer<typeof clockActionSchema>) {
    return this.hr.clockIn(actor(), body);
  }

  @Post('attendance/clock-out')
  @HttpCode(200)
  @RequirePermission('hr:attendance:create')
  clockOut(
    @Body(new ZodValidationPipe(clockActionSchema)) body: z.infer<typeof clockActionSchema>,
  ) {
    return this.hr.clockOut(actor(), body);
  }

  // ---------------------------------------------------------------- reports

  @Get('reports/headcount')
  @RequirePermission('hr:employee:read')
  async headcount(
    @Query(new ZodValidationPipe(formatQuery)) q: z.infer<typeof formatQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    if (q.format === 'xlsx' || q.format === 'pdf') {
      if (!a.permissions.has('hr:employee:export')) {
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      }
      const out = await this.reports.exportHeadcount(a.tenantId, q.format, a.branchScope);
      res.setHeader('Content-Type', out.mime);
      res.setHeader('Content-Disposition', `attachment; filename="hr-headcount.${out.ext}"`);
      res.end(out.buf);
      return;
    }
    return this.reports.headcount(a.tenantId, a.branchScope);
  }

  @Get('reports/leave-balances')
  @RequirePermission('hr:leave:read')
  leaveBalances(@Query(new ZodValidationPipe(yearQuery)) q: z.infer<typeof yearQuery>) {
    const a = actor();
    return this.reports.leaveBalances(a.tenantId, q.year, a.branchScope);
  }

  @Get('reports/attendance-summary')
  @RequirePermission('hr:attendance:read')
  async attendanceSummary(
    @Query(new ZodValidationPipe(rangeFormatQuery)) q: z.infer<typeof rangeFormatQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    if (q.format === 'xlsx' || q.format === 'pdf') {
      if (!a.permissions.has('hr:attendance:export')) {
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      }
      const out = await this.reports.exportAttendanceSummary(
        a.tenantId,
        q,
        q.format,
        a.branchScope,
      );
      res.setHeader('Content-Type', out.mime);
      res.setHeader('Content-Disposition', `attachment; filename="hr-attendance.${out.ext}"`);
      res.end(out.buf);
      return;
    }
    return this.reports.attendanceSummary(a.tenantId, q, a.branchScope);
  }

  // ---------------------------------------------------------------- announcements & memos

  @Get('me/announcements')
  @RequirePermission('hr:self:read')
  myAnnouncements() {
    return this.hr.myAnnouncements(actor());
  }

  @Get('announcements')
  @RequirePermission('hr:employee:read')
  listAnnouncements(
    @Query(new ZodValidationPipe(announcementQuery)) q: z.infer<typeof announcementQuery>,
  ) {
    return this.hr.listAnnouncements(actor().tenantId, q);
  }

  @Post('announcements')
  @RequirePermission('hr:employee:create')
  createAnnouncement(
    @Body(new ZodValidationPipe(createAnnouncementBody)) b: z.infer<typeof createAnnouncementBody>,
  ) {
    return this.hr.createAnnouncement(actor(), b);
  }

  @Patch('announcements/:id')
  @HttpCode(200)
  @RequirePermission('hr:employee:edit')
  updateAnnouncement(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateAnnouncementBody)) b: z.infer<typeof updateAnnouncementBody>,
  ) {
    return this.hr.updateAnnouncement(actor(), id, b);
  }

  @Delete('announcements/:id')
  @HttpCode(200)
  @RequirePermission('hr:employee:edit')
  deleteAnnouncement(@Param('id', uuid) id: string) {
    return this.hr.deleteAnnouncement(actor(), id);
  }
}
