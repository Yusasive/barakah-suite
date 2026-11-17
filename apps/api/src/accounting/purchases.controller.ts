import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  applySupplierCreditSchema,
  billSchema,
  cancelSchema,
  payRequisitionSchema,
  requisitionSchema,
  supplierCreditNoteSchema,
  supplierPaymentSchema,
  updateRequisitionSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { ageingDoc } from '../reports/adapters.js';
import { ReportOutput, ReportsService } from '../reports/reports.service.js';
import { PurchasesService } from './purchases.service.js';
import { RequisitionsService } from './requisitions.service.js';
import { fail } from './shared.js';

const uuid = new ParseUUIDPipe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const page = {
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
};
const billQuery = z
  .object({
    status: z.enum(['draft', 'open', 'partially_paid', 'paid', 'overdue', 'cancelled']).optional(),
    contactId: z.string().uuid().optional(),
    from: date.optional(),
    to: date.optional(),
    search: z.string().trim().max(100).optional(),
    ...page,
  })
  .strict();
const paymentQuery = z
  .object({
    contactId: z.string().uuid().optional(),
    status: z.enum(['draft', 'posted']).optional(),
    search: z.string().trim().max(100).optional(),
    ...page,
  })
  .strict();
const asOfQuery = z
  .object({ asOf: date.optional(), format: z.enum(['json', 'xlsx', 'pdf']).optional() })
  .strict();
const reqQuery = z
  .object({
    state: z
      .enum(['draft', 'pending_approval', 'approved', 'rejected', 'paid', 'cancelled'])
      .optional(),
    ...page,
  })
  .strict();

