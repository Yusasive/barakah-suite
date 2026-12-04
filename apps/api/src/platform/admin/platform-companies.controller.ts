import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Public } from '../../common/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { companyFilters } from './company-filters.js';
import { PlatformCompaniesService } from './platform-companies.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need, permissionsOf } from './staff-permissions.js';

const paging = {
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
};
const listQuery = companyFilters.extend(paging);
const exportQuery = companyFilters;
const uuid = new ParseUUIDPipe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const activityQuery = z
  .object({
    section: z.enum(['events', 'emails']),
    search: z.string().trim().max(80).optional(),
    category: z.enum(['security', 'financial', 'data', 'access']).optional(),
    status: z.enum(['queued', 'sent', 'failed', 'dead', 'bounced']).optional(),
    from: date.optional(),
    to: date.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();

/**
 * Staff routes for the Companies screen. @Public() only switches off the tenant guards; PlatformGuard proves a staff token, and each
 * route then asks for one named permission (see staff-permissions.ts).
 */
@Public()
@UseGuards(PlatformGuard)
@Controller('admin')
export class PlatformCompaniesController {
  constructor(
    @Inject(PlatformCompaniesService) private readonly companies: PlatformCompaniesService,
  ) {}

  /** Every business with filters, sorting and the tab counts. Search runs in the database (PRD ADM-010). */
  @Get('companies')
  list(
    @Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'companies:read');
    const { limit, offset, ...f } = q;
    if (f.assignee === 'me') f.assignee = req.staff!.id;
    return this.companies
      .list(f, { limit, offset })
      .then((r) => ({ ...r, permissions: permissionsOf(req.staff!.role, req.staff!.permissions) }));
  }

  @Get('companies/facets')
  facets(@Req() req: StaffRequest) {
    need(req.staff!, 'companies:read');
    return this.companies.facets();
  }

  @Get('companies/alerts')
  alerts(@Req() req: StaffRequest) {
    need(req.staff!, 'companies:read');
    return this.companies.alerts();
  }

  /** The filtered list as a spreadsheet. */
  @Get('companies/export')
  async export(
    @Query(new ZodValidationPipe(exportQuery)) f: z.infer<typeof exportQuery>,
    @Req() req: StaffRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    need(req.staff!, 'companies:read');
    if (f.assignee === 'me') f.assignee = req.staff!.id;
    const csv = await this.companies.exportCsv(req.staff!, f, req.ip);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="companies-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  /** One page of a business's activity: what happened in it, or the e-mails sent to it, with filters. */
  @Get('companies/:id/activity')
  activity(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(activityQuery)) q: z.infer<typeof activityQuery>,
    @Req() req: StaffRequest,
  ) {
    const { section, ...rest } = q;
    return this.companies.activityPage(req.staff!, id, section, rest);
  }

  /** One business in full. */
  @Get('companies/:id')
  detail(@Param('id', uuid) id: string, @Req() req: StaffRequest) {
    need(req.staff!, 'companies:read');
    return this.companies.detail(req.staff!, id, req.ip);
  }
}
