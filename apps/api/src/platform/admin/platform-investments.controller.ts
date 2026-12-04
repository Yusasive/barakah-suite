import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  createInvestmentListingSchema,
  reviewInvestmentApplicationSchema,
  signOffInvestmentListingSchema,
} from '@barakah/contracts';
import { DomainError } from '../../common/domain-error.js';
import { Public } from '../../common/public.decorator.js';
import { PlatformInvestmentsService } from './platform-investments.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need } from './staff-permissions.js';

const uuid = new ParseUUIDPipe();

@Controller('admin/investments')
@Public()
@UseGuards(PlatformGuard)
export class PlatformInvestmentsController {
  constructor(
    @Inject(PlatformInvestmentsService) private readonly inv: PlatformInvestmentsService,
  ) {}

  @Get('listings')
  listListings(@Req() req: StaffRequest) {
    need(req.staff!, 'funding:review');
    return this.inv.listListings();
  }

  @Post('listings')
  createListing(@Req() req: StaffRequest, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const parsed = createInvestmentListingSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid listing.',
      );
    }
    return this.inv.createListing(req.staff!, parsed.data, req.ip);
  }

  @Post('listings/:id/sign-off')
  @HttpCode(200)
  signOff(@Req() req: StaffRequest, @Param('id', uuid) id: string, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const parsed = signOffInvestmentListingSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 400, 'Regulatory sign-off reference is required.');
    }
    return this.inv.signOffListing(req.staff!, id, parsed.data, req.ip);
  }

  @Post('listings/:id/publish')
  @HttpCode(200)
  publish(@Req() req: StaffRequest, @Param('id', uuid) id: string) {
    need(req.staff!, 'funding:review');
    return this.inv.publishListing(req.staff!, id, req.ip);
  }

  @Post('listings/:id/close')
  @HttpCode(200)
  close(@Req() req: StaffRequest, @Param('id', uuid) id: string) {
    need(req.staff!, 'funding:review');
    return this.inv.closeListing(req.staff!, id, req.ip);
  }

  @Get('applications')
  listApplications(@Req() req: StaffRequest, @Query('status') status = 'all') {
    need(req.staff!, 'funding:review');
    return this.inv.listApplications(status);
  }

  @Post('applications/:id/review')
  @HttpCode(200)
  reviewApplication(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    need(req.staff!, 'funding:review');
    const parsed = reviewInvestmentApplicationSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 400, 'Invalid review payload.');
    }
    return this.inv.reviewApplication(req.staff!, id, parsed.data, req.ip);
  }
}
