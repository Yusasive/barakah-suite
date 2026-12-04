import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  createDisputeSchema,
  createFundingApplicationSchema,
  submitFundingApplicationSchema,
  updateFundingApplicationSchema,
} from '@barakah/contracts';
import { RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { actor } from '../org/org.guards.js';
import { FundingService } from './funding.service.js';

const uuid = new ParseUUIDPipe();

@Controller('funding')
export class FundingController {
  constructor(@Inject(FundingService) private readonly funding: FundingService) {}

  @Get('partners')
  @RequirePermission('funding:readiness:read')
  async listPartners() {
    return { partners: await this.funding.listPartners(actor().tenantId) };
  }

  @Get('overview')
  @RequirePermission('funding:readiness:read')
  async overview() {
    return this.funding.getOverview(actor().tenantId);
  }

  @Post('applications')
  @RequirePermission('funding:application:create')
  async createApplication(@Body() body: unknown) {
    const parsed = createFundingApplicationSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid financing application.',
      );
    }
    const who = actor();
    return this.funding.createApplication(who.tenantId, who.userId, parsed.data);
  }

  @Patch('applications/:id')
  @RequirePermission('funding:application:edit')
  async updateApplication(@Param('id', uuid) id: string, @Body() body: unknown) {
    const parsed = updateFundingApplicationSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid application update.',
      );
    }
    return this.funding.updateApplication(actor().tenantId, id, parsed.data);
  }

  @Post('applications/:id/submit')
  @RequirePermission('funding:application:create')
  async submitApplication(@Param('id', uuid) id: string, @Body() body: unknown) {
    const parsed = submitFundingApplicationSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Notice acknowledgement and consent are required.',
      );
    }
    const who = actor();
    return this.funding.submitApplication(who.tenantId, who.userId, id, parsed.data);
  }

  @Post('applications/:id/withdraw')
  @RequirePermission('funding:application:edit')
  async withdrawApplication(@Param('id', uuid) id: string) {
    return this.funding.withdrawApplication(actor().tenantId, id);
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
    return this.funding.createDispute(who.tenantId, who.userId, parsed.data);
  }
}
