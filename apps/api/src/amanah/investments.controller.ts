import { Body, Controller, Get, Inject, Post } from '@nestjs/common';
import {
  createInvestmentApplicationSchema,
  createInvestmentReferralSchema,
} from '@barakah/contracts';
import { RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { actor } from '../org/org.guards.js';
import { InvestmentsService } from './investments.service.js';

@Controller('investments')
export class InvestmentsController {
  constructor(@Inject(InvestmentsService) private readonly investments: InvestmentsService) {}

  @Get('listings')
  @RequirePermission('funding:investment:read')
  listings() {
    return this.investments.listOpenListings(actor().tenantId);
  }

  @Get('providers')
  @RequirePermission('funding:investment:read')
  providers() {
    return this.investments.listProviders(actor().tenantId);
  }

  @Get('referrals')
  @RequirePermission('funding:investment:read')
  referrals() {
    return this.investments.listMyReferrals(actor().tenantId);
  }

  @Post('referrals')
  @RequirePermission('funding:investment:create')
  refer(@Body() body: unknown) {
    const parsed = createInvestmentReferralSchema.safeParse(body ?? {});
    if (!parsed.success)
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Check the details and try again.',
      );
    const who = actor();
    return this.investments.refer(who.tenantId, who.userId, parsed.data);
  }

  @Get('applications')
  @RequirePermission('funding:investment:read')
  myApplications() {
    return this.investments.listMyApplications(actor().tenantId);
  }

  @Post('applications')
  @RequirePermission('funding:investment:create')
  apply(@Body() body: unknown) {
    const parsed = createInvestmentApplicationSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid investment application.',
      );
    }
    const who = actor();
    return this.investments.apply(who.tenantId, who.userId, parsed.data);
  }
}
