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
  Res,
} from '@nestjs/common';
import { z } from 'zod';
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
import { IslamicExtensionsService } from './islamic-extensions.service.js';
import { IslamicService } from './islamic.service.js';

const koboStr = z.string().regex(/^\d{1,15}$/, 'Amount in kobo');
const isoDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

const createRemittanceSchema = z
  .object({
    assessmentId: z.string().uuid().optional(),
    assessmentNo: z.string().trim().max(40).optional(),
    foundationId: z.string().uuid(),
    amountKobo: koboStr,
    zakahDueKobo: koboStr.optional(),
    method: z.enum(['bank_transfer', 'cash', 'cheque']),
    paymentDate: isoDateStr,
    hijriYear: z.coerce.number().int().min(1400).max(1600),
    evidenceReference: z.string().trim().max(120).optional(),
  })
  .strict();

const createTakafulPolicySchema = z
  .object({
    providerId: z.string().uuid(),
    programmeName: z.string().trim().min(2).max(150),
    coverageType: z.enum(['general', 'family', 'motor', 'marine', 'fire', 'cargo', 'micro']),
    contributionKobo: koboStr,
    coverageAmountKobo: koboStr,
    startDate: isoDateStr,
    endDate: isoDateStr,
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

const createHalalContractSchema = z
  .object({
    title: z.string().trim().min(2).max(160),
    contractType: z.enum([
      'murabahah',
      'ijarah',
      'mudarabah',
      'musharakah',
      'istisna',
      'salam',
      'wakalah',
      'qard_hasan',
    ]),
    counterpartyName: z.string().trim().min(2).max(160),
    amountKobo: koboStr,
    startDate: isoDateStr,
    endDate: isoDateStr.optional(),
    termsSummary: z.string().trim().min(4).max(2000),
  })
  .strict();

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
  constructor(
    @Inject(IslamicService) private readonly islamic: IslamicService,
    @Inject(IslamicExtensionsService) private readonly ext: IslamicExtensionsService,
  ) {}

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

  /** The Zakah calculator's working as a PDF or Word document; nothing is saved. */
  @Post('zakah/calculator/export')
  @HttpCode(200)
  @RequirePermission('islamic:zakah:read')
  async zakahCalculatorExport(@Body() body: unknown, @Res() res: Response) {
    const data = check(
      z
        .object({
          format: z.enum(['pdf', 'doc']),
          standard: z.enum(['gold', 'silver']).optional(),
          // kobo, as whole numbers
          values: z.record(
            z.string().max(20),
            z.string().regex(/^\d{1,18}$/, 'Amounts must be whole kobo'),
          ),
        })
        .strict()
        .safeParse(body ?? {}),
      'Invalid calculation.',
    );
    const file = await this.islamic.zakahCalculatorExport(actor().tenantId, data, data.format);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.content);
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

  // ---------------------------------------------------------------- Zakah Remittances, Takaful & Contracts

  @Get('zakah/foundations')
  @RequirePermission('islamic:zakah:read')
  listFoundations() {
    return this.ext.listZakahFoundations(actor().tenantId);
  }

  @Get('zakah/remittances')
  @RequirePermission('islamic:zakah:read')
  listRemittances() {
    return this.ext.listZakahRemittances(actor().tenantId);
  }

  @Post('zakah/remittances')
  @RequirePermission('islamic:zakah:create')
  createRemittance(@Body() body: unknown) {
    const data = check(createRemittanceSchema.safeParse(body ?? {}), 'Invalid Zakah remittance.');
    const who = actor();
    return this.ext.createZakahRemittance(who.tenantId, who.userId, data);
  }

  @Get('takaful')
  @RequirePermission('islamic:zakah:read')
  listTakaful() {
    return this.ext.listTakaful(actor().tenantId);
  }

  @Post('takaful/policies')
  @RequirePermission('islamic:fund:create')
  createTakafulPolicy(@Body() body: unknown) {
    const data = check(createTakafulPolicySchema.safeParse(body ?? {}), 'Invalid Takaful policy.');
    const who = actor();
    return this.ext.createTakafulPolicy(who.tenantId, who.userId, data);
  }

  @Patch('takaful/policies/:id')
  @RequirePermission('islamic:fund:edit')
  updateTakafulPolicy(
    @Param('id', uuid) id: string,
    @Body() body: { status?: 'draft' | 'active' | 'expired' | 'cancelled' },
  ) {
    const status =
      body.status === 'draft' ||
      body.status === 'active' ||
      body.status === 'expired' ||
      body.status === 'cancelled'
        ? body.status
        : 'active';
    return this.ext.updateTakafulPolicyStatus(actor().tenantId, id, status);
  }

  @Get('contracts')
  @RequirePermission('islamic:zakah:read')
  listContracts() {
    return this.ext.listHalalContracts(actor().tenantId);
  }

  @Post('contracts')
  @RequirePermission('islamic:fund:create')
  createContract(@Body() body: unknown) {
    const data = check(createHalalContractSchema.safeParse(body ?? {}), 'Invalid Halal contract.');
    const who = actor();
    return this.ext.createHalalContract(who.tenantId, who.userId, data);
  }

  @Patch('contracts/:id')
  @RequirePermission('islamic:fund:edit')
  updateContract(
    @Param('id', uuid) id: string,
    @Body()
    body: {
      status?: 'draft' | 'under_review' | 'approved' | 'active' | 'completed' | 'terminated';
      shariahReviewed?: boolean;
    },
  ) {
    return this.ext.updateHalalContract(actor().tenantId, id, body ?? {});
  }
}
