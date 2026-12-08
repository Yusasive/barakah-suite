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
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  createPayrollRunSchema,
  payPayrollRunSchema,
  payrollAdjustmentSchema,
  payrollDecisionSchema,
  salaryAssignmentSchema,
  salaryComponentSchema,
  salaryStructureSchema,
  employeeRentSchema,
  statutoryActiveSchema,
  statutoryTableSchema,
  updateSalaryComponentSchema,
  updateSalaryStructureSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { ExportService } from '../reports/export.service.js';
import type { BankCsvFormat } from './payroll.logic.js';
import { PayrollReportsService } from './payroll-reports.service.js';
import { PayrollService } from './payroll.service.js';

const uuid = new ParseUUIDPipe();
const parse = <T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> =>
  new ZodValidationPipe(schema).transform(value) as z.infer<T>;

const emailPayslipsBody = z
  .object({
    itemIds: z.array(z.string().uuid()).min(1).max(500).optional(),
    onlyUnsent: z.boolean().optional(),
  })
  .strict()
  .default({});

@Controller('payroll')
@RequireModule('payroll')
export class PayrollController {
  constructor(
    @Inject(PayrollService) private readonly svc: PayrollService,
    @Inject(PayrollReportsService) private readonly reports: PayrollReportsService,
    @Inject(ExportService) private readonly exp: ExportService,
  ) {}

  // ---------------------------------------------------------------- components (PAY-001)

  @Get('components')
  @RequirePermission('payroll:setup:read')
  listComponents() {
    return this.svc.listComponents(actor().tenantId);
  }

  @Post('components')
  @RequirePermission('payroll:setup:create')
  createComponent(@Body() body: unknown) {
    return this.svc.createComponent(actor(), parse(salaryComponentSchema, body));
  }

  @Patch('components/:id')
  @RequirePermission('payroll:setup:edit')
  updateComponent(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.svc.updateComponent(actor(), id, parse(updateSalaryComponentSchema, body));
  }

  // ---------------------------------------------------------------- structures (PAY-002)

  @Get('structures')
  @RequirePermission('payroll:setup:read')
  listStructures() {
    return this.svc.listStructures(actor().tenantId);
  }

  @Post('structures')
  @RequirePermission('payroll:setup:create')
  createStructure(@Body() body: unknown) {
    return this.svc.createStructure(actor(), parse(salaryStructureSchema, body));
  }

  @Patch('structures/:id')
  @RequirePermission('payroll:setup:edit')
  updateStructure(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.svc.updateStructure(actor(), id, parse(updateSalaryStructureSchema, body));
  }

  // ---------------------------------------------------------------- assignments (PAY-002)

  @Get('assignments')
  @RequirePermission('payroll:setup:read')
  listAssignments(@Query('employeeId') employeeId?: string) {
    const a = actor();
    return this.svc.listAssignments(a.tenantId, employeeId || undefined, a.branchScope);
  }

  @Post('assignments')
  @RequirePermission('payroll:setup:create')
  createAssignment(@Body() body: unknown) {
    return this.svc.createAssignment(actor(), parse(salaryAssignmentSchema, body));
  }

  // ---------------------------------------------------------------- statutory tables (PAY-003)

  @Get('statutory-tables')
  @RequirePermission('payroll:setup:read')
  listStatutoryTables() {
    return this.svc.listStatutoryTables(actor().tenantId);
  }

  @Post('statutory-tables')
  @RequirePermission('payroll:setup:create')
  createStatutoryTable(@Body() body: unknown) {
    return this.svc.createStatutoryTable(actor(), parse(statutoryTableSchema, body));
  }

  @Get('employees/:id/rent')
  @RequirePermission('payroll:setup:read')
  employeeRent(@Param('id', uuid) id: string) {
    return this.svc.getEmployeeRent(actor().tenantId, id);
  }

  @Put('employees/:id/rent')
  @RequirePermission('payroll:setup:edit')
  setEmployeeRent(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.svc.setEmployeeRent(actor(), id, parse(employeeRentSchema, body).annualRentKobo);
  }

  @Post('statutory-tables/:id/active')
  @HttpCode(200)
  @RequirePermission('payroll:setup:edit')
  setStatutoryActive(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.svc.setStatutoryActive(actor(), id, parse(statutoryActiveSchema, body).active);
  }

