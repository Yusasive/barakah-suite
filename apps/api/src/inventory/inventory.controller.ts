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
  inventoryImportSchema,
  inventoryItemSchema,
  itemGroupSchema,
  stockEntrySchema,
  uomConversionSchema,
  uomSchema,
  updateInventoryItemSchema,
  updateItemGroupSchema,
  updateUomSchema,
  updateWarehouseSchema,
  warehouseSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { InventoryReportsService } from './inventory-reports.service.js';
import { InventoryService } from './inventory.service.js';

const importBody = z.object({ csv: z.string().min(1).max(500_000), commit: z.boolean() }).strict();

const uuid = new ParseUUIDPipe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const page = {
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
};

const itemQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
    itemType: z.enum(['stock', 'service', 'consumable']).optional(),
    itemGroupId: z.string().uuid().optional(),
    warehouseId: z.string().uuid().optional(),
    lowStockOnly: z.enum(['true', 'false']).optional(),
    active: z.enum(['true', 'false']).optional(),
    ...page,
  })
  .strict();

const entryQuery = z
  .object({
    kind: z.enum(['receipt', 'issue', 'transfer', 'adjustment', 'opening']).optional(),
    warehouseId: z.string().uuid().optional(),
    from: date.optional(),
    to: date.optional(),
    ...page,
  })
  .strict();

const balanceQuery = z
  .object({
    warehouseId: z.string().uuid().optional(),
    itemGroupId: z.string().uuid().optional(),
    format: z.enum(['json', 'xlsx', 'pdf']).optional(),
  })
  .strict();

const ledgerQuery = z
  .object({
    itemId: z.string().uuid().optional(),
    warehouseId: z.string().uuid().optional(),
    from: date.optional(),
    to: date.optional(),
    format: z.enum(['json', 'xlsx', 'pdf']).optional(),
  })
  .strict();

const profitQuery = z.object({ from: date.optional(), to: date.optional() }).strict();
const expiringQuery = z
  .object({
    days: z
      .string()
      .regex(/^\d{1,3}$/)
      .optional(),
  })
  .strict();

function idemKey(k?: string) {
  if (k !== undefined && !/^[A-Za-z0-9_-]{8,100}$/.test(k))
    throw new DomainError(
      'INVALID_IDEMPOTENCY_KEY',
      400,
      'Idempotency-Key must be 8-100 letters, digits, - or _',
    );
  return k;
}

@Controller('inventory')
@RequireModule('inventory')
export class InventoryController {
  constructor(
    @Inject(InventoryService) private readonly inv: InventoryService,
    @Inject(InventoryReportsService) private readonly reports: InventoryReportsService,
  ) {}

  // ---------------------------------------------------------------- items

  @Get('items')
  @RequirePermission('inventory:item:read')
  listItems(@Query(new ZodValidationPipe(itemQuery)) q: z.infer<typeof itemQuery>) {
    const a = actor();
    return this.inv.listItems(a.tenantId, {
      search: q.search,
      itemType: q.itemType,
      itemGroupId: q.itemGroupId,
      warehouseId: q.warehouseId,
      lowStockOnly: q.lowStockOnly === 'true',
      active: q.active !== 'false',
      limit: q.limit,
      offset: q.offset,
    });
  }

  @Get('items/:id')
  @RequirePermission('inventory:item:read')
  getItem(@Param('id', uuid) id: string) {
    return this.inv.getItem(actor().tenantId, id);
  }

  @Post('items')
  @RequirePermission('inventory:item:create')
  createItem(
    @Body(new ZodValidationPipe(inventoryItemSchema)) body: z.infer<typeof inventoryItemSchema>,
  ) {
    return this.inv.createItem(actor(), body);
  }

