import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Public } from '../../common/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import {
  PlatformStaffPerformanceService,
  type StaffDepartment,
} from './platform-staff-performance.service.js';
import { need } from './staff-permissions.js';

const uuid = new ParseUUIDPipe();
const deptEnum = z.enum([
  'sales',
  'implementation',
  'customer_service',
  'finance',
  'compliance',
  'operations',
  'executive',
]);

const updateStaffConfigSchema = z
  .object({
    department: deptEnum.optional(),
    salesCode: z.string().trim().max(40).nullable().optional(),
    commissionBps: z.number().int().min(0).max(5000).optional(),
  })
  .strict();

const kpiTargetSchema = z
  .object({
    staffId: z.string().uuid(),
    periodYear: z.number().int().min(2020).max(2100),
    periodMonth: z.number().int().min(1).max(12),
    department: deptEnum,
    salesTargetKobo: z.string().regex(/^\d+$/).optional(),
    customersTarget: z.number().int().min(0).optional(),
    onboardingTarget: z.number().int().min(0).optional(),
    ticketsTarget: z.number().int().min(0).optional(),
    slaHoursTarget: z.number().positive().max(720).optional(),
    notes: z.string().max(400).optional(),
  })
  .strict();

const implSchema = z
  .object({
    tenantId: z.string().uuid(),
    staffId: z.string().uuid(),
    status: z.enum(['pending', 'in_progress', 'completed', 'on_hold']),
    sessionsConducted: z.number().int().min(0).max(500),
    notes: z.string().max(500).optional(),
  })
  .strict();

const payCommSchema = z.object({ paidReference: z.string().trim().min(2).max(120) }).strict();

@Public()
@UseGuards(PlatformGuard)
@Controller('admin/staff-performance')
export class PlatformStaffPerformanceController {
  constructor(
    @Inject(PlatformStaffPerformanceService)
    private readonly svc: PlatformStaffPerformanceService,
  ) {}

  @Get()
  analytics(
    @Req() req: StaffRequest,
    @Query('staffId') staffId?: string,
    @Query('department') department?: StaffDepartment,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    need(req.staff!, 'finance:read');
    return this.svc.getAnalytics({ staffId, department, from, to });
  }

  @Get('export.xlsx')
  async exportExcel(
    @Req() req: StaffRequest,
    @Res({ passthrough: true }) res: Response,
    @Query('staffId') staffId?: string,
    @Query('department') department?: StaffDepartment,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    need(req.staff!, 'finance:read');
    const buf = await this.svc.exportExcel({ staffId, department, from, to });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="staff-performance-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    );
    return new StreamableFile(buf);
  }

  @Get('export.pdf')
  async exportPdf(
    @Req() req: StaffRequest,
    @Res({ passthrough: true }) res: Response,
    @Query('staffId') staffId?: string,
    @Query('department') department?: StaffDepartment,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    need(req.staff!, 'finance:read');
    const buf = await this.svc.exportPdf({ staffId, department, from, to });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="staff-performance-${new Date().toISOString().slice(0, 10)}.pdf"`,
    );
    return new StreamableFile(buf);
  }

  @Patch('staff/:id')
  updateStaff(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateStaffConfigSchema))
    body: z.infer<typeof updateStaffConfigSchema>,
  ) {
    need(req.staff!, 'settings:manage');
    return this.svc.updateStaffConfig(req.staff!, id, body, req.ip);
  }

  @Post('targets')
  @HttpCode(200)
  upsertTarget(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(kpiTargetSchema)) body: z.infer<typeof kpiTargetSchema>,
  ) {
    need(req.staff!, 'settings:manage');
    return this.svc.upsertKpiTarget(req.staff!, body, req.ip);
  }

  @Post('implementations')
  @HttpCode(200)
  upsertImpl(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(implSchema)) body: z.infer<typeof implSchema>,
  ) {
    need(req.staff!, 'companies:read');
    return this.svc.upsertImplementation(req.staff!, body, req.ip);
  }

  @Post('commissions/:id/pay')
  @HttpCode(200)
  payCommission(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(payCommSchema)) body: z.infer<typeof payCommSchema>,
  ) {
    need(req.staff!, 'finance:read');
    return this.svc.markCommissionPaid(req.staff!, id, body.paidReference, req.ip);
  }
}