@Controller('accounting')
@RequireModule('accounting')
export class PurchasesController {
  constructor(
    @Inject(PurchasesService) private readonly purchases: PurchasesService,
    @Inject(RequisitionsService) private readonly requisitions: RequisitionsService,
    @Inject(ReportOutput) private readonly out: ReportOutput,
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  // ---- bills: anyone with create may draft; posting (which commits the books) needs approve
  @Get('bills')
  @RequirePermission('accounting:bill:read')
  listBills(@Query(new ZodValidationPipe(billQuery)) q: z.infer<typeof billQuery>) {
    return this.purchases.listBills(actor().tenantId, q);
  }
  @Post('bills')
  @RequirePermission('accounting:bill:create')
  createBill(@Body(new ZodValidationPipe(billSchema)) b: z.infer<typeof billSchema>) {
    return this.purchases.createBill(actor(), b);
  }
  @Get('bills/:id')
  @RequirePermission('accounting:bill:read')
  bill(@Param('id', uuid) id: string) {
    return this.purchases.getBill(actor().tenantId, id);
  }
  @Patch('bills/:id')
  @HttpCode(200)
  @RequirePermission('accounting:bill:edit')
  updateBill(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(billSchema)) b: z.infer<typeof billSchema>,
  ) {
    return this.purchases.updateBill(actor(), id, b);
  }
  @Delete('bills/:id')
  @HttpCode(204)
  @RequirePermission('accounting:bill:delete')
  async deleteBill(@Param('id', uuid) id: string) {
    await this.purchases.deleteBill(actor(), id);
  }
  @Post('bills/:id/post')
  @HttpCode(200)
  @RequirePermission('accounting:bill:approve')
  postBill(@Param('id', uuid) id: string) {
    return this.purchases.postBill(actor(), id);
  }
  @Post('bills/:id/cancel')
  @HttpCode(200)
  @RequirePermission('accounting:bill:approve')
  cancelBill(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(cancelSchema)) b: z.infer<typeof cancelSchema>,
  ) {
    return this.purchases.cancelBill(actor(), id, b.reason);
  }

  // ---- payments to suppliers: drafted, approved through the workflow (/workflow/instances/:workflowId/...), then posted
  @Get('supplier-payments')
  @RequirePermission('accounting:payment:read')
  listPayments(@Query(new ZodValidationPipe(paymentQuery)) q: z.infer<typeof paymentQuery>) {
    return this.purchases.listPayments(actor().tenantId, q);
  }
  @Post('supplier-payments')
  @RequirePermission('accounting:payment:create')
  createPayment(
    @Body(new ZodValidationPipe(supplierPaymentSchema)) b: z.infer<typeof supplierPaymentSchema>,
  ) {
    return this.purchases.createPayment(actor(), b);
  }
  @Get('supplier-payments/:id')
  @RequirePermission('accounting:payment:read')
  payment(@Param('id', uuid) id: string) {
    return this.purchases.getPayment(actor().tenantId, id);
  }
  @Post('supplier-payments/:id/post')
  @HttpCode(200)
  @RequirePermission('accounting:payment:create')
  postPayment(@Param('id', uuid) id: string) {
    return this.purchases.postPayment(actor(), id);
  }
  @Post('supplier-payments/:id/apply')
  @HttpCode(200)
  @RequirePermission('accounting:payment:create')
  applyPayment(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(applySupplierCreditSchema))
    b: z.infer<typeof applySupplierCreditSchema>,
  ) {
    return this.purchases.applyCredit(actor(), 'payment', id, b.allocations);
  }

  // ---- supplier credit notes
  @Post('supplier-credit-notes')
  @RequirePermission('accounting:bill:create')
  createCreditNote(
    @Body(new ZodValidationPipe(supplierCreditNoteSchema))
    b: z.infer<typeof supplierCreditNoteSchema>,
  ) {
    return this.purchases.createCreditNote(actor(), b);
  }
  @Get('supplier-credit-notes/:id')
  @RequirePermission('accounting:bill:read')
  creditNote(@Param('id', uuid) id: string) {
    return this.purchases.getCreditNote(actor().tenantId, id);
  }
  @Post('supplier-credit-notes/:id/issue')
  @HttpCode(200)
  @RequirePermission('accounting:bill:approve')
  issueCreditNote(@Param('id', uuid) id: string) {
    return this.purchases.issueCreditNote(actor(), id);
  }
  @Delete('supplier-credit-notes/:id')
  @HttpCode(204)
  @RequirePermission('accounting:bill:edit')
  async deleteCreditNote(@Param('id', uuid) id: string) {
    await this.purchases.deleteCreditNote(actor(), id);
  }
  @Post('supplier-credit-notes/:id/apply')
  @HttpCode(200)
  @RequirePermission('accounting:bill:approve')
  applyCreditNote(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(applySupplierCreditSchema))
    b: z.infer<typeof applySupplierCreditSchema>,
  ) {
    return this.purchases.applyCredit(actor(), 'credit_note', id, b.allocations);
  }

  @Get('reports/payables-ageing')
  @RequirePermission('reports:report:read')
  async ageing(
    @Query(new ZodValidationPipe(asOfQuery)) q: z.infer<typeof asOfQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const j = await this.purchases.ageing(a.tenantId, q.asOf);
    return this.out.respond(res, a, q.format, j, async () =>
      ageingDoc(
        await this.reports.companyName(a.tenantId),
        'Payables ageing',
        'payables-ageing',
        j,
      ),
    );
  }

  // ---- requisitions: approval is /workflow/instances/:workflowId/(submit|approve|reject|...)
  @Get('requisitions')
  @RequirePermission('accounting:requisition:read')
  listRequisitions(@Query(new ZodValidationPipe(reqQuery)) q: z.infer<typeof reqQuery>) {
    const a = actor();
    return this.requisitions.list(
      a.tenantId,
      { userId: a.userId, seeAll: a.permissions.has('accounting:requisition:approve') },
      q,
    );
  }
  @Get('requisition-employees')
  @RequirePermission('accounting:requisition:create')
  requisitionEmployees() {
    const a = actor();
    return this.requisitions.employees(a.tenantId, {
      userId: a.userId,
      isOwner: a.permissions.has('org:user:approve'),
    });
  }
  @Post('requisitions')
  @RequirePermission('accounting:requisition:create')
  createRequisition(
    @Body(new ZodValidationPipe(requisitionSchema)) b: z.infer<typeof requisitionSchema>,
  ) {
    return this.requisitions.create(actor(), b);
  }
  @Get('requisitions/:id')
  @RequirePermission('accounting:requisition:read')
  async requisition(@Param('id', uuid) id: string) {
    const a = actor();
    const r = await this.requisitions.get(a.tenantId, id);
    if (r.requester.id !== a.userId && !a.permissions.has('accounting:requisition:approve'))
      throw fail('REQUISITION_NOT_FOUND', 404, 'Requisition not found');
    return r;
  }
  @Patch('requisitions/:id')
  @HttpCode(200)
  @RequirePermission('accounting:requisition:edit')
  updateRequisition(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateRequisitionSchema))
    b: z.infer<typeof updateRequisitionSchema>,
  ) {
    return this.requisitions.update(actor(), id, b);
  }
  @Post('requisitions/:id/pay')
  @HttpCode(200)
  @RequirePermission('accounting:payment:create')
  payRequisition(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(payRequisitionSchema)) b: z.infer<typeof payRequisitionSchema>,
  ) {
    return this.requisitions.pay(actor(), id, b);
  }
}
