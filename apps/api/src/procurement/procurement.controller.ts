import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { TenantMember } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { ProcurementService } from './procurement.service.js';

const uuid = new ParseUUIDPipe();
const koboStr = z.string().regex(/^\d{1,15}$/, 'Amount in kobo');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

const createRfqSchema = z
  .object({
    requisitionId: z.string().uuid().optional(),
    title: z.string().trim().min(3).max(160),
    responseDeadline: isoDate,
    items: z
      .array(
        z
          .object({
            description: z.string().trim().min(1).max(200),
            quantity: z.coerce.number().positive(),
            unit: z.string().trim().max(30).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(50),
    invitedVendors: z
      .array(
        z
          .object({
            contactId: z.string().uuid().optional(),
            name: z.string().trim().min(1).max(120),
            email: z.string().trim().email().optional(),
          })
          .strict(),
      )
      .optional(),
    terms: z.string().trim().max(1000).optional(),
    status: z.enum(['draft', 'invited']).optional(),
  })
  .strict();

const updateRfqSchema = z
  .object({
    status: z.enum(['draft', 'invited', 'responded', 'evaluated', 'closed', 'cancelled']),
  })
  .strict();

const addQuoteSchema = z
  .object({
    contactId: z.string().uuid(),
    quotedAmountKobo: koboStr,
    validUntil: isoDate,
    notes: z.string().trim().max(500).optional(),
    lineQuotes: z
      .array(
        z
          .object({
            description: z.string().trim().min(1).max(200),
            unitPriceKobo: koboStr,
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

const createPoSchema = z
  .object({
    rfqId: z.string().uuid().optional(),
    requisitionId: z.string().uuid().optional(),
    contactId: z.string().uuid(),
    orderDate: isoDate,
    expectedDate: isoDate,
    deliveryAddress: z.string().trim().max(300).optional(),
    terms: z.string().trim().max(1000).optional(),
    status: z.enum(['draft', 'pending_approval', 'approved', 'sent']).optional(),
    items: z
      .array(
        z
          .object({
            description: z.string().trim().min(1).max(200),
            itemId: z.string().uuid().optional(),
            orderedQty: z.coerce.number().int().positive(),
            unitPriceKobo: koboStr,
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

const updatePoSchema = z
  .object({
    status: z.enum([
      'draft',
      'pending_approval',
      'approved',
      'sent',
      'partially_received',
      'completed',
      'cancelled',
    ]),
  })
  .strict();

const createGrnSchema = z
  .object({
    poId: z.string().uuid(),
    warehouseId: z.string().uuid(),
    receivedDate: isoDate,
    notes: z.string().trim().max(500).optional(),
    items: z
      .array(
        z
          .object({
            lineIdx: z.coerce.number().int().min(0),
            receivedQty: z.coerce.number().int().positive(),
            acceptedQty: z.coerce.number().int().min(0),
            rejectedQty: z.coerce.number().int().min(0),
            condition: z.string().trim().max(60).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

const createContractSchema = z
  .object({
    contactId: z.string().uuid(),
    title: z.string().trim().min(3).max(160),
    scope: z.string().trim().min(3).max(2000),
    valueKobo: koboStr,
    startDate: isoDate,
    endDate: isoDate,
    renewalTerms: z.string().trim().max(500).optional(),
    ownerName: z.string().trim().min(2).max(120),
    status: z.enum(['draft', 'review', 'active']).optional(),
  })
  .strict();

const updateContractSchema = z
  .object({
    status: z.enum(['draft', 'review', 'active', 'expired', 'terminated']),
  })
  .strict();

const createEvaluationSchema = z
  .object({
    rfqId: z.string().uuid().optional(),
    contactId: z.string().uuid(),
    evaluatorName: z.string().trim().min(2).max(120),
    criteriaScores: z
      .array(
        z
          .object({
            criterion: z.string().trim().min(2).max(100),
            weightPct: z.coerce.number().positive().max(100),
            score: z.coerce.number().min(0).max(100),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    recommendation: z.string().trim().min(2).max(500),
    conflictDeclared: z.boolean().optional(),
    conflictNote: z.string().trim().max(400).optional(),
    evaluatedAt: isoDate,
  })
  .strict();

const createBiddingSchema = z
  .object({
    title: z.string().trim().min(3).max(160),
    description: z.string().trim().min(3).max(2000),
    deadline: z.string().trim().min(10).max(40),
    status: z.enum(['draft', 'open']).optional(),
  })
  .strict();

const addSubmissionSchema = z
  .object({
    contactId: z.string().uuid(),
    amountKobo: koboStr,
    proposal: z.string().trim().min(2).max(3000),
  })
  .strict();

const awardBiddingSchema = z
  .object({
    contactId: z.string().uuid(),
  })
  .strict();

@Controller('procurement')
@TenantMember()
export class ProcurementController {
  constructor(@Inject(ProcurementService) private readonly svc: ProcurementService) {}

  @Get('summary')
  summary() {
    return this.svc.summary(actor().tenantId);
  }

  @Get('rfqs')
  listRfqs() {
    return this.svc.listRfqs(actor().tenantId);
  }

  @Post('rfqs')
  createRfq(@Body(new ZodValidationPipe(createRfqSchema)) body: z.infer<typeof createRfqSchema>) {
    const a = actor();
    return this.svc.createRfq(a.tenantId, a.userId, body);
  }

  @Patch('rfqs/:id')
  updateRfq(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateRfqSchema)) body: z.infer<typeof updateRfqSchema>,
  ) {
    return this.svc.updateRfq(actor().tenantId, id, body);
  }

  @Post('rfqs/:id/quotes')
  addQuote(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(addQuoteSchema)) body: z.infer<typeof addQuoteSchema>,
  ) {
    return this.svc.addRfqQuote(actor().tenantId, id, body);
  }

  @Get('purchase-orders')
  listPurchaseOrders() {
    return this.svc.listPurchaseOrders(actor().tenantId);
  }

  @Post('purchase-orders')
  createPurchaseOrder(
    @Body(new ZodValidationPipe(createPoSchema)) body: z.infer<typeof createPoSchema>,
  ) {
    const a = actor();
    return this.svc.createPurchaseOrder(a.tenantId, a.userId, body);
  }

  @Patch('purchase-orders/:id')
  updatePurchaseOrder(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePoSchema)) body: z.infer<typeof updatePoSchema>,
  ) {
    const a = actor();
    return this.svc.updatePurchaseOrder(a.tenantId, a.userId, id, body);
  }

  @Get('goods-receipts')
  listGoodsReceipts() {
    return this.svc.listGoodsReceipts(actor().tenantId);
  }

  @Post('goods-receipts')
  createGoodsReceipt(
    @Body(new ZodValidationPipe(createGrnSchema)) body: z.infer<typeof createGrnSchema>,
  ) {
    const a = actor();
    return this.svc.createGoodsReceipt(a.tenantId, a.userId, body);
  }

  @Get('contracts')
  listContracts() {
    return this.svc.listContracts(actor().tenantId);
  }

  @Post('contracts')
  createContract(
    @Body(new ZodValidationPipe(createContractSchema)) body: z.infer<typeof createContractSchema>,
  ) {
    const a = actor();
    return this.svc.createContract(a.tenantId, a.userId, body);
  }

  @Patch('contracts/:id')
  updateContract(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateContractSchema)) body: z.infer<typeof updateContractSchema>,
  ) {
    return this.svc.updateContract(actor().tenantId, id, body);
  }

  @Get('evaluations')
  listEvaluations() {
    return this.svc.listEvaluations(actor().tenantId);
  }

  @Post('evaluations')
  createEvaluation(
    @Body(new ZodValidationPipe(createEvaluationSchema))
    body: z.infer<typeof createEvaluationSchema>,
  ) {
    const a = actor();
    return this.svc.createEvaluation(a.tenantId, a.userId, body);
  }

  @Get('biddings')
  listBiddings() {
    return this.svc.listBiddings(actor().tenantId);
  }

  @Post('biddings')
  createBidding(
    @Body(new ZodValidationPipe(createBiddingSchema)) body: z.infer<typeof createBiddingSchema>,
  ) {
    const a = actor();
    return this.svc.createBidding(a.tenantId, a.userId, body);
  }

  @Post('biddings/:id/submissions')
  addSubmission(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(addSubmissionSchema)) body: z.infer<typeof addSubmissionSchema>,
  ) {
    return this.svc.addBidSubmission(actor().tenantId, id, body);
  }

  @Post('biddings/:id/open')
  openBidding(@Param('id', uuid) id: string) {
    const a = actor();
    return this.svc.openBidding(a.tenantId, a.userId, id);
  }

  @Post('biddings/:id/award')
  awardBidding(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(awardBiddingSchema)) body: z.infer<typeof awardBiddingSchema>,
  ) {
    return this.svc.awardBidding(actor().tenantId, id, body.contactId);
  }
}