  @Post('statutory-tables/:id/verify')
  @HttpCode(200)
  @RequirePermission('payroll:setup:edit')
  verifyStatutoryTable(@Param('id', uuid) id: string) {
    return this.svc.verifyStatutoryTable(actor(), id);
  }

  // ---------------------------------------------------------------- payroll runs (PAY-004 .. PAY-014)

  @Get('runs')
  @RequirePermission('payroll:run:read')
  listRuns(@Query('status') status?: string, @Query('year') year?: string) {
    const a = actor();
    return this.svc.listRuns(
      a.tenantId,
      { status: status || undefined, year: year ? Number(year) : undefined },
      a.branchScope,
    );
  }

  @Post('runs')
  @RequirePermission('payroll:run:create')
  createRun(@Body() body: unknown) {
    return this.svc.createRun(actor(), parse(createPayrollRunSchema, body));
  }

  @Get('runs/:id')
  @RequirePermission('payroll:run:read')
  getRun(@Param('id', uuid) id: string) {
    return this.svc.getRun(actor(), id);
  }

  @Post('runs/:id/recalculate')
  @HttpCode(200)
  @RequirePermission('payroll:run:edit')
  recalculateRun(@Param('id', uuid) id: string) {
    return this.svc.recalculateRun(actor(), id);
  }

  @Post('runs/:id/adjustments')
  @RequirePermission('payroll:run:edit')
  addAdjustment(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.svc.addAdjustment(actor(), id, parse(payrollAdjustmentSchema, body));
  }

  @Delete('runs/:id/adjustments/:adjustmentId')
  @RequirePermission('payroll:run:edit')
  deleteAdjustment(
    @Param('id', uuid) id: string,
    @Param('adjustmentId', uuid) adjustmentId: string,
  ) {
    return this.svc.deleteAdjustment(actor(), id, adjustmentId);
  }

  @Post('runs/:id/submit')
  @HttpCode(200)
  @RequirePermission('payroll:run:create')
  submitRun(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.svc.submitRun(actor(), id, parse(payrollDecisionSchema, body ?? {}));
  }

  @Post('runs/:id/approve')
  @HttpCode(200)
  @RequirePermission('payroll:run:approve')
  approveRun(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.svc.approveRun(actor(), id, parse(payrollDecisionSchema, body ?? {}));
  }

  @Post('runs/:id/reject')
  @HttpCode(200)
  @RequirePermission('payroll:run:approve')
  rejectRun(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.svc.rejectRun(actor(), id, parse(payrollDecisionSchema, body ?? {}));
  }

  @Post('runs/:id/reopen')
  @HttpCode(200)
  @RequirePermission('payroll:run:create')
  reopenRun(@Param('id', uuid) id: string) {
    return this.svc.reopenRun(actor(), id);
  }

  @Post('runs/:id/cancel')
  @HttpCode(200)
  @RequirePermission('payroll:run:create')
  cancelRun(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.svc.cancelRun(actor(), id, parse(payrollDecisionSchema, body ?? {}));
  }

  @Post('runs/:id/pay')
  @HttpCode(200)
  @RequirePermission('payroll:run:approve')
  payRun(@Param('id', uuid) id: string, @Body() body: unknown) {
    return this.svc.payRun(actor(), id, parse(payPayrollRunSchema, body ?? {}));
  }

  // ---------------------------------------------------------------- payslips & bank CSV (PAY-009, PAY-010)

  @Get('payslips/mine')
  @RequirePermission('payroll:payslip:read')
  myPayslips() {
    const a = actor();
    return this.svc.myPayslips(a.tenantId, a.userId);
  }

  @Get('payslips/:itemId/pdf')
  @RequirePermission('payroll:payslip:export')
  async payslipPdf(@Param('itemId', uuid) itemId: string, @Res() res: Response) {
    const { pdf, filename } = await this.svc.payslipPdf(actor(), itemId);
    res
      .setHeader('Content-Type', 'application/pdf')
      .setHeader('Content-Disposition', `attachment; filename="${filename}"`)
      .send(pdf);
  }

