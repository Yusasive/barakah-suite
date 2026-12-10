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
import {
  createDisputeSchema,
  createFundingApplicationSchema,
  fundingProductKeySchema,
  submitFundingApplicationSchema,
  updateFundingApplicationSchema,
} from '@barakah/contracts';
import { z } from 'zod';
import { RequirePermission } from '../access/require.decorators.js';
import { FundingService as AfcrFundingService } from '../amanah/funding.service.js';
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
    answers: z.record(z.string(), z.unknown()),
  })
  .strict();

const submitSchema = z
  .object({
    answers: z.record(z.string(), z.unknown()).optional(),
    /** the version of the Funding Terms the consent window showed */
    termsVersion: z.string().trim().max(60).optional(),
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
  constructor(
    @Inject(FundingService) private readonly funding: FundingService,
    @Inject(AfcrFundingService) private readonly afcr: AfcrFundingService,
  ) {}

  @Get('partners')
  @RequirePermission('funding:readiness:read')
  async listPartners() {
    return { partners: await this.afcr.listPartners(actor().tenantId) };
  }

  @Get('overview')
  @RequirePermission('funding:readiness:read')
  async overview() {
    return this.afcr.getOverview(actor().tenantId);
  }

  @Post('disputes')
  @RequirePermission('funding:application:create')
  async createDispute(@Body() body: unknown) {
    const parsed = createDisputeSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid dispute submission.',
      );
    }
    const who = actor();
    return this.afcr.createDispute(who.tenantId, who.userId, parsed.data);
  }

  // ---- 8-Product Halal Finance Catalogue & Applications ---------------------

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
  async createApplication(@Body() raw: unknown) {
    const a = actor();
    if (raw && typeof raw === 'object' && 'productKey' in (raw as Record<string, unknown>)) {
      const parsed = createDraftSchema.safeParse(raw);
      if (!parsed.success) {
        throw new DomainError(
          'VALIDATION_ERROR',
          422,
          parsed.error.issues[0]?.message ?? 'Invalid product key.',
        );
      }
      return this.funding.createDraft(a.tenantId, a.userId, parsed.data.productKey);
    }
    const parsedAfcr = createFundingApplicationSchema.safeParse(raw ?? {});
    if (!parsedAfcr.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsedAfcr.error.issues[0]?.message ?? 'Invalid financing application.',
      );
    }
    const consenting = parsedAfcr.data.submit && parsedAfcr.data.consentGranted;
    // checked before anything is saved: never submit on terms the business did not see
    const version = consenting
      ? await this.funding.termsVersionToAgree(parsedAfcr.data.termsVersion)
      : undefined;
    const res = await this.afcr.createApplication(a.tenantId, a.userId, parsedAfcr.data);
    if (version) await this.funding.setFinancialConsent(a.tenantId, a.userId, true, version);
    return res;
  }

  @Patch('applications/:id')
  @RequirePermission('funding:application:create')
  async updateApplication(@Param('id', uuid) id: string, @Body() raw: unknown) {
    const a = actor();
    if (await this.funding.hasApplication(a.tenantId, id)) {
      const parsed = updateDraftSchema.safeParse(raw ?? {});
      if (!parsed.success) {
        throw new DomainError(
          'VALIDATION_ERROR',
          422,
          parsed.error.issues[0]?.message ?? 'answers object is required.',
        );
      }
      return this.funding.updateDraft(a.tenantId, a.userId, id, parsed.data.answers);
    }
    const parsedAfcr = updateFundingApplicationSchema.safeParse(raw ?? {});
    if (!parsedAfcr.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsedAfcr.error.issues[0]?.message ?? 'Invalid application update.',
      );
    }
    return this.afcr.updateApplication(a.tenantId, id, parsedAfcr.data);
  }

  @Post('applications/:id/submit')
  @HttpCode(200)
  @RequirePermission('funding:application:create')
  async submit(@Param('id', uuid) id: string, @Body() raw: unknown) {
    const a = actor();
    if (await this.funding.hasApplication(a.tenantId, id)) {
      const parsed = submitSchema.safeParse(raw ?? {});
      if (!parsed.success) {
        throw new DomainError(
          'VALIDATION_ERROR',
          422,
          parsed.error.issues[0]?.message ?? 'Invalid submission payload.',
        );
      }
      const version = await this.funding.termsVersionToAgree(parsed.data.termsVersion);
      const res = await this.funding.submit(a.tenantId, a.userId, id, parsed.data.answers);
      await this.funding.setFinancialConsent(a.tenantId, a.userId, true, version);
      return res;
    }
    const parsedAfcr = submitFundingApplicationSchema.safeParse(raw ?? {});
    if (!parsedAfcr.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsedAfcr.error.issues[0]?.message ?? 'Notice acknowledgement and consent are required.',
      );
    }
    const version = await this.funding.termsVersionToAgree(parsedAfcr.data.termsVersion);
    const res = await this.afcr.submitApplication(a.tenantId, a.userId, id, parsedAfcr.data);
    await this.funding.setFinancialConsent(a.tenantId, a.userId, true, version);
    return res;
  }

  @Get('financial-consent')
  @RequirePermission('funding:readiness:read')
  getFinancialConsent() {
    return this.funding.getFinancialConsent(actor().tenantId);
  }

  @Post('financial-consent')
  @HttpCode(200)
  @RequirePermission('funding:application:create')
  async setFinancialConsent(
    @Body(
      new ZodValidationPipe(
        z.object({ granted: z.boolean(), version: z.string().max(60).optional() }).strict(),
      ),
    )
    body: {
      granted: boolean;
      version?: string;
    },
  ) {
    const a = actor();
    const version = body.granted ? await this.funding.termsVersionToAgree(body.version) : undefined;
    return this.funding.setFinancialConsent(a.tenantId, a.userId, body.granted, version);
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
  async withdraw(@Param('id', uuid) id: string, @Body() raw: unknown) {
    const a = actor();
    if (await this.funding.hasApplication(a.tenantId, id)) {
      const parsed = withdrawSchema.safeParse(raw ?? {});
      if (!parsed.success) {
        throw new DomainError('VALIDATION_ERROR', 422, 'Invalid withdrawal payload.');
      }
      return this.funding.withdraw(a.tenantId, a.userId, id, parsed.data.reason);
    }
    return this.afcr.withdrawApplication(a.tenantId, id);
  }
}
