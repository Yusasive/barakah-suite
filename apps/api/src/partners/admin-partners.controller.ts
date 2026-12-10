import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PlatformGuard, type StaffRequest } from '../platform/admin/platform.guard.js';
import { need, staffCan } from '../platform/admin/staff-permissions.js';
import { DomainError } from '../common/domain-error.js';
import { AdminPartnersService } from './admin-partners.service.js';

const kycReviewSchema = z.object({
  decision: z.enum(['approved', 'correction_requested', 'rejected']),
  notes: z.string().max(500).optional(),
  verifyBank: z.boolean().optional(),
});

/** A partner category key; which keys exist is checked against the category list. */
const categoryKeySchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,39}$/, 'Unknown partner category');

const controlSchema = z.object({
  category: categoryKeySchema.optional(),
  lifecycleStatus: z
    .enum(['active', 'underperforming', 'inactive_30d', 'dormant_60d', 'suspended', 'terminated'])
    .optional(),
  isCertified: z.boolean().optional(),
  activate: z.boolean().optional(),
});

const rateSchema = z.object({
  category: z.union([z.literal('all'), categoryKeySchema]).default('all'),
  l1Year1Bps: z.number().int().min(0).max(5000),
  l1LaterBps: z.number().int().min(0).max(5000),
  l2Year1Bps: z.number().int().min(0).max(2000),
  l2LaterBps: z.number().int().min(0).max(2000),
  l2Base: z.enum(['l1_commission', 'subscription_revenue']).default('l1_commission'),
  effectiveFrom: z.string().optional(),
  notes: z.string().max(400).optional(),
});

// a version's category and number stay as they are; its rates, start and notes can be corrected while unused
const rateEditSchema = rateSchema.omit({ category: true });

const createCategorySchema = z.object({
  label: z.string().trim().min(2).max(60),
  description: z.string().trim().max(300).optional(),
});

const updateCategorySchema = z.object({
  label: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  isActive: z.boolean().optional(),
});

const removePartnerSchema = z.object({
  reason: z.string().trim().min(4).max(400),
});

const draftSettlementSchema = z.object({
  periodYear: z.number().int().min(2020).max(2100),
  periodMonth: z.number().int().min(1).max(12),
  notes: z.string().max(400).optional(),
});

const payoutDecisionSchema = z.object({
  decision: z.enum(['approved', 'paid', 'rejected']),
  bankReference: z.string().max(120).optional(),
  failureReason: z.string().max(400).optional(),
});

const resolveDisputeSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  resolutionNotes: z.string().min(4).max(600),
});

const replyTicketSchema = z.object({
  status: z.enum(['in_progress', 'resolved', 'closed']),
  adminReply: z.string().min(2).max(1500),
});

