import { Body, Controller, Get, Inject, Param, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { actor } from '../org/org.guards.js';
import { VendorService } from './vendor.service.js';

@Controller('vendor')
export class VendorController {
  constructor(@Inject(VendorService) private readonly vendor: VendorService) {}

  @Get('me')
  @RequirePermission('dashboard:overview:read')
  async me() {
    return this.vendor.getMyVendor(actor().tenantId);
  }

  @Post('onboard')
  @RequirePermission('org:settings:edit')
  async onboard(@Body() body: Record<string, unknown>) {
    const tradingName = String(body.tradingName ?? '').trim();
    const category = String(body.category ?? '').trim();
    if (tradingName.length < 2 || category.length < 2) {
      throw new DomainError('VALIDATION_ERROR', 400, 'Trading name and category are required.');
    }
    const tier =
      body.tier === 'standard' || body.tier === 'premium' ? body.tier : ('basic' as const);
    const businessType = String(body.businessType ?? 'wholesaler');
    const who = actor();
    return this.vendor.onboard(who.tenantId, who.userId, {
      tradingName,
      businessType,
      category,
      description: typeof body.description === 'string' ? body.description : undefined,
      contactPhone: typeof body.contactPhone === 'string' ? body.contactPhone : undefined,
      whatsappPhone: typeof body.whatsappPhone === 'string' ? body.whatsappPhone : undefined,
      contactEmail: typeof body.contactEmail === 'string' ? body.contactEmail : undefined,
      state: typeof body.state === 'string' ? body.state : undefined,
      address: typeof body.address === 'string' ? body.address : undefined,
      tier,
    });
  }

  @Post('products')
  @RequirePermission('org:settings:edit')
  async upsertProduct(@Body() body: Record<string, unknown>) {
    const sku = String(body.sku ?? '').trim();
    const name = String(body.name ?? '').trim();
    const category = String(body.category ?? '').trim();
    if (!sku || name.length < 2 || category.length < 2) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        'SKU, product name, and category are required.',
      );
    }
    const pricingMode =
      body.pricingMode === 'range' || body.pricingMode === 'quote' ? body.pricingMode : 'fixed';
    return this.vendor.upsertProduct(actor().tenantId, {
      id: typeof body.id === 'string' ? body.id : undefined,
      sku,
      name,
      category,
      description: typeof body.description === 'string' ? body.description : undefined,
      pricingMode,
      unitPrice: typeof body.unitPrice === 'number' ? body.unitPrice : null,
      minOrderQty: typeof body.minOrderQty === 'number' ? body.minOrderQty : 1,
      unitLabel: typeof body.unitLabel === 'string' ? body.unitLabel : 'unit',
      availableQty: typeof body.availableQty === 'number' ? body.availableQty : 0,
      isService: Boolean(body.isService),
      syncFromInventory: Boolean(body.syncFromInventory),
      status:
        body.status === 'draft' || body.status === 'hidden' || body.status === 'archived'
          ? body.status
          : 'published',
    });
  }

  @Get('directory')
  @RequirePermission('accounting:contact:read')
  async directory(
    @Query('q') q?: string,
    @Query('category') category?: string,
    @Query('state') state?: string,
    @Query('minRating') minRating?: string,
  ) {
    return this.vendor.searchDirectory(actor().tenantId, {
      q,
      category,
      state,
      minRating: minRating ? Number(minRating) : undefined,
    });
  }

  @Post('directory/:vendorId/add-supplier')
  @RequirePermission('accounting:contact:create')
  async addSupplier(@Param('vendorId') vendorId: string) {
    return this.vendor.addToSuppliers(actor().tenantId, vendorId);
  }

  @Post('directory/:vendorId/enquiries')
  @RequirePermission('accounting:contact:read')
  async createEnquiry(@Param('vendorId') vendorId: string, @Body() body: Record<string, unknown>) {
    const message = String(body.message ?? '').trim();
    if (message.length < 4) {
      throw new DomainError('VALIDATION_ERROR', 400, 'Please enter your quotation requirements.');
    }
    const who = actor();
    return this.vendor.createEnquiry(who.tenantId, who.userId, vendorId, {
      quantity: typeof body.quantity === 'number' ? body.quantity : 1,
      deliveryLocation:
        typeof body.deliveryLocation === 'string' ? body.deliveryLocation : undefined,
      message,
    });
  }
}
