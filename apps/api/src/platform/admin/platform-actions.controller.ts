import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { DomainError } from '../../common/domain-error.js';
import { Public } from '../../common/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { RateLimit } from '../../security/rate-limit.decorator.js';
import { PlatformActionsService } from './platform-actions.service.js';
import { PlatformApprovalsService } from './platform-approvals.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need, staffCan } from './staff-permissions.js';

const uuid = new ParseUUIDPipe();
const reason = z.string().trim().min(3, 'Give a reason of a few words').max(500);
const reasonOnly = z.object({ reason }).strict();
const note = z.string().trim().min(1).max(4000);

const statusBody = z.object({ to: z.enum(['suspended', 'active']), reason }).strict();
const trialBody = z.object({ days: z.number().int().min(1).max(60), reason }).strict();
const freeBody = z.object({ days: z.number().int().min(1).max(366), reason }).strict();
const planBody = z
  .object({ planKey: z.string().trim().min(1).max(60), when: z.enum(['now', 'renewal']), reason })
  .strict();
const cancelBody = z.object({ when: z.enum(['now', 'period_end']), reason }).strict();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const offlineBody = z
  .object({
    planKey: z.string().trim().min(1).max(60),
    period: z.enum(['monthly', 'yearly']),
    /** In kobo. Leave out to use the plan's list price. */
    amountKobo: z
      .string()
      .regex(/^\d{1,13}$/)
      .optional(),
    bankReference: z
      .string()
      .trim()
      .min(3)
      .max(80)
      .regex(/^[A-Za-z0-9 _./-]+$/, 'Letters, numbers, spaces and . / - _ only'),
    paidOn: day.optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
const noteBody = z.object({ body: note }).strict();
const tagsBody = z.object({ tags: z.array(z.string().trim().min(1).max(40)).max(20) }).strict();
const followupBody = z
  .object({
    dueOn: day,
    note: z.string().trim().min(1).max(500),
    assignedTo: z.string().uuid().nullable().optional(),
  })
  .strict();
const assigneeBody = z.object({ staffId: z.string().uuid().nullable() }).strict();
const decideBody = z.object({ note: z.string().trim().max(1000).optional() }).strict();
const refuseBody = z
  .object({ note: z.string().trim().min(3, 'Say why you are refusing').max(1000) })
  .strict();
const approvalsQuery = z
  .object({
    status: z.enum(['pending', 'all']).default('pending'),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
  })
  .strict();

function paidAt(day?: string): Date | undefined {
  if (!day) return undefined;
  const d = new Date(`${day}T12:00:00+01:00`); // midday in Lagos, so the date shown is the date entered
  const now = Date.now();
  if (
    Number.isNaN(d.getTime()) ||
    d.getTime() > now + 86_400_000 ||
    d.getTime() < now - 400 * 86_400_000
  )
    throw new DomainError(
      'VALIDATION_FAILED',
      422,
      'The payment date must be within the last 400 days and not in the future',
    );
  return d;
}

/** What staff do to one business and the people in it. Every route asks for one named permission and records what was done. */
@Public()
@UseGuards(PlatformGuard)
@Controller('admin/companies/:id')
export class PlatformActionsController {
  constructor(@Inject(PlatformActionsService) private readonly act: PlatformActionsService) {}

  // ---- suspend, reinstate, ask to close
  @Post('status')
  @HttpCode(204)
  async status(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(statusBody)) b: z.infer<typeof statusBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'companies:status');
    await this.act.setStatus(req.staff!, id, b.to, b.reason, req.ip);
  }

  // ---- the subscription
  @Post('subscription/extend-trial')
  extendTrial(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(trialBody)) b: z.infer<typeof trialBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'subscriptions:manage');
    return this.act.extendTrial(req.staff!, id, b.days, b.reason, req.ip);
  }
  @Post('subscription/grant-free-period')
  freePeriod(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(freeBody)) b: z.infer<typeof freeBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'subscriptions:manage');
    return this.act.grantFreePeriod(req.staff!, id, b.days, b.reason, req.ip);
  }
  @Post('subscription/change-plan')
  changePlan(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(planBody)) b: z.infer<typeof planBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'subscriptions:manage');
    return this.act.changePlan(req.staff!, id, b.planKey, b.when, b.reason, req.ip);
  }
  @Post('subscription/cancel')
  cancel(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(cancelBody)) b: z.infer<typeof cancelBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'subscriptions:manage');
    return this.act.cancel(req.staff!, id, b.when, b.reason, req.ip);
  }
  @Post('subscription/reactivate')
  @HttpCode(204)
  async reactivate(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(reasonOnly)) b: z.infer<typeof reasonOnly>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'subscriptions:manage');
    await this.act.reactivate(req.staff!, id, b.reason, req.ip);
  }
  @RateLimit({ name: 'admin-offline-payment', limit: 30, windowSeconds: 3600, by: 'ip' })
  @Post('subscription/offline-payment')
  offlinePayment(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(offlineBody)) b: z.infer<typeof offlineBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'subscriptions:manage');
    return this.act.recordOfflinePayment(
      req.staff!,
      id,
      {
        planKey: b.planKey,
        period: b.period,
        amountKobo: b.amountKobo ? BigInt(b.amountKobo) : undefined,
        bankReference: b.bankReference,
        paidAt: paidAt(b.paidOn),
      },
      b.note,
      req.ip,
    );
  }

  // ---- the people
  @Post('people/:userId/unlock')
  @HttpCode(204)
  async unlock(
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'support:act');
    await this.act.unlockPerson(req.staff!, id, userId, req.ip);
  }
  @Post('people/:userId/sign-out')
  signOut(
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'support:act');
    return this.act.signOutPerson(req.staff!, id, userId, req.ip);
  }
  @Post('people/:userId/resend-verification')
  @HttpCode(204)
  async resendVerification(
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'support:act');
    await this.act.resendVerification(req.staff!, id, userId, req.ip);
  }
  @Post('invitations/:invitationId/resend')
  @HttpCode(204)
  async resendInvitation(
    @Param('id', uuid) id: string,
    @Param('invitationId', uuid) invitationId: string,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'support:act');
    await this.act.resendInvitation(req.staff!, id, invitationId, req.ip);
  }

  // ---- notes, tags, follow-ups, who looks after it
  @Post('notes')
  addNote(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(noteBody)) b: z.infer<typeof noteBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'notes:write');
    return this.act.addNote(req.staff!, id, b.body, req.ip);
  }
  @Put('tags')
  setTags(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(tagsBody)) b: z.infer<typeof tagsBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'notes:write');
    return this.act.setTags(req.staff!, id, b.tags, req.ip);
  }
  @Post('followups')
  addFollowup(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(followupBody)) b: z.infer<typeof followupBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'notes:write');
    return this.act.addFollowup(req.staff!, id, b, req.ip);
  }
  @Post('followups/:followupId/done')
  @HttpCode(204)
  async doneFollowup(
    @Param('id', uuid) id: string,
    @Param('followupId', uuid) fid: string,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'notes:write');
    await this.act.completeFollowup(req.staff!, id, fid, req.ip);
  }
  @Put('assignee')
  @HttpCode(204)
  async assignee(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(assigneeBody)) b: z.infer<typeof assigneeBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'notes:write');
    await this.act.setAssignee(req.staff!, id, b.staffId, req.ip);
  }
}

