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
  createFundAllocationSchema,
  foundationAccreditationSchema,
  foundationFeatureRequestSchema,
  foundationPeriodSchema,
  ISLAMIC_FUND_TYPES,
  type IslamicFundType,
  updateBeneficiarySchema,
  updateIslamicDonorSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { actor } from '../org/org.guards.js';
import { defaultPeriod } from './foundation-logic.js';
import { FoundationService } from './foundation.service.js';

const uuid = new ParseUUIDPipe();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function check<T>(
  r:
    | { success: true; data: T }
    | { success: false; error: { issues: Array<{ message?: string }> } },
  msg: string,
): T {
  if (!r.success) throw new DomainError('VALIDATION_ERROR', 400, r.error.issues[0]?.message ?? msg);
  return r.data;
}

/** Same rule as the Halal Finance screens: only people who handle donor data see who gave anonymously. */
function seesAnonymousDonors(): boolean {
  const who = actor();
  return who.permissions.has('islamic:donation:export') || who.permissions.has('islamic:fund:edit');
}

/**
 * The Zakah & Waqf workspace for NGOs, foundations and Islamic charities. Only plans with the 'foundation' module
 * (the Zakah & Waqf plan) reach these routes; the records themselves are the Halal Finance ones under /islamic.
 */
@Controller('foundation')
@RequireModule('foundation')
export class FoundationController {
  constructor(@Inject(FoundationService) private readonly svc: FoundationService) {}

  @Get('overview')
  @RequirePermission('islamic:fund:read')
  overview() {
    return this.svc.overview(actor().tenantId, seesAnonymousDonors());
  }

  @Post('setup')
  @RequirePermission('islamic:fund:create')
  setup() {
    const who = actor();
    return this.svc.setupStandardFunds(who.tenantId, who.userId);
  }

  // ---------------------------------------------------------------- Donors & donations

  @Get('donors')
  @RequirePermission('islamic:donation:read')
  donors() {
    return this.svc.listDonors(actor().tenantId, seesAnonymousDonors());
  }

  @Get('donors/:id')
  @RequirePermission('islamic:donation:read')
  donor(@Param('id', uuid) id: string) {
    return this.svc.getDonor(actor().tenantId, id, seesAnonymousDonors());
  }

  @Patch('donors/:id')
  @RequirePermission('islamic:donation:edit')
  updateDonor(@Param('id', uuid) id: string, @Body() body: unknown) {
    const data = check(updateIslamicDonorSchema.safeParse(body ?? {}), 'Invalid donor.');
    return this.svc.updateDonor(actor().tenantId, id, data);
  }

  @Get('donations')
  @RequirePermission('islamic:donation:read')
  donations(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('fundId') fundId?: string,
    @Query('fundType') fundType?: string,
    @Query('campaignId') campaignId?: string,
  ) {
    const period = check(
      foundationPeriodSchema.safeParse({ from: from || undefined, to: to || undefined }),
      'Invalid dates.',
    );
    if (fundId && !UUID_RE.test(fundId))
      throw new DomainError('VALIDATION_ERROR', 400, 'Invalid fund.');
    if (campaignId && !UUID_RE.test(campaignId))
      throw new DomainError('VALIDATION_ERROR', 400, 'Invalid appeal.');
    if (fundType && !(ISLAMIC_FUND_TYPES as readonly string[]).includes(fundType))
      throw new DomainError('VALIDATION_ERROR', 400, 'Invalid fund type.');
    return this.svc.listDonations(actor().tenantId, seesAnonymousDonors(), {
      ...period,
      fundId: fundId || undefined,
      fundType: fundType || undefined,
      campaignId: campaignId || undefined,
    });
  }

  // ---------------------------------------------------------------- Beneficiaries

  @Get('beneficiaries')
  @RequirePermission('islamic:disbursement:read')
  beneficiaries() {
    return this.svc.listBeneficiaries(actor().tenantId);
  }

  @Get('beneficiaries/:id')
  @RequirePermission('islamic:disbursement:read')
  beneficiary(@Param('id', uuid) id: string) {
    return this.svc.getBeneficiary(actor().tenantId, id);
  }

  @Patch('beneficiaries/:id')
  @RequirePermission('islamic:disbursement:edit')
  updateBeneficiary(@Param('id', uuid) id: string, @Body() body: unknown) {
    const data = check(updateBeneficiarySchema.safeParse(body ?? {}), 'Invalid beneficiary.');
    return this.svc.updateBeneficiary(actor().tenantId, id, data);
  }

  // ---------------------------------------------------------------- Funds by type, allocation

  @Get('funds/:type')
  @RequirePermission('islamic:fund:read')
  fundType(@Param('type') type: string) {
    if (!(ISLAMIC_FUND_TYPES as readonly string[]).includes(type))
      throw new DomainError('NOT_FOUND', 404, 'Unknown fund type.');
    return this.svc.fundTypeSummary(
      actor().tenantId,
      type as IslamicFundType,
      seesAnonymousDonors(),
    );
  }

  @Get('allocations')
  @RequirePermission('islamic:fund:read')
  allocations() {
    return this.svc.allocations(actor().tenantId);
  }

  @Post('allocations')
  @RequirePermission('islamic:fund:create')
  allocate(@Body() body: unknown) {
    const data = check(createFundAllocationSchema.safeParse(body ?? {}), 'Invalid allocation.');
    const who = actor();
    return this.svc.allocate(who.tenantId, who.userId, data);
  }

  // ---------------------------------------------------------------- Reports

  @Get('reports')
  @RequirePermission('islamic:fund:read')
  async reports(@Query('from') from?: string, @Query('to') to?: string) {
    const p = check(
      foundationPeriodSchema.safeParse({ from: from || undefined, to: to || undefined }),
      'Invalid dates.',
    );
    const tenantId = actor().tenantId;
    const d = defaultPeriod(await this.svc.today(tenantId));
    const period = { from: p.from ?? d.from, to: p.to ?? d.to };
    if (period.from > period.to)
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        'The start date must be on or before the end date.',
      );
    return this.svc.reports(tenantId, seesAnonymousDonors(), period);
  }

  // ---------------------------------------------------------------- Accreditation & featuring

  @Get('listing')
  @RequirePermission('islamic:fund:read')
  listing() {
    return this.svc.listing(actor().tenantId);
  }

  @Post('listing/accreditation')
  @RequirePermission('org:settings:edit')
  applyForAccreditation(@Body() body: unknown) {
    const who = actor();
    const data = check(
      foundationAccreditationSchema.safeParse(body),
      'Invalid accreditation details.',
    );
    return this.svc.applyForAccreditation(who.tenantId, who.userId, data);
  }

  @Post('listing/feature')
  @RequirePermission('org:settings:edit')
  requestFeature(@Body() body: unknown) {
    const who = actor();
    const data = check(foundationFeatureRequestSchema.safeParse(body ?? {}), 'Invalid request.');
    return this.svc.requestFeature(who.tenantId, who.userId, data.note);
  }

  @Post('listing/requests/:id/withdraw')
  @RequirePermission('org:settings:edit')
  withdrawListingRequest(@Param('id', uuid) id: string) {
    return this.svc.withdrawListingRequest(actor().tenantId, id);
  }
}
