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
  Res,
  StreamableFile,
} from '@nestjs/common';
import { deliverSchema, dispatchSchema, packSchema } from '@barakah/contracts';
import type { Response } from 'express';
import { z } from 'zod';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { safeFileName } from '../reports/table-doc.js';
import { DocumentsService } from './documents.service.js';
import { WaybillsService } from './waybills.service.js';

const uuid = new ParseUUIDPipe();
const waybillQuery = z
  .object({
    status: z
      .enum(['draft', 'packed', 'dispatched', 'partially_delivered', 'delivered', 'cancelled'])
      .optional(),
    invoiceId: z.string().uuid().optional(),
    contactId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  })
  .strict();

@Controller('inventory/waybills')
@RequireModule('inventory')
export class InventoryWaybillsController {
  constructor(
    @Inject(WaybillsService) private readonly waybills: WaybillsService,
    @Inject(DocumentsService) private readonly docs: DocumentsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('inventory:stock_entry:read')
  list(@Query(new ZodValidationPipe(waybillQuery)) q: z.infer<typeof waybillQuery>) {
    return this.waybills.list(actor().tenantId, q);
  }

  @Get('summary')
  @RequirePermission('inventory:stock_entry:read')
  summary() {
    return this.waybills.summary(actor().tenantId);
  }

  // drivers and vehicles used before, newest first, so dispatching does not mean typing them again
  @Get('recent-drivers')
  @RequirePermission('inventory:stock_entry:read')
  recentDrivers() {
    return this.waybills.recentDrivers(actor().tenantId);
  }

  @Get(':id')
  @RequirePermission('inventory:stock_entry:read')
  get(@Param('id', uuid) id: string) {
    return this.waybills.get(actor().tenantId, id);
  }

  @Post(':id/pack')
  @HttpCode(200)
  @RequirePermission('inventory:stock_entry:create')
  pack(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(packSchema)) b: z.infer<typeof packSchema>,
  ) {
    return this.waybills.pack(actor(), id, b);
  }

  @Post(':id/dispatch')
  @HttpCode(200)
  @RequirePermission('inventory:stock_entry:create')
  dispatch(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(dispatchSchema)) b: z.infer<typeof dispatchSchema>,
  ) {
    return this.waybills.dispatch(actor(), id, b);
  }

  @Post(':id/deliver')
  @HttpCode(200)
  @RequirePermission('inventory:stock_entry:create')
  deliver(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(deliverSchema)) b: z.infer<typeof deliverSchema>,
  ) {
    return this.waybills.deliver(actor(), id, b);
  }

  @Get(':id/pdf')
  @RequirePermission('inventory:stock_entry:read')
  async pdf(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    const a = actor();
    const layout = await this.docs.waybillLayout(a.tenantId, id);
    const buffer = await this.docs.pdf(layout);
    await this.audit.recordStandalone({
      module: 'inventory',
      action: 'document_downloaded',
      category: 'data',
      entityType: 'waybill',
      entityId: id,
      summary: `${layout.kind} ${layout.number ?? '(draft)'} downloaded as PDF`,
      tenantId: a.tenantId,
      actorId: a.userId,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFileName(`${layout.kind}-${layout.number ?? 'draft'}`)}.pdf"`,
    );
    return new StreamableFile(buffer);
  }
}
