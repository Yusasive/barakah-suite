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
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Public } from '../../common/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { PlatformOpsService } from './platform-ops.service.js';
import { need, staffCan } from './staff-permissions.js';
import { DomainError } from '../../common/domain-error.js';

const uuid = new ParseUUIDPipe();

const createPlanBody = z
  .object({
    key: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .regex(/^[a-z0-9-]+$/),
    name: z.string().trim().min(2).max(120),
    tier: z.enum(['starter', 'growth', 'enterprise', 'foundation']),
    description: z.string().trim().max(400).nullable().optional(),
    userLimit: z.number().int().min(1).max(100_000).nullable().optional(),
    modules: z.array(z.string().trim().min(1)).min(1),
    features: z.record(z.unknown()).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    monthlyPriceKobo: z.number().int().min(0).max(10_000_000_000),
    yearlyPriceKobo: z.number().int().min(0).max(100_000_000_000),
    partnerMonthlyPriceKobo: z.number().int().min(0).max(10_000_000_000),
    partnerYearlyPriceKobo: z.number().int().min(0).max(100_000_000_000),
  })
  .strict();

const updatePlanBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(400).nullable().optional(),
    userLimit: z.number().int().min(1).max(100_000).nullable().optional(),
    modules: z.array(z.string().trim().min(1)).min(1).optional(),
    features: z.record(z.unknown()).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
  })
  .strict();

const planVersionBody = z
  .object({
    monthlyPriceKobo: z.number().int().min(0).max(10_000_000_000),
    yearlyPriceKobo: z.number().int().min(0).max(100_000_000_000),
    partnerMonthlyPriceKobo: z.number().int().min(0).max(10_000_000_000),
    partnerYearlyPriceKobo: z.number().int().min(0).max(100_000_000_000),
  })
  .strict();

const periodQuery = z
  .object({
    year: z.coerce
      .number()
      .int()
      .min(2020)
      .max(2100)
      .default(() => new Date().getUTCFullYear()),
    month: z.coerce
      .number()
      .int()
      .min(1)
      .max(12)
      .default(() => new Date().getUTCMonth() + 1),
  })
  .strict();

const approveSettlementBody = z
  .object({
    year: z.number().int().min(2020).max(2100),
    month: z.number().int().min(1).max(12),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

const createAgentBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(254),
    phone: z.string().trim().max(40).optional(),
    referralCode: z
      .string()
      .trim()
      .min(3)
      .max(30)
      .regex(/^[A-Za-z0-9_-]+$/),
    commissionBps: z.number().int().min(0).max(5000).default(1000),
    bankName: z.string().trim().max(100).optional(),
    bankAccountNo: z.string().trim().max(30).optional(),
    bankAccountName: z.string().trim().max(120).optional(),
  })
  .strict();

const updateAgentBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    referralCode: z
      .string()
      .trim()
      .min(3)
      .max(30)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional(),
    lockCode: z.boolean().optional(),
    commissionBps: z.number().int().min(0).max(5000).optional(),
    status: z.enum(['active', 'suspended']).optional(),
    bankName: z.string().trim().max(100).nullable().optional(),
    bankAccountNo: z.string().trim().max(30).nullable().optional(),
    bankAccountName: z.string().trim().max(120).nullable().optional(),
  })
  .strict();

