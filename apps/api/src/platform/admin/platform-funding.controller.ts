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
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  confirmDefaultSchema,
  createDirectFacilitySchema,
  createPartnerSchema,
  decideAfcrAdjustmentSchema,
  disburseFacilitySchema,
  requestAfcrAdjustmentSchema,
  resolveDisputeSchema,
  reviewFundingApplicationSchema,
  updatePartnerSchema,
  verifyRepaymentSchema,
} from '@barakah/contracts';
import { DomainError } from '../../common/domain-error.js';
import { Public } from '../../common/public.decorator.js';
import { PlatformFundingService } from './platform-funding.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need } from './staff-permissions.js';

const uuid = new ParseUUIDPipe();

function parseOrThrow<T>(
  res:
    | { success: true; data: T }
    | { success: false; error: { issues: Array<{ message?: string }> } },
  fallback: string,
): T {
  if (!res.success) {
    throw new DomainError('VALIDATION_ERROR', 400, res.error.issues[0]?.message ?? fallback);
  }
  return res.data;
}

@Controller('admin/funding')
@Public()
@UseGuards(PlatformGuard)
export class PlatformFundingController {
  constructor(@Inject(PlatformFundingService) private readonly funding: PlatformFundingService) {}

  @Get('partners')
  listPartners(@Req() req: StaffRequest) {
    need(req.staff!, 'funding:review');
    return this.funding.listPartners().then((partners) => ({ partners }));
  }

  @Post('partners')
  createPartner(@Req() req: StaffRequest, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(createPartnerSchema.safeParse(body ?? {}), 'Invalid partner.');
    return this.funding.createPartner(req.staff!, data, req.ip);
  }

  @Patch('partners/:id')
  updatePartner(@Req() req: StaffRequest, @Param('id', uuid) id: string, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(updatePartnerSchema.safeParse(body ?? {}), 'Invalid partner update.');
    return this.funding.updatePartner(req.staff!, id, data, req.ip);
  }

  @Get('applications')
  listApplications(@Req() req: StaffRequest, @Query('status') status = 'all') {
    need(req.staff!, 'funding:review');
    return this.funding.listApplications(status).then((applications) => ({ applications }));
  }

  @Post('applications/:id/review')
  @HttpCode(200)
  reviewApplication(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(
      reviewFundingApplicationSchema.safeParse(body ?? {}),
      'Invalid review decision.',
    );
    return this.funding.reviewApplication(req.staff!, id, data, req.ip);
  }

  @Post('applications/:id/disburse')
  @HttpCode(200)
  disburseApplication(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(
      disburseFacilitySchema.safeParse(body ?? {}),
      'Invalid disbursement details.',
    );
    return this.funding.disburseFromApplication(req.staff!, id, data, req.ip);
  }

  @Get('facilities')
  listFacilities(@Req() req: StaffRequest, @Query('status') status = 'all') {
    need(req.staff!, 'funding:review');
    return this.funding.listFacilities(status).then((facilities) => ({ facilities }));
  }

  @Post('facilities')
  createFacility(@Req() req: StaffRequest, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(
      createDirectFacilitySchema.safeParse(body ?? {}),
      'Invalid facility payload.',
    );
    return this.funding.createDirectFacility(req.staff!, data, req.ip);
  }

  @Post('repayments/:repaymentId/verify')
  @HttpCode(200)
  verifyRepayment(
    @Req() req: StaffRequest,
    @Param('repaymentId', uuid) repaymentId: string,
    @Body() body: unknown,
  ) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(
      verifyRepaymentSchema.safeParse(body ?? {}),
      'Invalid repayment verification.',
    );
    return this.funding.verifyRepayment(req.staff!, repaymentId, data, req.ip);
  }

  @Post('facilities/:facilityId/default')
  @HttpCode(200)
  confirmDefault(
    @Req() req: StaffRequest,
    @Param('facilityId', uuid) facilityId: string,
    @Body() body: unknown,
  ) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(
      confirmDefaultSchema.safeParse(body ?? {}),
      'Provide a clear default reason.',
    );
    return this.funding.confirmDefault(req.staff!, facilityId, data, req.ip);
  }

  @Get('disputes')
  listDisputes(@Req() req: StaffRequest, @Query('status') status = 'all') {
    need(req.staff!, 'funding:review');
    return this.funding.listDisputes(status).then((disputes) => ({ disputes }));
  }

  @Post('disputes/:id/resolve')
  @HttpCode(200)
  resolveDispute(@Req() req: StaffRequest, @Param('id', uuid) id: string, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(
      resolveDisputeSchema.safeParse(body ?? {}),
      'Invalid dispute resolution.',
    );
    return this.funding.resolveDispute(req.staff!, id, data, req.ip);
  }

  @Get('adjustments')
  listAdjustments(@Req() req: StaffRequest, @Query('status') status = 'all') {
    need(req.staff!, 'funding:review');
    return this.funding
      .listAdjustments(req.staff!, status)
      .then((adjustments) => ({ adjustments }));
  }

  @Post('adjustments')
  requestAdjustment(@Req() req: StaffRequest, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(
      requestAfcrAdjustmentSchema.safeParse(body ?? {}),
      'Invalid AFCR adjustment request.',
    );
    return this.funding.requestAdjustment(req.staff!, data, req.ip);
  }

  @Post('adjustments/:id/decide')
  @HttpCode(200)
  decideAdjustment(@Req() req: StaffRequest, @Param('id', uuid) id: string, @Body() body: unknown) {
    need(req.staff!, 'funding:approve_override');
    const data = parseOrThrow(
      decideAfcrAdjustmentSchema.safeParse(body ?? {}),
      'Invalid adjustment decision.',
    );
    return this.funding.decideAdjustment(req.staff!, id, data, req.ip);
  }

  @Post('adjustments/:id/cancel')
  @HttpCode(200)
  cancelAdjustment(@Req() req: StaffRequest, @Param('id', uuid) id: string) {
    need(req.staff!, 'funding:review');
    return this.funding.cancelAdjustment(req.staff!, id, req.ip);
  }
}
