import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import {
  AllowWhenPaused,
  AllowWhenReadOnly,
  RequirePermission,
  TenantMember,
} from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { SupportService } from './support.service.js';

const uuid = new ParseUUIDPipe();

const createTicketBody = z
  .object({
    subject: z.string().trim().min(3).max(200),
    category: z
      .enum(['general', 'billing', 'technical', 'kyc', 'funding', 'vendor'])
      .default('general'),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
    message: z.string().trim().min(2).max(4000),
  })
  .strict();

const replyTicketBody = z
  .object({
    body: z.string().trim().min(1).max(4000),
  })
  .strict();

const rateTicketBody = z
  .object({
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(500).optional(),
  })
  .strict();

@Controller('support')
@AllowWhenPaused()
export class SupportController {
  constructor(@Inject(SupportService) private readonly support: SupportService) {}

  @Get('tickets')
  @TenantMember()
  listTickets() {
    return this.support.listTickets();
  }

  @Post('tickets')
  @TenantMember()
  createTicket(
    @Body(new ZodValidationPipe(createTicketBody)) body: z.infer<typeof createTicketBody>,
  ) {
    return this.support.createTicket(body);
  }

  @Get('tickets/:id')
  @TenantMember()
  getTicket(@Param('id', uuid) id: string) {
    return this.support.getTicket(id);
  }

  @Post('tickets/:id/reply')
  @TenantMember()
  replyTicket(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(replyTicketBody)) body: z.infer<typeof replyTicketBody>,
  ) {
    return this.support.replyTicket(id, body.body);
  }

  /** the business rates how its resolved ticket was handled: what Staff Performance reports as CSAT */
  @Post('tickets/:id/rating')
  @HttpCode(200)
  @TenantMember()
  rateTicket(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(rateTicketBody)) body: z.infer<typeof rateTicketBody>,
  ) {
    return this.support.rateTicket(id, body.rating, body.comment);
  }

  // Support access requests from Barakah staff (SEC-06). A lapsed subscription must not stop a business ending access.
  @Post('access-grants/:id/approve')
  @HttpCode(200)
  @RequirePermission('org:settings:edit')
  @AllowWhenReadOnly()
  approveAccess(@Param('id', uuid) id: string) {
    return this.support.decideAccess(id, 'approve');
  }

  @Post('access-grants/:id/deny')
  @HttpCode(200)
  @RequirePermission('org:settings:edit')
  @AllowWhenReadOnly()
  denyAccess(@Param('id', uuid) id: string) {
    return this.support.decideAccess(id, 'deny');
  }

  @Post('access-grants/:id/revoke')
  @HttpCode(200)
  @RequirePermission('org:settings:edit')
  @AllowWhenReadOnly()
  revokeAccess(@Param('id', uuid) id: string) {
    return this.support.decideAccess(id, 'revoke');
  }
}