/** Asking for a sensitive action, and deciding other people's requests. */
@Public()
@UseGuards(PlatformGuard)
@Controller('admin')
export class PlatformApprovalsController {
  constructor(
    @Inject(PlatformApprovalsService) private readonly approvals: PlatformApprovalsService,
  ) {}

  @Post('companies/:id/close-request')
  closeRequest(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(reasonOnly)) b: z.infer<typeof reasonOnly>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'companies:close');
    return this.approvals.request(
      req.staff!,
      { action: 'close_company', companyId: id, reason: b.reason },
      req.ip,
    );
  }
  @Post('companies/:id/people/:userId/reset-two-step')
  resetTwoStep(
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
    @Body(new ZodValidationPipe(reasonOnly)) b: z.infer<typeof reasonOnly>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'support:reset2fa');
    return this.approvals.request(
      req.staff!,
      { action: 'reset_two_step', companyId: id, userId, reason: b.reason },
      req.ip,
    );
  }

  @Get('approvals')
  list(
    @Query(new ZodValidationPipe(approvalsQuery)) q: z.infer<typeof approvalsQuery>,
    @Req() req: StaffRequest,
  ) {
    // anyone who may ask for something, or decide it, sees the list; a person who can only ask sees their own requests
    const mayLook = (['companies:close', 'support:reset2fa', 'approvals:decide'] as const).some(
      (p) => staffCan(req.staff!.role, p),
    );
    if (!mayLook) need(req.staff!, 'approvals:decide');
    return this.approvals.list(req.staff!, q);
  }
  @Post('approvals/:id/approve')
  @HttpCode(204)
  async approve(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(decideBody)) b: z.infer<typeof decideBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'approvals:decide');
    await this.approvals.decide(req.staff!, id, 'approved', b.note, req.ip);
  }
  @Post('approvals/:id/reject')
  @HttpCode(204)
  async reject(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(refuseBody)) b: z.infer<typeof refuseBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'approvals:decide');
    await this.approvals.decide(req.staff!, id, 'rejected', b.note, req.ip);
  }
  @Post('approvals/:id/cancel')
  @HttpCode(204)
  async cancel(@Param('id', uuid) id: string, @Req() req: StaffRequest) {
    await this.approvals.cancel(req.staff!, id, req.ip);
  }
}
