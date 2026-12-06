import {
  Body,
  Controller,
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
import { readPage } from './paging.js';
import { PlatformMonitoringService } from './platform-monitoring.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need } from './staff-permissions.js';

const listQuery = z
  .object({
    status: z.enum(['open', 'resolved', 'muted']).optional(),
    source: z.enum(['api', 'worker', 'web', 'admin', 'system']).optional(),
    search: z.string().trim().max(100).optional(),
    limit: z.string().optional(),
    offset: z.string().optional(),
  })
  .strict();
const statusBody = z.object({ status: z.enum(['open', 'resolved', 'muted']) }).strict();

/** System health and errors for staff (OPS-02). */
@Public()
@UseGuards(PlatformGuard)
@Controller('admin/monitoring')
export class PlatformMonitoringController {
  constructor(
    @Inject(PlatformMonitoringService) private readonly monitoring: PlatformMonitoringService,
  ) {}

  @Get('summary')
  summary(@Req() req: StaffRequest) {
    need(req.staff!, 'system:read');
    return this.monitoring.summary();
  }

  @Get('errors')
  list(
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'system:read');
    return this.monitoring.list(q, readPage(q.limit, q.offset));
  }

  @Get('errors/:id')
  get(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: StaffRequest) {
    need(req.staff!, 'system:read');
    return this.monitoring.get(id);
  }

  @Post('errors/:id/status')
  @HttpCode(200)
  setStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(statusBody)) b: z.infer<typeof statusBody>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'system:manage');
    return this.monitoring.setStatus(
      { id: req.staff!.id, name: req.staff!.name },
      id,
      b.status,
      req.ip,
    );
  }
}