  @Patch('items/:id')
  @RequirePermission('inventory:item:edit')
  updateItem(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateInventoryItemSchema))
    body: z.infer<typeof updateInventoryItemSchema>,
  ) {
    return this.inv.updateItem(actor(), id, body);
  }

  @Post('items/import')
  @HttpCode(200)
  @RequirePermission('inventory:item:create')
  importItems(
    @Body(new ZodValidationPipe(inventoryImportSchema)) body: z.infer<typeof inventoryImportSchema>,
  ) {
    return this.inv.importCsv(actor(), body);
  }

  // ---------------------------------------------------------------- item groups

  @Get('item-groups')
  @RequirePermission('inventory:item:read')
  listGroups() {
    return this.inv.listGroups(actor().tenantId);
  }

  @Post('item-groups')
  @RequirePermission('inventory:item:create')
  createGroup(@Body(new ZodValidationPipe(itemGroupSchema)) body: z.infer<typeof itemGroupSchema>) {
    return this.inv.createGroup(actor(), body);
  }

  @Patch('item-groups/:id')
  @RequirePermission('inventory:item:edit')
  updateGroup(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateItemGroupSchema)) body: z.infer<typeof updateItemGroupSchema>,
  ) {
    return this.inv.updateGroup(actor(), id, body);
  }

  // ---------------------------------------------------------------- UoMs & conversions

  @Get('uoms')
  @RequirePermission('inventory:item:read')
  listUoms() {
    return this.inv.listUoms(actor().tenantId);
  }

  @Post('uoms')
  @RequirePermission('inventory:item:create')
  createUom(@Body(new ZodValidationPipe(uomSchema)) body: z.infer<typeof uomSchema>) {
    return this.inv.createUom(actor(), body);
  }

  @Patch('uoms/:id')
  @RequirePermission('inventory:item:edit')
  updateUom(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateUomSchema)) body: z.infer<typeof updateUomSchema>,
  ) {
    return this.inv.updateUom(actor(), id, body);
  }

  @Post('uom-conversions')
  @RequirePermission('inventory:item:create')
  createConversion(
    @Body(new ZodValidationPipe(uomConversionSchema)) body: z.infer<typeof uomConversionSchema>,
  ) {
    return this.inv.createConversion(actor(), body);
  }

  @Delete('uom-conversions/:id')
  @HttpCode(204)
  @RequirePermission('inventory:item:delete')
  deleteConversion(@Param('id', uuid) id: string) {
    return this.inv.deleteConversion(actor(), id);
  }

  // ---------------------------------------------------------------- warehouses

  @Get('warehouses')
  @RequirePermission('inventory:warehouse:read')
  listWarehouses(@Query('active') active?: string) {
    const a = actor();
    return this.inv.listWarehouses(a.tenantId, active !== 'false', a.branchScope);
  }

  @Post('warehouses/import')
  @HttpCode(200)
  @RequirePermission('inventory:warehouse:create')
  importWarehouses(@Body(new ZodValidationPipe(importBody)) body: z.infer<typeof importBody>) {
    return this.inv.importWarehouses(actor(), body.csv, body.commit);
  }

  @Post('warehouses')
  @RequirePermission('inventory:warehouse:create')
  createWarehouse(
    @Body(new ZodValidationPipe(warehouseSchema)) body: z.infer<typeof warehouseSchema>,
  ) {
    return this.inv.createWarehouse(actor(), body);
  }

  @Patch('warehouses/:id')
  @RequirePermission('inventory:warehouse:edit')
  updateWarehouse(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateWarehouseSchema)) body: z.infer<typeof updateWarehouseSchema>,
  ) {
    return this.inv.updateWarehouse(actor(), id, body);
  }

  // ---------------------------------------------------------------- stock entries

  @Get('stock-entries')
  @RequirePermission('inventory:stock_entry:read')
  listStockEntries(@Query(new ZodValidationPipe(entryQuery)) q: z.infer<typeof entryQuery>) {
    const a = actor();
    return this.inv.listStockEntries(a.tenantId, q, a.branchScope);
  }

  @Get('stock-entries/:id')
  @RequirePermission('inventory:stock_entry:read')
  getStockEntry(@Param('id', uuid) id: string) {
    const a = actor();
    return this.inv.getStockEntry(a.tenantId, id, a.branchScope);
  }

  @Post('stock-entries')
  @RequirePermission('inventory:stock_entry:create')
  createStockEntry(
    @Body(new ZodValidationPipe(stockEntrySchema)) body: z.infer<typeof stockEntrySchema>,
    @Headers('idempotency-key') idem?: string,
  ) {
    return this.inv.createStockEntry(actor(), body, idemKey(idem));
  }

  // ---------------------------------------------------------------- reports

  @Get('reports/stock-balance')
  @RequirePermission('inventory:item:read')
  async stockBalance(
    @Query(new ZodValidationPipe(balanceQuery)) q: z.infer<typeof balanceQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    if (q.format === 'xlsx' || q.format === 'pdf') {
      if (!a.permissions.has('inventory:item:export')) {
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      }
      const out = await this.reports.exportStockBalance(a.tenantId, q, q.format, a.branchScope);
      res.setHeader('Content-Type', out.mime);
      res.setHeader('Content-Disposition', `attachment; filename="stock-balance.${out.ext}"`);
      res.end(out.buf);
      return;
    }
    return this.reports.stockBalance(a.tenantId, q, a.branchScope);
  }

  @Get('reports/stock-ledger')
  @RequirePermission('inventory:item:read')
  async stockLedger(
    @Query(new ZodValidationPipe(ledgerQuery)) q: z.infer<typeof ledgerQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    if (q.format === 'xlsx' || q.format === 'pdf') {
      if (!a.permissions.has('inventory:item:export')) {
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      }
      const out = await this.reports.exportStockLedger(a.tenantId, q, q.format, a.branchScope);
      res.setHeader('Content-Type', out.mime);
      res.setHeader('Content-Disposition', `attachment; filename="stock-ledger.${out.ext}"`);
      res.end(out.buf);
      return;
    }
    return this.reports.stockLedger(a.tenantId, q, a.branchScope);
  }

  @Get('reports/low-stock')
  @RequirePermission('inventory:item:read')
  lowStock() {
    return this.reports.lowStock(actor().tenantId);
  }

  @Get('reports/expiring')
  @RequirePermission('inventory:item:read')
  expiring(@Query(new ZodValidationPipe(expiringQuery)) q: z.infer<typeof expiringQuery>) {
    return this.reports.expiring(actor().tenantId, q.days ? Number(q.days) : 30);
  }

  @Get('reports/item-profitability')
  @RequirePermission('inventory:item:read')
  itemProfitability(@Query(new ZodValidationPipe(profitQuery)) q: z.infer<typeof profitQuery>) {
    return this.reports.itemProfitability(actor().tenantId, q);
  }
}