const sendAlertSchema = z.object({
  partnerId: z.string().uuid().optional(),
  kind: z.enum(['renewal', 'commission', 'campaign', 'release', 'training', 'kyc', 'payout']),
  title: z.string().min(3).max(140),
  body: z.string().min(4).max(1500),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  return new ZodValidationPipe(schema).transform(body);
}

function needAny(
  staff: { role: string; permissions?: readonly string[] },
  perms: readonly (
    | 'partners:read'
    | 'partners:manage'
    | 'agents:manage'
    | 'kyc:review'
    | 'support:tickets'
  )[],
) {
  if (!perms.some((p) => staffCan(staff.role, p, staff.permissions))) {
    throw new DomainError('FORBIDDEN', 403, 'Your role is not allowed to do that');
  }
}

@Public()
@UseGuards(PlatformGuard)
@Controller('admin/partner-hub')
export class AdminPartnersController {
  constructor(@Inject(AdminPartnersService) private readonly svc: AdminPartnersService) {}

  @Get('overview')
  overview(@Req() req: StaffRequest) {
    needAny(req.staff!, ['partners:read', 'partners:manage', 'agents:manage']);
    return this.svc.overview();
  }

  @Get('leaderboard')
  leaderboard(@Req() req: StaffRequest) {
    needAny(req.staff!, ['partners:read', 'partners:manage', 'agents:manage']);
    return this.svc.leaderboard();
  }

  @Get('partners')
  listPartners(
    @Req() req: StaffRequest,
    @Query('stage') stage?: string,
    @Query('kycStatus') kycStatus?: string,
    @Query('category') category?: string,
  ) {
    needAny(req.staff!, ['partners:read', 'partners:manage', 'agents:manage']);
    return this.svc.listPartners({ stage, kycStatus, category });
  }

  @Post('partners/:id/kyc')
  reviewKyc(@Req() req: StaffRequest, @Param('id') id: string, @Body() body: unknown) {
    needAny(req.staff!, ['kyc:review', 'partners:manage', 'agents:manage']);
    return this.svc.reviewKyc(req.staff!, id, parse(kycReviewSchema, body), req.ip);
  }

  @Patch('partners/:id/control')
  updateControl(@Req() req: StaffRequest, @Param('id') id: string, @Body() body: unknown) {
    needAny(req.staff!, ['partners:manage', 'agents:manage']);
    return this.svc.updatePartnerControl(req.staff!, id, parse(controlSchema, body), req.ip);
  }

  @Delete('partners/:id')
  removePartner(@Req() req: StaffRequest, @Param('id') id: string, @Body() body: unknown) {
    need(req.staff!, 'partners:manage');
    const { reason } = parse(removePartnerSchema, body);
    return this.svc.removePartner(req.staff!, id, reason, req.ip);
  }

  @Get('categories')
  listCategories(@Req() req: StaffRequest) {
    needAny(req.staff!, ['partners:read', 'partners:manage', 'agents:manage']);
    return this.svc.listCategories();
  }

  @Post('categories')
  createCategory(@Req() req: StaffRequest, @Body() body: unknown) {
    needAny(req.staff!, ['partners:manage', 'agents:manage']);
    return this.svc.createCategory(req.staff!, parse(createCategorySchema, body), req.ip);
  }

  @Patch('categories/:key')
  updateCategory(@Req() req: StaffRequest, @Param('key') key: string, @Body() body: unknown) {
    needAny(req.staff!, ['partners:manage', 'agents:manage']);
    return this.svc.updateCategory(req.staff!, key, parse(updateCategorySchema, body), req.ip);
  }

  @Get('rates')
  listRates(@Req() req: StaffRequest) {
    needAny(req.staff!, ['partners:read', 'partners:manage', 'agents:manage']);
    return this.svc.listRates();
  }

  @Post('rates')
  createRate(@Req() req: StaffRequest, @Body() body: unknown) {
    needAny(req.staff!, ['partners:manage', 'agents:manage']);
    return this.svc.createRateVersion(req.staff!, parse(rateSchema, body), req.ip);
  }

  @Patch('rates/:id')
  updateRate(
    @Req() req: StaffRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    needAny(req.staff!, ['partners:manage', 'agents:manage']);
    return this.svc.updateRateVersion(req.staff!, id, parse(rateEditSchema, body), req.ip);
  }

  @Get('settlements')
  listSettlements(@Req() req: StaffRequest) {
    needAny(req.staff!, ['partners:read', 'partners:manage', 'agents:manage']);
    return this.svc.listSettlementBatches();
  }

  @Post('settlements/draft')
  draftSettlement(@Req() req: StaffRequest, @Body() body: unknown) {
    needAny(req.staff!, ['partners:manage', 'agents:manage']);
    return this.svc.draftSettlementBatch(req.staff!, parse(draftSettlementSchema, body), req.ip);
  }

  @Post('settlements/:id/approve')
  approveSettlement(@Req() req: StaffRequest, @Param('id') id: string) {
    needAny(req.staff!, ['partners:manage', 'agents:manage']);
    return this.svc.approveSettlementBatch(req.staff!, id, req.ip);
  }

  @Post('payouts/:id/decide')
  decidePayout(@Req() req: StaffRequest, @Param('id') id: string, @Body() body: unknown) {
    needAny(req.staff!, ['partners:manage', 'agents:manage']);
    return this.svc.decidePayout(req.staff!, id, parse(payoutDecisionSchema, body), req.ip);
  }

  @Get('disputes')
  listDisputes(@Req() req: StaffRequest) {
    needAny(req.staff!, ['partners:read', 'partners:manage', 'agents:manage']);
    return this.svc.listDisputes();
  }

  @Post('disputes/:id/resolve')
  resolveDispute(@Req() req: StaffRequest, @Param('id') id: string, @Body() body: unknown) {
    needAny(req.staff!, ['partners:manage', 'agents:manage']);
    return this.svc.resolveDispute(req.staff!, id, parse(resolveDisputeSchema, body), req.ip);
  }

  @Get('tickets')
  listTickets(@Req() req: StaffRequest) {
    needAny(req.staff!, ['support:tickets', 'partners:read', 'partners:manage', 'agents:manage']);
    return this.svc.listTickets();
  }

  @Post('tickets/:id/reply')
  replyTicket(@Req() req: StaffRequest, @Param('id') id: string, @Body() body: unknown) {
    needAny(req.staff!, ['support:tickets', 'partners:manage', 'agents:manage']);
    return this.svc.replyTicket(req.staff!, id, parse(replyTicketSchema, body), req.ip);
  }

  @Post('alerts')
  sendAlert(@Req() req: StaffRequest, @Body() body: unknown) {
    need(req.staff!, 'partners:manage');
    return this.svc.sendAlert(req.staff!, parse(sendAlertSchema, body), req.ip);
  }
}
