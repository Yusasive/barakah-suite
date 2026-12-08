import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  activateVendorSubscriptionSchema,
  createVendorComplaintSchema,
  createVendorReviewSchema,
  toggleVendorInventorySyncSchema,
  updateVendorEnquirySchema,
  VENDOR_SORT_OPTIONS,
  type VendorSortOption,
} from '@barakah/contracts';
import { RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { actor } from '../org/org.guards.js';
import { VendorService } from './vendor.service.js';

const uuid = new ParseUUIDPipe();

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
      vendorOnly: Boolean(body.vendorOnly),
    });
  }

  @Get('subscription')
  @RequirePermission('dashboard:overview:read')
  async subscription() {
    return this.vendor.getSubscription(actor().tenantId);
  }

  @Post('subscription/activate')
  @RequirePermission('org:settings:edit')
  async activateSubscription(@Body() body: unknown) {
    const parsed = activateVendorSubscriptionSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid vendor subscription payload.',
      );
    }
    return this.vendor.activateSubscription(actor().tenantId, parsed.data);
  }

  @Post('inventory-sync')
  @RequirePermission('org:settings:edit')
  async toggleInventorySync(@Body() body: unknown) {
    const parsed = toggleVendorInventorySyncSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid inventory sync request.',
      );
    }
    return this.vendor.toggleInventorySync(
      actor().tenantId,
      parsed.data.itemId,
      parsed.data.publishToVendorNetwork,
    );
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

  @Get('enquiries')
  @RequirePermission('dashboard:overview:read')
  async listEnquiries() {
    return this.vendor.listEnquiries(actor().tenantId);
  }

  @Patch('enquiries/:id')
  @RequirePermission('dashboard:overview:read')
  async updateEnquiry(@Param('id', uuid) id: string, @Body() body: unknown) {
    const parsed = updateVendorEnquirySchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid quotation update.',
      );
    }
    return this.vendor.updateEnquiry(actor().tenantId, id, parsed.data);
  }

  @Get('analytics')
  @RequirePermission('dashboard:overview:read')
  async analytics() {
    return this.vendor.getAnalytics(actor().tenantId);
  }

  @Post('upgrade-to-erp')
  @RequirePermission('org:settings:edit')
  async upgradeToErp() {
    return this.vendor.upgradeToErp(actor().tenantId);
  }

  @Get('directory')
  @RequirePermission('accounting:contact:read')
  async directory(
    @Query('q') q?: string,
    @Query('category') category?: string,
    @Query('state') state?: string,
    @Query('minRating') minRating?: string,
    @Query('sort') rawSort?: string,
  ) {
    const sort = VENDOR_SORT_OPTIONS.includes(rawSort as VendorSortOption)
      ? (rawSort as VendorSortOption)
      : 'recommended';
    return this.vendor.searchDirectory(actor().tenantId, {
      q,
      category,
      state,
      minRating: minRating ? Number(minRating) : undefined,
      sort,
    });
  }

  @Post('directory/:vendorId/add-supplier')
  @RequirePermission('accounting:contact:create')
  async addSupplier(@Param('vendorId', uuid) vendorId: string) {
    return this.vendor.addToSuppliers(actor().tenantId, vendorId);
  }

  @Post('directory/:vendorId/enquiries')
  @RequirePermission('accounting:contact:read')
  async createEnquiry(
    @Param('vendorId', uuid) vendorId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const message = String(body.message ?? '').trim();
    if (message.length < 4) {
      throw new DomainError('VALIDATION_ERROR', 400, 'Please enter your quotation requirements.');
    }
    const who = actor();
    return this.vendor.createEnquiry(who.tenantId, who.userId, vendorId, {
      quantity: typeof body.quantity === 'number' ? body.quantity : 1,
      deliveryLocation:
        typeof body.deliveryLocation === 'string' ? body.deliveryLocation : undefined,
      productId: typeof body.productId === 'string' ? body.productId : undefined,
      message,
    });
  }

  @Get('directory/:vendorId/catalogue')
  @RequirePermission('accounting:contact:read')
  async catalogue(@Param('vendorId', uuid) vendorId: string) {
    return this.vendor.vendorCatalogue(actor().tenantId, vendorId);
  }

  @Get('directory/:vendorId/reviews')
  @RequirePermission('accounting:contact:read')
  async listReviews(@Param('vendorId', uuid) vendorId: string) {
    return this.vendor.listVendorReviews(actor().tenantId, vendorId);
  }

  @Post('directory/:vendorId/reviews')
  @RequirePermission('accounting:contact:read')
  async createReview(@Param('vendorId', uuid) vendorId: string, @Body() body: unknown) {
    const parsed = createVendorReviewSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid review payload.',
      );
    }
    const who = actor();
    return this.vendor.createReview(who.tenantId, who.userId, vendorId, parsed.data);
  }

  @Post('directory/:vendorId/complaints')
  @RequirePermission('accounting:contact:read')
  async createComplaint(@Param('vendorId', uuid) vendorId: string, @Body() body: unknown) {
    const parsed = createVendorComplaintSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid complaint submission.',
      );
    }
    const who = actor();
    return this.vendor.createComplaint(who.tenantId, who.userId, vendorId, parsed.data);
  }
}
