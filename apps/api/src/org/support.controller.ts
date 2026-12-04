import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { TenantMember } from '../access/require.decorators.js';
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

@Controller('support')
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
}
