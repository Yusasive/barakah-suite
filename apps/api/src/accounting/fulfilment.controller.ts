import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  cancelSchema,
  deliverSchema,
  dispatchSchema,
  packSchema,
  quickSaleSchema,
  waybillSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission, TenantMember } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { ReportOutput } from '../reports/reports.service.js';
import { QuickSaleService } from './quick-sale.service.js';
import { WaybillsService } from './waybills.service.js';

const uuid = new ParseUUIDPipe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const page = {
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
};
const dayQuery = z.object({ date: date.optional(), ...page }).strict();
const waybillQuery = z
  .object({
    status: z
      .enum(['draft', 'packed', 'dispatched', 'partially_delivered', 'delivered', 'cancelled'])
      .optional(),
    invoiceId: z.string().uuid().optional(),
    contactId: z.string().uuid().optional(),
    ...page,
  })
  .strict();

@Controller('accounting')
@RequireModule('accounting')
export class FulfilmentController {
  constructor(
    @Inject(QuickSaleService) private readonly quick: QuickSaleService,
    @Inject(WaybillsService) private readonly waybills: WaybillsService,
    @Inject(ReportOutput) private readonly out: ReportOutput,
  ) {}

  // ---- quick sale
  @Post('quick-sales')
  @RequirePermission('accounting:quick_sale:create')
  quickSale(
    @Body(new ZodValidationPipe(quickSaleSchema)) b: z.infer<typeof quickSaleSchema>,
    @Headers('idempotency-key') key?: string,
  ) {
    if (key !== undefined && !/^[A-Za-z0-9_-]{8,100}$/.test(key))
      throw new DomainError(
        'INVALID_IDEMPOTENCY_KEY',
        400,
        'Idempotency-Key must be 8-100 letters, digits, - or _',
      );
    return this.quick.create(actor(), b, key);
  }
  @Get('quick-sales')
  @RequirePermission('accounting:quick_sale:read')
  quickSales(@Query(new ZodValidationPipe(dayQuery)) q: z.infer<typeof dayQuery>) {
    return this.quick.list(actor().tenantId, q);
  }
  @Get('quick-sales/sheet')
  @RequirePermission('accounting:quick_sale:read')
  async quickSheet(
    @Query(
      new ZodValidationPipe(
        z
          .object({ date: date.optional(), format: z.enum(['json', 'xlsx', 'pdf']).optional() })
          .strict(),
      ),
    )
    q: { date?: string; format?: 'json' | 'xlsx' | 'pdf' },
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const r = await this.quick.daySheet(a.tenantId, q.date);
    return this.out.respond(
      res,
      a,
      q.format,
      r.json,
      async () => r.doc,
      'accounting:payment:export',
    );
  }
  @Get('quick-sales/summary')
  @RequirePermission('accounting:quick_sale:read')
  quickSummary(
    @Query(new ZodValidationPipe(z.object({ date: date.optional() }).strict()))
    q: {
      date?: string;
    },
  ) {
    return this.quick.summary(actor().tenantId, q.date);
  }

  /** The team, to choose who made a sale. Needed by whoever takes payments, so it is open to them and no one else. */
  @Get('sales-people')
  @TenantMember()
  salesPeople() {
    const a = actor();
    if (
      ![
        'accounting:quick_sale:create',
        'accounting:payment:create',
        'accounting:invoice:create',
        'reports:report:read',
      ].some((p) => a.permissions.has(p))
    )
      throw new DomainError('FORBIDDEN', 403, 'You do not have permission to do this');
    return this.quick.salesPeople(a.tenantId);
  }

  // ---- waybills
  @Get('waybills')
  @RequirePermission('accounting:waybill:read')
  list(@Query(new ZodValidationPipe(waybillQuery)) q: z.infer<typeof waybillQuery>) {
    return this.waybills.list(actor().tenantId, q);
  }
  @Get('waybill-summary')
  @RequirePermission('accounting:waybill:read')
  waybillSummary() {
    return this.waybills.summary(actor().tenantId);
  }
  @Post('waybills')
  @RequirePermission('accounting:waybill:create')
  create(@Body(new ZodValidationPipe(waybillSchema)) b: z.infer<typeof waybillSchema>) {
    return this.waybills.create(actor(), b);
  }
  @Get('waybills/:id')
  @RequirePermission('accounting:waybill:read')
  get(@Param('id', uuid) id: string) {
    return this.waybills.get(actor().tenantId, id);
  }
  @Patch('waybills/:id')
  @HttpCode(200)
  @RequirePermission('accounting:waybill:edit')
  update(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(waybillSchema)) b: z.infer<typeof waybillSchema>,
  ) {
    return this.waybills.update(actor(), id, b);
  }
  @Delete('waybills/:id')
  @HttpCode(204)
  @RequirePermission('accounting:waybill:delete')
  async remove(@Param('id', uuid) id: string) {
    await this.waybills.delete(actor(), id);
  }
  @Post('waybills/:id/pack')
  @HttpCode(200)
  @RequirePermission('inventory:stock_entry:create')
  pack(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(packSchema)) b: z.infer<typeof packSchema>,
  ) {
    return this.waybills.pack(actor(), id, b);
  }
  @Post('waybills/:id/dispatch')
  @HttpCode(200)
  @RequirePermission('inventory:stock_entry:create')
  dispatch(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(dispatchSchema)) b: z.infer<typeof dispatchSchema>,
  ) {
    return this.waybills.dispatch(actor(), id, b);
  }
  @Post('waybills/:id/deliver')
  @HttpCode(200)
  @RequirePermission('inventory:stock_entry:create')
  deliver(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(deliverSchema)) b: z.infer<typeof deliverSchema>,
  ) {
    return this.waybills.deliver(actor(), id, b);
  }
  @Post('waybills/:id/cancel')
  @HttpCode(200)
  @RequirePermission('accounting:waybill:edit')
  cancel(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(cancelSchema)) b: z.infer<typeof cancelSchema>,
  ) {
    return this.waybills.cancel(actor(), id, b.reason);
  }
  @Get('invoices/:id/deliveries')
  @RequirePermission('accounting:waybill:read')
  deliveries(@Param('id', uuid) id: string) {
    return this.waybills.deliveryStatus(actor().tenantId, id);
  }
}
