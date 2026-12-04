import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { fundingProductKeySchema } from '@barakah/contracts';
import { z } from 'zod';
import { RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { FundingService } from './funding.service.js';

const uuid = new ParseUUIDPipe();

const createDraftSchema = z
  .object({
    productKey: fundingProductKeySchema,
  })
  .strict();

const updateDraftSchema = z
  .object({
    answers: z.record(z.unknown()),
  })
  .strict();

const submitSchema = z
  .object({
    answers: z.record(z.unknown()).optional(),
  })
  .strict();

const respondSchema = z
  .object({
    response: z.string().trim().min(2).max(3000),
  })
  .strict();

const withdrawSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

const supplierRequestSchema = z
  .object({
    applicationId: z.string().uuid().optional(),
    supplierName: z.string().trim().min(2).max(200),
    contactPerson: z.string().trim().max(150).optional(),
    phone: z.string().trim().max(60).optional(),
    email: z.string().trim().max(254).optional(),
    category: z.string().trim().min(2).max(100),
    location: z.string().trim().max(250).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

@Controller('funding')
export class FundingController {
  constructor(@Inject(FundingService) private readonly funding: FundingService) {}

  @Get('catalogue')
  @RequirePermission('funding:readiness:read')
  catalogue() {
    const a = actor();
    return this.funding.getCatalogue(a.tenantId, a.userId);
  }

  @Get('verified-vendors')
  @RequirePermission('funding:application:read')
  verifiedVendors(@Query('q') q?: string) {
    return this.funding.listVerifiedVendors(actor().tenantId, q);
  }

  @Get('supplier-registration-requests')
  @RequirePermission('funding:application:read')
  listSupplierRequests() {
    return this.funding.listSupplierRequestsForTenant(actor().tenantId);
  }

  @Post('supplier-registration-requests')
  @RequirePermission('funding:application:create')
  createSupplierRequest(
    @Body(new ZodValidationPipe(supplierRequestSchema))
    body: z.infer<typeof supplierRequestSchema>,
  ) {
    const a = actor();
    return this.funding.requestSupplierRegistration(a.tenantId, a.userId, body);
  }

  @Get('applications')
  @RequirePermission('funding:application:read')
  listApplications() {
    return this.funding.listApplications(actor().tenantId);
  }

  @Get('applications/:id')
  @RequirePermission('funding:application:read')
  getApplication(@Param('id', uuid) id: string) {
    return this.funding.getApplication(actor().tenantId, id);
  }

  @Post('applications')
  @RequirePermission('funding:application:create')
  createDraft(
    @Body(new ZodValidationPipe(createDraftSchema)) body: z.infer<typeof createDraftSchema>,
  ) {
    const a = actor();
    return this.funding.createDraft(a.tenantId, a.userId, body.productKey);
  }

  @Patch('applications/:id')
  @RequirePermission('funding:application:create')
  updateDraft(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateDraftSchema)) body: z.infer<typeof updateDraftSchema>,
  ) {
    if (!body || typeof body.answers !== 'object' || Array.isArray(body.answers)) {
      throw new DomainError('VALIDATION_ERROR', 422, 'answers object is required.');
    }
    const a = actor();
    return this.funding.updateDraft(a.tenantId, a.userId, id, body.answers);
  }

  @Post('applications/:id/submit')
  @HttpCode(200)
  @RequirePermission('funding:application:create')
  submit(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(submitSchema)) body: z.infer<typeof submitSchema>,
  ) {
    const a = actor();
    return this.funding.submit(a.tenantId, a.userId, id, body?.answers);
  }

  @Post('applications/:id/respond')
  @HttpCode(200)
  @RequirePermission('funding:application:create')
  respond(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(respondSchema)) body: z.infer<typeof respondSchema>,
  ) {
    const a = actor();
    return this.funding.respondToInfoRequest(a.tenantId, a.userId, id, body.response);
  }

  @Post('applications/:id/confirm-correction')
  @HttpCode(200)
  @RequirePermission('funding:application:create')
  confirmCorrection(@Param('id', uuid) id: string) {
    const a = actor();
    return this.funding.confirmMaterialCorrection(a.tenantId, a.userId, id);
  }

  @Post('applications/:id/withdraw')
  @HttpCode(200)
  @RequirePermission('funding:application:create')
  withdraw(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(withdrawSchema)) body: z.infer<typeof withdrawSchema>,
  ) {
    const a = actor();
    return this.funding.withdraw(a.tenantId, a.userId, id, body?.reason);
  }
}
