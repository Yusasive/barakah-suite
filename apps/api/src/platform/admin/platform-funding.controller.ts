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
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  confirmDefaultSchema,
  createDirectFacilitySchema,
  createPartnerSchema,
  decideAfcrAdjustmentSchema,
  disburseFacilitySchema,
  fundingStatusSchema,
  requestAfcrAdjustmentSchema,
  resolveDisputeSchema,
  reviewFundingApplicationSchema,
  updatePartnerSchema,
  verifyRepaymentSchema,
} from '@barakah/contracts';
import type { Response } from 'express';
import { z } from 'zod';
import { AttachmentsService } from '../../attachments/attachments.service.js';
import { DomainError } from '../../common/domain-error.js';
import { Public } from '../../common/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { FundingService } from '../../funding/funding.service.js';
import { PlatformFundingService } from './platform-funding.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need } from './staff-permissions.js';
import { readPage } from './paging.js';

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

const configPatchSchema = z
  .object({
    microMurabahaMaxKobo: z.number().int().positive().optional(),
    microMurabahaSimplified: z.boolean().optional(),
    ijarahLeaseDurations: z.array(z.number().int().positive()).min(1).optional(),
    allowWithdrawalStatuses: z.array(fundingStatusSchema).optional(),
    reviewStages: z.array(z.string().min(1)).min(1).optional(),
    approvalRoles: z.array(z.string().min(1)).min(1).optional(),
  })
  .strict();

