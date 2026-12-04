import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  createBeneficiarySchema,
  createDisbursementSchema,
  createIslamicCampaignSchema,
  createIslamicDonorSchema,
  createIslamicFundSchema,
  createQardHasanLoanSchema,
  createWaqfAssetSchema,
  createZakahAssessmentSchema,
  decideDisbursementSchema,
  recordDonationSchema,
  recordPurificationEntrySchema,
  recordQardHasanRepaymentSchema,
  recordWaqfTransactionSchema,
  recordZakahPaymentSchema,
  updateZakahSettingsSchema,
} from '@barakah/contracts';
import { RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { actor } from '../org/org.guards.js';
import { IslamicService } from './islamic.service.js';

const uuid = new ParseUUIDPipe();

function check<T>(
  r:
    | { success: true; data: T }
    | { success: false; error: { issues: Array<{ message?: string }> } },
  msg: string,
): T {
  if (!r.success) throw new DomainError('VALIDATION_ERROR', 400, r.error.issues[0]?.message ?? msg);
  return r.data;
}

@Controller('islamic')
export class IslamicController {
  constructor(@Inject(IslamicService) private readonly islamic: IslamicService) {}

  @Get('dashboard')
  @RequirePermission('islamic:zakah:read')
  dashboard() {
    return this.islamic.getDashboard(actor().tenantId);
  }

  @Post('purification')
  @RequirePermission('islamic:fund:create')
  recordPurification(@Body() body: unknown) {
    const data = check(
      recordPurificationEntrySchema.safeParse(body ?? {}),
      'Invalid purification entry.',
    );
    const who = actor();
    return this.islamic.recordPurification(who.tenantId, who.userId, data);
  }

  // ---------------------------------------------------------------- Zakah

  @Get('zakah')
  @RequirePermission('islamic:zakah:read')
  zakahOverview() {
    return this.islamic.getZakahOverview(actor().tenantId);
  }

  @Patch('zakah/settings')
  @RequirePermission('islamic:zakah:edit')
  updateZakahSettings(@Body() body: unknown) {
    const data = check(updateZakahSettingsSchema.safeParse(body ?? {}), 'Invalid Zakah settings.');
    return this.islamic.updateZakahSettings(actor().tenantId, data);
  }

  @Post('zakah/assessments')
  @RequirePermission('islamic:zakah:create')
  createZakahAssessment(@Body() body: unknown) {
    const data = check(
      createZakahAssessmentSchema.safeParse(body ?? {}),
      'Invalid Zakah assessment.',
    );
    const who = actor();
    return this.islamic.createZakahAssessment(who.tenantId, who.userId, data);
  }

  @Post('zakah/assessments/:id/approve')
  @RequirePermission('islamic:zakah:approve')
  approveZakahAssessment(@Param('id', uuid) id: string) {
    const who = actor();
    return this.islamic.approveZakahAssessment(who.tenantId, who.userId, id);
  }

  @Post('zakah/assessments/:id/payments')
  @RequirePermission('islamic:zakah:create')
  recordZakahPayment(@Param('id', uuid) id: string, @Body() body: unknown) {
    const data = check(recordZakahPaymentSchema.safeParse(body ?? {}), 'Invalid Zakah payment.');
    const who = actor();
    return this.islamic.recordZakahPayment(who.tenantId, who.userId, id, data);
  }

  @Get('zakah/assessments/:id/certificate.pdf')
  @RequirePermission('islamic:zakah:read')
  async zakahCertificate(@Param('id', uuid) id: string, @Res() res: Response) {
    const buf = await this.islamic.zakahCertificatePdf(actor().tenantId, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="zakah-${id}.pdf"`);
    res.send(buf);
  }

  // ---------------------------------------------------------------- Funds & Donations

  @Get('funds')
  @RequirePermission('islamic:fund:read')
  fundsOverview() {
    const who = actor();
    const canSeeAnon =
      who.permissions.has('islamic:donation:export') || who.permissions.has('islamic:fund:edit');
    return this.islamic.listFundsOverview(who.tenantId, canSeeAnon);
  }

  @Post('funds')
  @RequirePermission('islamic:fund:create')
  createFund(@Body() body: unknown) {
    const data = check(createIslamicFundSchema.safeParse(body ?? {}), 'Invalid fund payload.');
    const who = actor();
    return this.islamic.createFund(who.tenantId, who.userId, data);
  }

  @Post('donors')
  @RequirePermission('islamic:donation:create')
  createDonor(@Body() body: unknown) {
    const data = check(createIslamicDonorSchema.safeParse(body ?? {}), 'Invalid donor.');
    return this.islamic.createDonor(actor().tenantId, data);
  }

  @Post('campaigns')
  @RequirePermission('islamic:fund:create')
  createCampaign(@Body() body: unknown) {
    const data = check(createIslamicCampaignSchema.safeParse(body ?? {}), 'Invalid campaign.');
    return this.islamic.createCampaign(actor().tenantId, data);
  }

  @Post('donations')
  @RequirePermission('islamic:donation:create')
  recordDonation(@Body() body: unknown) {
    const data = check(recordDonationSchema.safeParse(body ?? {}), 'Invalid donation.');
    const who = actor();
    return this.islamic.recordDonation(who.tenantId, who.userId, data);
  }

  @Get('donations/:id/receipt.pdf')
  @RequirePermission('islamic:donation:read')
  async donationReceipt(@Param('id', uuid) id: string, @Res() res: Response) {
    const buf = await this.islamic.donationReceiptPdf(actor().tenantId, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="donation-${id}.pdf"`);
    res.send(buf);
  }

  @Get('funds/report')
  @RequirePermission('islamic:fund:read')
  fundMovementReport() {
    return this.islamic.getFundMovementReport(actor().tenantId);
  }

  // ---------------------------------------------------------------- Beneficiaries & Disbursements

  @Get('disbursements')
  @RequirePermission('islamic:disbursement:read')
  disbursementsOverview() {
    return this.islamic.listDisbursementsOverview(actor().tenantId);
  }

  @Post('beneficiaries')
  @RequirePermission('islamic:disbursement:create')
  createBeneficiary(@Body() body: unknown) {
    const data = check(createBeneficiarySchema.safeParse(body ?? {}), 'Invalid beneficiary.');
    return this.islamic.createBeneficiary(actor().tenantId, data);
  }

  @Post('disbursements')
  @RequirePermission('islamic:disbursement:create')
  requestDisbursement(@Body() body: unknown) {
    const data = check(createDisbursementSchema.safeParse(body ?? {}), 'Invalid disbursement.');
    const who = actor();
    return this.islamic.requestDisbursement(who.tenantId, who.userId, data);
  }

  @Post('disbursements/:id/decide')
  @RequirePermission('islamic:disbursement:approve')
  decideDisbursement(@Param('id', uuid) id: string, @Body() body: unknown) {
    const data = check(decideDisbursementSchema.safeParse(body ?? {}), 'Invalid decision.');
    const who = actor();
    return this.islamic.decideDisbursement(who.tenantId, who.userId, id, data);
  }

  @Post('disbursements/:id/pay')
  @RequirePermission('islamic:disbursement:approve')
  payDisbursement(@Param('id', uuid) id: string) {
    const who = actor();
    return this.islamic.payDisbursement(who.tenantId, who.userId, id);
  }

  // ---------------------------------------------------------------- Waqf

  @Get('waqf')
  @RequirePermission('islamic:waqf:read')
  waqfOverview() {
    return this.islamic.listWaqfOverview(actor().tenantId);
  }

  @Post('waqf/assets')
  @RequirePermission('islamic:waqf:create')
  createWaqfAsset(@Body() body: unknown) {
    const data = check(createWaqfAssetSchema.safeParse(body ?? {}), 'Invalid Waqf asset.');
    return this.islamic.createWaqfAsset(actor().tenantId, data);
  }

  @Post('waqf/assets/:id/transactions')
  @RequirePermission('islamic:waqf:create')
  recordWaqfTransaction(@Param('id', uuid) id: string, @Body() body: unknown) {
    const data = check(
      recordWaqfTransactionSchema.safeParse(body ?? {}),
      'Invalid Waqf transaction.',
    );
    const who = actor();
    return this.islamic.recordWaqfTransaction(who.tenantId, who.userId, id, data);
  }

  // ---------------------------------------------------------------- Qard Hasan

  @Get('qard-hasan')
  @RequirePermission('islamic:qard_hasan:read')
  listQardHasan() {
    return this.islamic.listQardHasanLoans(actor().tenantId);
  }

  @Post('qard-hasan')
  @RequirePermission('islamic:qard_hasan:create')
  createQardHasan(@Body() body: unknown) {
    const data = check(createQardHasanLoanSchema.safeParse(body ?? {}), 'Invalid Qard Hasan loan.');
    const who = actor();
    return this.islamic.createQardHasanLoan(who.tenantId, who.userId, data);
  }

  @Post('qard-hasan/:id/repayments')
  @RequirePermission('islamic:qard_hasan:create')
  recordQardRepayment(@Param('id', uuid) id: string, @Body() body: unknown) {
    const data = check(
      recordQardHasanRepaymentSchema.safeParse(body ?? {}),
      'Invalid Qard Hasan repayment.',
    );
    const who = actor();
    return this.islamic.recordQardHasanRepayment(who.tenantId, who.userId, id, data);
  }
}
