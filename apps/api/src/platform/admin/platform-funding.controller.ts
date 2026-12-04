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
import { fundingStatusSchema } from '@barakah/contracts';
import type { Response } from 'express';
import { z } from 'zod';
import { AttachmentsService } from '../../attachments/attachments.service.js';
import { Public } from '../../common/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { FundingService } from '../../funding/funding.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need } from './staff-permissions.js';

const uuid = new ParseUUIDPipe();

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
    updatedAnswers: z.record(z.unknown()).optional(),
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
    @Inject(FundingService) private readonly funding: FundingService,
    @Inject(AttachmentsService) private readonly attachments: AttachmentsService,
  ) {}

  @Get('config')
  getConfig(@Req() req: StaffRequest) {
    need(req.staff!, 'funding:review');
    return this.funding.adminGetConfig();
  }

  @Patch('config')
  updateConfig(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(configPatchSchema)) body: z.infer<typeof configPatchSchema>,
  ) {
    need(req.staff!, 'funding:approve');
    return this.funding.adminUpdateConfig(
      { id: req.staff!.id, name: req.staff!.name },
      body,
      req.ip,
    );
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
    return this.funding.adminListApplications({ product, status, from, to, q });
  }

  @Get('applications/:id')
  getApplication(@Req() req: StaffRequest, @Param('id', uuid) id: string) {
    need(req.staff!, 'funding:review');
    return this.funding.adminGetApplication(id);
  }

  @Get('applications/:id/attachments/:attId')
  async downloadAttachment(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Param('attId', uuid) attId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    need(req.staff!, 'funding:review');
    const detail = await this.funding.adminGetApplication(id);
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
    return this.funding.adminStartReview({ id: req.staff!.id, name: req.staff!.name }, id, req.ip);
  }

  @Post('applications/:id/request-info')
  @HttpCode(200)
  requestInfo(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(requestInfoSchema)) body: z.infer<typeof requestInfoSchema>,
  ) {
    need(req.staff!, 'funding:review');
    return this.funding.adminRequestInfo(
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
    return this.funding.adminApprove(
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
    return this.funding.adminDecline(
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
    return this.funding.adminAddNote(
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
    return this.funding.adminLogCorrection(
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
    return this.funding.adminSupplierCheck(
      { id: req.staff!.id, name: req.staff!.name },
      id,
      body,
      req.ip,
    );
  }

  @Get('supplier-requests')
  listSupplierRequests(@Req() req: StaffRequest, @Query('status') status = 'all') {
    need(req.staff!, 'funding:review');
    return this.funding.adminListSupplierRequests(status);
  }

  @Post('supplier-requests/:id/review')
  @HttpCode(200)
  reviewSupplierRequest(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(supplierReviewSchema)) body: z.infer<typeof supplierReviewSchema>,
  ) {
    need(req.staff!, 'funding:review');
    return this.funding.adminReviewSupplierRequest(
      { id: req.staff!.id, name: req.staff!.name },
      id,
      body,
      req.ip,
    );
  }
}