const requestInfoSchema = z.object({ message: z.string().trim().min(3).max(3000) }).strict();
const approveSchema = z.object({ note: z.string().trim().max(2000).optional() }).strict();
const declineSchema = z.object({ reason: z.string().trim().min(3).max(2000) }).strict();
const noteSchema = z.object({ note: z.string().trim().min(2).max(3000) }).strict();
const correctionSchema = z
  .object({
    summary: z.string().trim().min(3).max(2000),
    material: z.boolean().default(false),
    updatedAnswers: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
const supplierCheckSchema = z
  .object({
    quotationConfirmed: z.boolean(),
    priceConfirmed: z.boolean(),
    quantityConfirmed: z.boolean(),
    stockAvailableConfirmed: z.boolean(),
    supplierConfirmed: z.boolean(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();
const supplierReviewSchema = z
  .object({
    status: z.enum(['invited', 'verified', 'rejected']),
    reviewNotes: z.string().trim().max(1000).optional(),
  })
  .strict();

@Public()
@UseGuards(PlatformGuard)
@Controller('admin/funding')
export class PlatformFundingController {
  constructor(
    @Inject(PlatformFundingService) private readonly afcr: PlatformFundingService,
    @Inject(FundingService) private readonly flow: FundingService,
    @Inject(AttachmentsService) private readonly attachments: AttachmentsService,
  ) {}

  // ---- 8-Product Funding Flow Queue, Review & Configuration ----------------

  @Get('config')
  getConfig(@Req() req: StaffRequest) {
    need(req.staff!, 'funding:review');
    return this.flow.adminGetConfig();
  }

  @Patch('config')
  updateConfig(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(configPatchSchema)) body: z.infer<typeof configPatchSchema>,
  ) {
    need(req.staff!, 'funding:approve');
    return this.flow.adminUpdateConfig({ id: req.staff!.id, name: req.staff!.name }, body, req.ip);
  }

  @Get('applications')
  listApplications(
    @Req() req: StaffRequest,
    @Query('product') product?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
  ) {
    need(req.staff!, 'funding:review');
    return this.flow.adminListApplications({ product, status, from, to, q });
  }

  @Get('afcr-applications')
  listAfcrApplications(
    @Req() req: StaffRequest,
    @Query('status') status = 'all',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    need(req.staff!, 'funding:review');
    const page = readPage(limit, offset);
    return this.afcr
      .listApplications(status, page)
      .then((r) => ({ applications: r.rows, total: r.total, ...page }));
  }

  @Get('applications/:id')
  getApplication(@Req() req: StaffRequest, @Param('id', uuid) id: string) {
    need(req.staff!, 'funding:review');
    return this.flow.adminGetApplication(id);
  }

  @Get('applications/:id/attachments/:attId')
  async downloadAttachment(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Param('attId', uuid) attId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    need(req.staff!, 'funding:review');
    const detail = await this.flow.adminGetApplication(id);
    const f = await this.attachments.downloadForTenant(
      detail.application.tenantId,
      'funding_application',
      id,
      attId,
    );
    res.setHeader('Content-Type', f.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${f.fileName.replace(/[^\w. -]/g, '_')}"`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(f.content);
  }

  @Post('applications/:id/start-review')
  @HttpCode(200)
  startReview(@Req() req: StaffRequest, @Param('id', uuid) id: string) {
    need(req.staff!, 'funding:review');
    return this.flow.adminStartReview({ id: req.staff!.id, name: req.staff!.name }, id, req.ip);
  }

  @Post('applications/:id/request-info')
  @HttpCode(200)
  requestInfo(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(requestInfoSchema)) body: z.infer<typeof requestInfoSchema>,
  ) {
    need(req.staff!, 'funding:review');
    return this.flow.adminRequestInfo(
      { id: req.staff!.id, name: req.staff!.name },
      id,
      body.message,
      req.ip,
    );
  }

  @Post('applications/:id/approve')
  @HttpCode(200)
  approve(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(approveSchema)) body: z.infer<typeof approveSchema>,
  ) {
    need(req.staff!, 'funding:approve');
    return this.flow.adminApprove(
      { id: req.staff!.id, name: req.staff!.name, role: req.staff!.role },
      id,
      body?.note,
      req.ip,
    );
  }

  @Post('applications/:id/decline')
  @HttpCode(200)
  decline(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(declineSchema)) body: z.infer<typeof declineSchema>,
  ) {
    need(req.staff!, 'funding:approve');
    return this.flow.adminDecline(
      { id: req.staff!.id, name: req.staff!.name, role: req.staff!.role },
      id,
      body.reason,
      req.ip,
    );
  }

  @Post('applications/:id/notes')
  @HttpCode(200)
  addNote(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(noteSchema)) body: z.infer<typeof noteSchema>,
  ) {
    need(req.staff!, 'funding:review');
    return this.flow.adminAddNote(
      { id: req.staff!.id, name: req.staff!.name },
      id,
      body.note,
      req.ip,
    );
  }

  @Post('applications/:id/corrections')
  @HttpCode(200)
  logCorrection(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(correctionSchema)) body: z.infer<typeof correctionSchema>,
  ) {
    need(req.staff!, 'funding:review');
    return this.flow.adminLogCorrection(
      { id: req.staff!.id, name: req.staff!.name },
      id,
      body,
      req.ip,
    );
  }

  @Post('applications/:id/supplier-check')
  @HttpCode(200)
  supplierCheck(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(supplierCheckSchema)) body: z.infer<typeof supplierCheckSchema>,
  ) {
    need(req.staff!, 'funding:review');
    return this.flow.adminSupplierCheck(
      { id: req.staff!.id, name: req.staff!.name },
      id,
      body,
      req.ip,
    );
  }

  @Get('supplier-requests')
  listSupplierRequests(@Req() req: StaffRequest, @Query('status') status = 'all') {
    need(req.staff!, 'funding:review');
    return this.flow.adminListSupplierRequests(status);
  }

  @Post('supplier-requests/:id/review')
  @HttpCode(200)
  reviewSupplierRequest(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(supplierReviewSchema)) body: z.infer<typeof supplierReviewSchema>,
  ) {
    need(req.staff!, 'funding:review');
    return this.flow.adminReviewSupplierRequest(
      { id: req.staff!.id, name: req.staff!.name },
      id,
      body,
      req.ip,
    );
  }

  @Get('partners')
  listPartners(@Req() req: StaffRequest) {
    need(req.staff!, 'funding:review');
    return this.afcr.listPartners().then((partners) => ({ partners }));
  }

  @Post('partners')
  createPartner(@Req() req: StaffRequest, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(createPartnerSchema.safeParse(body ?? {}), 'Invalid partner.');
    return this.afcr.createPartner(req.staff!, data, req.ip);
  }

  @Patch('partners/:id')
  updatePartner(@Req() req: StaffRequest, @Param('id', uuid) id: string, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(updatePartnerSchema.safeParse(body ?? {}), 'Invalid partner update.');
    return this.afcr.updatePartner(req.staff!, id, data, req.ip);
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
    return this.afcr.reviewApplication(req.staff!, id, data, req.ip);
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
    return this.afcr.disburseFromApplication(req.staff!, id, data, req.ip);
  }

  @Get('facilities')
  listFacilities(
    @Req() req: StaffRequest,
    @Query('status') status = 'all',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    need(req.staff!, 'funding:review');
    const page = readPage(limit, offset);
    return this.afcr
      .listFacilities(status, page)
      .then((r) => ({ facilities: r.rows, total: r.total, ...page }));
  }

  @Post('facilities')
  createFacility(@Req() req: StaffRequest, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(
      createDirectFacilitySchema.safeParse(body ?? {}),
      'Invalid facility payload.',
    );
    return this.afcr.createDirectFacility(req.staff!, data, req.ip);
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
    return this.afcr.verifyRepayment(req.staff!, repaymentId, data, req.ip);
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
    return this.afcr.confirmDefault(req.staff!, facilityId, data, req.ip);
  }

  @Get('disputes')
  listDisputes(
    @Req() req: StaffRequest,
    @Query('status') status = 'all',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    need(req.staff!, 'funding:review');
    const page = readPage(limit, offset);
    return this.afcr
      .listDisputes(status, page)
      .then((r) => ({ disputes: r.rows, total: r.total, ...page }));
  }

  @Post('disputes/:id/resolve')
  @HttpCode(200)
  resolveDispute(@Req() req: StaffRequest, @Param('id', uuid) id: string, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(
      resolveDisputeSchema.safeParse(body ?? {}),
      'Invalid dispute resolution.',
    );
    return this.afcr.resolveDispute(req.staff!, id, data, req.ip);
  }

  @Get('adjustments')
  listAdjustments(
    @Req() req: StaffRequest,
    @Query('status') status = 'all',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    need(req.staff!, 'funding:review');
    const page = readPage(limit, offset);
    return this.afcr
      .listAdjustments(req.staff!, status, page)
      .then((r) => ({ adjustments: r.rows, total: r.total, ...page }));
  }

  @Post('adjustments')
  requestAdjustment(@Req() req: StaffRequest, @Body() body: unknown) {
    need(req.staff!, 'funding:review');
    const data = parseOrThrow(
      requestAfcrAdjustmentSchema.safeParse(body ?? {}),
      'Invalid AFCR adjustment request.',
    );
    return this.afcr.requestAdjustment(req.staff!, data, req.ip);
  }

  @Post('adjustments/:id/decide')
  @HttpCode(200)
  decideAdjustment(@Req() req: StaffRequest, @Param('id', uuid) id: string, @Body() body: unknown) {
    need(req.staff!, 'funding:approve_override');
    const data = parseOrThrow(
      decideAfcrAdjustmentSchema.safeParse(body ?? {}),
      'Invalid adjustment decision.',
    );
    return this.afcr.decideAdjustment(req.staff!, id, data, req.ip);
  }

  @Post('adjustments/:id/cancel')
  @HttpCode(200)
  cancelAdjustment(@Req() req: StaffRequest, @Param('id', uuid) id: string) {
    need(req.staff!, 'funding:review');
    return this.afcr.cancelAdjustment(req.staff!, id, req.ip);
  }
}