  @Post('runs/:id/email-payslips')
  @HttpCode(200)
  @RequirePermission('payroll:payslip:export')
  emailPayslips(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(emailPayslipsBody)) body: z.infer<typeof emailPayslipsBody>,
  ) {
    return this.svc.emailPayslips(actor(), id, body);
  }

  @Get('runs/:id/bank-file')
  @RequirePermission('payroll:run:export')
  async bankFile(
    @Param('id', uuid) id: string,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    const fmt: BankCsvFormat =
      format === 'gtbank' || format === 'zenith' || format === 'access' ? format : 'nibss';
    const { csv, filename, missingBankCount } = await this.svc.bankPaymentCsv(actor(), id, fmt);
    res
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      .setHeader('Content-Disposition', `attachment; filename="${filename}"`)
      .setHeader('X-Missing-Bank-Count', String(missingBankCount))
      .send(csv);
  }

  // ---------------------------------------------------------------- reports (PAY-012)

  @Get('reports/register')
  @RequirePermission('payroll:run:read')
  async reportRegister(
    @Query('runId') runId: string | undefined,
    @Query('year') year: string | undefined,
    @Query('month') month: string | undefined,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const q = {
      runId: runId || undefined,
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
    };
    if (format === 'xlsx' || format === 'pdf') {
      if (!a.permissions.has('payroll:run:export')) {
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      }
      const doc = await this.reports.registerDoc(a.tenantId, q);
      const buf =
        format === 'xlsx' ? await this.exp.xlsx(doc) : await this.exp.pdf(doc, new Date());
      res
        .setHeader(
          'Content-Type',
          format === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf',
        )
        .setHeader('Content-Disposition', `attachment; filename="${doc.slug}.${format}"`)
        .send(buf);
      return;
    }
    return this.reports.register(a.tenantId, q);
  }

  @Get('reports/departments')
  @RequirePermission('payroll:run:read')
  async reportDepartments(
    @Query('year') year: string | undefined,
    @Query('month') month: string | undefined,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const q = {
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
    };
    if (format === 'xlsx' || format === 'pdf') {
      if (!a.permissions.has('payroll:run:export')) {
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      }
      const doc = await this.reports.departmentSummaryDoc(a.tenantId, q);
      const buf =
        format === 'xlsx' ? await this.exp.xlsx(doc) : await this.exp.pdf(doc, new Date());
      res
        .setHeader(
          'Content-Type',
          format === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf',
        )
        .setHeader('Content-Disposition', `attachment; filename="${doc.slug}.${format}"`)
        .send(buf);
      return;
    }
    return this.reports.departmentSummary(a.tenantId, q);
  }

  @Get('reports/statutory')
  @RequirePermission('payroll:run:read')
  async reportStatutory(
    @Query('kind') kind: string | undefined,
    @Query('year') year: string | undefined,
    @Query('month') month: string | undefined,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const k: 'paye' | 'pension' | 'nhf' = kind === 'pension' || kind === 'nhf' ? kind : 'paye';
    const q = {
      kind: k,
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
    };
    if (format === 'xlsx' || format === 'pdf') {
      if (!a.permissions.has('payroll:run:export')) {
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      }
      const doc = await this.reports.statutoryDoc(a.tenantId, q);
      const buf =
        format === 'xlsx' ? await this.exp.xlsx(doc) : await this.exp.pdf(doc, new Date());
      res
        .setHeader(
          'Content-Type',
          format === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf',
        )
        .setHeader('Content-Disposition', `attachment; filename="${doc.slug}.${format}"`)
        .send(buf);
      return;
    }
    return this.reports.statutorySchedule(a.tenantId, q);
  }

  @Get('reports/ytd')
  @RequirePermission('payroll:run:read')
  async reportYtd(
    @Query('year') year: string | undefined,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const yr = year ? Number(year) : new Date().getFullYear();
    if (format === 'xlsx' || format === 'pdf') {
      if (!a.permissions.has('payroll:run:export')) {
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      }
      const doc = await this.reports.ytdDoc(a.tenantId, yr);
      const buf =
        format === 'xlsx' ? await this.exp.xlsx(doc) : await this.exp.pdf(doc, new Date());
      res
        .setHeader(
          'Content-Type',
          format === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf',
        )
        .setHeader('Content-Disposition', `attachment; filename="${doc.slug}.${format}"`)
        .send(buf);
      return;
    }
    return this.reports.ytd(a.tenantId, yr);
  }
}
