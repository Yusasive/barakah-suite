import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../../common/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { RateLimit } from '../../security/rate-limit.decorator.js';
import { MAX_BULK, PlatformBulkService } from './platform-bulk.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need } from './staff-permissions.js';
import { readPage } from './paging.js';

const uuid = new ParseUUIDPipe();
const ids = z.array(z.string().uuid()).min(1).max(MAX_BULK);
const viewBody = z
  .object({
    name: z.string().trim().min(1).max(60),
    // a view is a remembered address: a few short text filters, never a way to store anything else
    filters: z
      .record(z.string().max(80), z.string().max(120))
      .refine((o) => Object.keys(o).length <= 12),
  })
  .strict();
const tagBody = z
  .object({ ids, tag: z.string().trim().min(1).max(30), mode: z.enum(['add', 'remove']) })
  .strict();
const assignBody = z.object({ ids, staffId: z.string().uuid().nullable() }).strict();
const emailBody = z
  .object({
    ids: ids.refine((x) => x.length <= 50, 'At most 50 businesses can be e-mailed at once'),
    subject: z.string().trim().min(3).max(120),
    text: z.string().trim().min(10).max(2000),
  })
  .strict();

const reminderBody = z
  .object({
    ids: ids.refine((x) => x.length <= 50, 'At most 50 businesses can be reminded at once'),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

@Public()
@UseGuards(PlatformGuard)
@Controller('admin')
export class PlatformBulkController {
  constructor(@Inject(PlatformBulkService) private readonly bulk: PlatformBulkService) {}

  @Get('saved-views')
  views(@Req() req: StaffRequest) {
    need(req.staff!, 'companies:read');
    return this.bulk.views(req.staff!);
  }

  @Post('saved-views')
  save(
    @Body(new ZodValidationPipe(viewBody)) b: z.infer<typeof viewBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'companies:read');
    return this.bulk.saveView(req.staff!, b.name, b.filters);
  }

  @Delete('saved-views/:id')
  @HttpCode(204)
  async remove(@Param('id', uuid) id: string, @Req() req: StaffRequest) {
    need(req.staff!, 'companies:read');
    await this.bulk.deleteView(req.staff!, id);
  }

  @Post('companies-bulk/tags')
  @HttpCode(200)
  tags(@Body(new ZodValidationPipe(tagBody)) b: z.infer<typeof tagBody>, @Req() req: StaffRequest) {
    need(req.staff!, 'notes:write');
    return this.bulk.bulkTag(req.staff!, b.ids, b.tag, b.mode, req.ip);
  }

  @Post('companies-bulk/assign')
  @HttpCode(200)
  assign(
    @Body(new ZodValidationPipe(assignBody)) b: z.infer<typeof assignBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'notes:write');
    return this.bulk.bulkAssign(req.staff!, b.ids, b.staffId, req.ip);
  }

  @Post('companies-bulk/email')
  @HttpCode(200)
  @RateLimit({ name: 'admin-bulk-email', limit: 5, windowSeconds: 3600, by: 'ip' })
  email(
    @Body(new ZodValidationPipe(emailBody)) b: z.infer<typeof emailBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'bulk:email');
    return this.bulk.bulkEmail(req.staff!, b.ids, b.subject, b.text, req.ip);
  }

  @Post('companies-bulk/renewal-reminder')
  @HttpCode(200)
  @RateLimit({ name: 'admin-renewal-reminder', limit: 20, windowSeconds: 3600, by: 'ip' })
  renewalReminder(
    @Body(new ZodValidationPipe(reminderBody)) b: z.infer<typeof reminderBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'bulk:email');
    return this.bulk.renewalReminders(req.staff!, b.ids, b.note, req.ip);
  }

  @Get('partners')
  partners(
    @Req() req: StaffRequest,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    need(req.staff!, 'partners:read');
    return this.bulk.partners(readPage(limit, offset));
  }
}