const createCommissionBody = z
  .object({
    agentId: z.string().uuid(),
    tenantId: z.string().uuid(),
    paymentId: z.string().uuid().optional(),
    grossAmountKobo: z.number().int().min(0).max(10_000_000_000_000),
    commissionBps: z.number().int().min(0).max(5000).optional(),
    status: z.enum(['pending', 'approved']).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

const updateCommissionStatusBody = z
  .object({
    status: z.enum(['approved', 'paid', 'reversed']),
  })
  .strict();

const createPayoutBody = z
  .object({
    agentId: z.string().uuid(),
    amountKobo: z.number().int().min(1).max(10_000_000_000_000),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

const decidePayoutBody = z
  .object({
    decision: z.enum(['approved', 'paid', 'rejected']),
    bankReference: z.string().trim().max(100).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

const ticketUpdateBody = z
  .object({
    status: z.enum(['open', 'in_progress', 'waiting_customer', 'resolved', 'closed']).optional(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
    assignedTo: z.string().uuid().nullable().optional(),
  })
  .strict();

const ticketReplyBody = z
  .object({
    body: z.string().trim().min(1).max(4000),
    isInternal: z.boolean().optional(),
  })
  .strict();

const createAccessGrantBody = z
  .object({
    tenantId: z.string().uuid(),
    reason: z.string().trim().min(5).max(500),
    durationMinutes: z.number().int().min(5).max(120).default(30),
  })
  .strict();

const createBroadcastBody = z
  .object({
    title: z.string().trim().min(2).max(200),
    body: z.string().trim().min(2).max(10_000),
    channel: z.enum(['in_app', 'email', 'both']).default('in_app'),
    audienceFilter: z
      .object({
        status: z.string().trim().max(40).optional(),
        planKey: z.string().trim().max(60).optional(),
      })
      .optional(),
  })
  .strict();

const updateSettingsBody = z
  .object({
    platformName: z.string().trim().min(2).max(120).optional(),
    supportEmail: z.string().trim().email().max(254).optional(),
    defaultTrialDays: z.number().int().min(0).max(90).optional(),
    defaultGraceDays: z.number().int().min(0).max(30).optional(),
    defaultPartnerShareBps: z.number().int().min(0).max(5000).optional(),
    maintenanceMode: z.boolean().optional(),
  })
  .strict();

const roleKey = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,40}$/);

const createStaffBody = z
  .object({
    email: z.string().trim().email().max(254),
    name: z.string().trim().min(2).max(120),
    role: roleKey,
    password: z.string().min(12).max(128).optional(),
  })
  .strict();

const updateStaffBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    role: roleKey.optional(),
    status: z.enum(['active', 'disabled']).optional(),
  })
  .strict();

const createNisabBody = z
  .object({
    standard: z.enum(['gold', 'silver']),
    pricePerGramKobo: z.number().int().min(1).max(10_000_000_000),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    sourceNote: z.string().trim().min(3).max(300),
  })
  .strict();

@Public()
@UseGuards(PlatformGuard)
@Controller('admin')
export class PlatformOpsController {
  constructor(@Inject(PlatformOpsService) private readonly ops: PlatformOpsService) {}

  // ---- Plans ---------------------------------------------------------------

  @Get('plans')
  listPlans(@Req() req: StaffRequest) {
    if (
      !staffCan(req.staff!.role, 'plans:manage', req.staff!.permissions) &&
      !staffCan(req.staff!.role, 'companies:read', req.staff!.permissions)
    ) {
      throw new DomainError('FORBIDDEN', 403, 'Your role is not allowed to do that');
    }
    return this.ops.listPlans();
  }

  @Post('plans')
  createPlan(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createPlanBody)) body: z.infer<typeof createPlanBody>,
  ) {
    need(req.staff!, 'plans:manage');
    return this.ops.createPlan(req.staff!, body, req.ip);
  }

  @Patch('plans/:id')
  updatePlan(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePlanBody)) body: z.infer<typeof updatePlanBody>,
  ) {
    need(req.staff!, 'plans:manage');
    return this.ops.updatePlan(req.staff!, id, body, req.ip);
  }

  @Post('plans/:id/versions')
  publishPlanVersion(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(planVersionBody)) body: z.infer<typeof planVersionBody>,
  ) {
    need(req.staff!, 'plans:manage');
    return this.ops.publishPlanVersion(req.staff!, id, body, req.ip);
  }

  // ---- Finance & Settlements -----------------------------------------------

  @Get('finance/settlements')
  getSettlements(
    @Req() req: StaffRequest,
    @Query(new ZodValidationPipe(periodQuery)) q: z.infer<typeof periodQuery>,
  ) {
    need(req.staff!, 'finance:read');
    return this.ops.getSettlements(q.year, q.month);
  }

  @Post('finance/settlements/approve')
  @HttpCode(200)
  approveSettlementBatch(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(approveSettlementBody)) body: z.infer<typeof approveSettlementBody>,
  ) {
    need(req.staff!, 'finance:read');
    return this.ops.approveSettlementBatch(req.staff!, body, req.ip);
  }

  @Get('finance/settlements/export.csv')
  async exportSettlementsCsv(
    @Req() req: StaffRequest,
    @Query(new ZodValidationPipe(periodQuery)) q: z.infer<typeof periodQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    need(req.staff!, 'finance:read');
    const csv = await this.ops.exportSettlementsCsv(req.staff!, q.year, q.month, req.ip);
    const label = `${q.year}-${String(q.month).padStart(2, '0')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="settlement-${label}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Get('finance/company/:tenantId')
  getCompanyFinance(@Req() req: StaffRequest, @Param('tenantId', uuid) tenantId: string) {
    need(req.staff!, 'finance:read');
    return this.ops.getCompanyFinanceSummary(req.staff!, tenantId, req.ip);
  }

  // ---- Agents, Commissions & Payouts ---------------------------------------

  @Get('agents')
  listAgents(@Req() req: StaffRequest) {
    need(req.staff!, 'agents:manage');
    return this.ops.listAgents();
  }

  @Post('agents')
  createAgent(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createAgentBody)) body: z.infer<typeof createAgentBody>,
  ) {
    need(req.staff!, 'agents:manage');
    return this.ops.createAgent(req.staff!, body, req.ip);
  }

  @Patch('agents/:id')
  updateAgent(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateAgentBody)) body: z.infer<typeof updateAgentBody>,
  ) {
    need(req.staff!, 'agents:manage');
    return this.ops.updateAgent(req.staff!, id, body, req.ip);
  }

  @Get('agents/commissions')
  listCommissions(@Req() req: StaffRequest, @Query('agentId') agentId?: string) {
    need(req.staff!, 'agents:manage');
    return this.ops.listCommissions(agentId);
  }

  @Post('agents/commissions')
  recordCommission(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createCommissionBody)) body: z.infer<typeof createCommissionBody>,
  ) {
    need(req.staff!, 'agents:manage');
    return this.ops.recordCommission(req.staff!, body, req.ip);
  }

  @Post('agents/commissions/:id/status')
  @HttpCode(200)
  updateCommissionStatus(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateCommissionStatusBody))
    body: z.infer<typeof updateCommissionStatusBody>,
  ) {
    need(req.staff!, 'agents:manage');
    return this.ops.updateCommissionStatus(req.staff!, id, body.status, req.ip);
  }

  @Get('agents/payouts')
  listPayouts(@Req() req: StaffRequest, @Query('agentId') agentId?: string) {
    need(req.staff!, 'agents:manage');
    return this.ops.listPayouts(agentId);
  }

  @Post('agents/payouts')
  createPayout(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createPayoutBody)) body: z.infer<typeof createPayoutBody>,
  ) {
    need(req.staff!, 'agents:manage');
    return this.ops.createPayout(req.staff!, body, req.ip);
  }

  @Post('agents/payouts/:id/approve')
  @HttpCode(200)
  decidePayout(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(decidePayoutBody)) body: z.infer<typeof decidePayoutBody>,
  ) {
    need(req.staff!, 'agents:manage');
    return this.ops.decidePayout(req.staff!, id, body, req.ip);
  }

  @Get('agents/leaderboard')
  leaderboard(@Req() req: StaffRequest) {
    need(req.staff!, 'agents:manage');
    return this.ops.agentLeaderboard();
  }

  // ---- Support Tickets & Time-Limited Access Grants ------------------------

  @Get('support/tickets')
  listSupportTickets(
    @Req() req: StaffRequest,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('search') search?: string,
  ) {
    need(req.staff!, 'support:tickets');
    return this.ops.listSupportTickets({ status, priority, search });
  }

  @Get('support/tickets/:id')
  getSupportTicket(@Req() req: StaffRequest, @Param('id', uuid) id: string) {
    need(req.staff!, 'support:tickets');
    return this.ops.getSupportTicket(id);
  }

  @Patch('support/tickets/:id')
  updateSupportTicket(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(ticketUpdateBody)) body: z.infer<typeof ticketUpdateBody>,
  ) {
    need(req.staff!, 'support:tickets');
    return this.ops.updateSupportTicket(req.staff!, id, body, req.ip);
  }

  @Post('support/tickets/:id/reply')
  replySupportTicket(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(ticketReplyBody)) body: z.infer<typeof ticketReplyBody>,
  ) {
    need(req.staff!, 'support:tickets');
    return this.ops.replySupportTicket(req.staff!, id, body, req.ip);
  }

  @Get('support/access-grants')
  listAccessGrants(@Req() req: StaffRequest) {
    need(req.staff!, 'support:tickets');
    return this.ops.listAccessGrants();
  }

  @Post('support/access-grants')
  createAccessGrant(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createAccessGrantBody)) body: z.infer<typeof createAccessGrantBody>,
  ) {
    need(req.staff!, 'support:tickets');
    return this.ops.createAccessGrant(req.staff!, body, req.ip);
  }

  @Post('support/access-grants/:id/revoke')
  @HttpCode(200)
  revokeAccessGrant(@Req() req: StaffRequest, @Param('id', uuid) id: string) {
    need(req.staff!, 'support:tickets');
    return this.ops.revokeAccessGrant(req.staff!, id, req.ip);
  }

  // ---- Broadcasts ----------------------------------------------------------

  @Get('broadcasts')
  listBroadcasts(@Req() req: StaffRequest) {
    need(req.staff!, 'broadcasts:send');
    return this.ops.listBroadcasts();
  }

  @Post('broadcasts')
  createBroadcast(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createBroadcastBody)) body: z.infer<typeof createBroadcastBody>,
  ) {
    need(req.staff!, 'broadcasts:send');
    return this.ops.createBroadcast(req.staff!, body, req.ip);
  }

  @Post('broadcasts/:id/send')
  @HttpCode(200)
  sendBroadcast(@Req() req: StaffRequest, @Param('id', uuid) id: string) {
    need(req.staff!, 'broadcasts:send');
    return this.ops.sendBroadcast(req.staff!, id, req.ip);
  }

  // ---- Settings, Staff & Zakah Nisab ---------------------------------------

  @Get('settings')
  getSettings(@Req() req: StaffRequest) {
    need(req.staff!, 'settings:manage');
    return this.ops.getSettings();
  }

  @Patch('settings')
  updateSettings(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(updateSettingsBody)) body: z.infer<typeof updateSettingsBody>,
  ) {
    need(req.staff!, 'settings:manage');
    return this.ops.updateSettings(req.staff!, body, req.ip);
  }

  @Get('staff')
  listStaff(@Req() req: StaffRequest) {
    need(req.staff!, 'settings:manage');
    return this.ops.listStaff();
  }

  @Post('staff')
  createStaffAccount(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createStaffBody)) body: z.infer<typeof createStaffBody>,
  ) {
    need(req.staff!, 'settings:manage');
    return this.ops.createStaffAccount(req.staff!, body, req.ip);
  }

  @Patch('staff/:id')
  updateStaffAccount(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateStaffBody)) body: z.infer<typeof updateStaffBody>,
  ) {
    need(req.staff!, 'settings:manage');
    return this.ops.updateStaffAccount(req.staff!, id, body, req.ip);
  }

  @Get('nisab')
  listNisab(@Req() req: StaffRequest) {
    need(req.staff!, 'settings:manage');
    return this.ops.listNisabRates();
  }

  @Post('nisab')
  createNisab(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createNisabBody)) body: z.infer<typeof createNisabBody>,
  ) {
    need(req.staff!, 'settings:manage');
    return this.ops.createNisabRate(req.staff!, body, req.ip);
  }
}
