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
} from '@nestjs/common';
import { z } from 'zod';
import { contactSchema, invoiceSchema } from '@barakah/contracts';
import { ApiKeyScope, RequireModule, RequirePermission } from '../access/require.decorators.js';
import { ContactsService } from '../accounting/contacts.service.js';
import { SalesService } from '../accounting/sales.service.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';

const uuid = new ParseUUIDPipe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const page = {
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
};
const invoiceQuery = z
  .object({
    status: z
      .enum(['draft', 'submitted', 'partially_paid', 'paid', 'overdue', 'cancelled'])
      .optional(),
    contactId: z.string().uuid().optional(),
    from: date.optional(),
    to: date.optional(),
    ...page,
  })
  .strict();
const contactQuery = z
  .object({
    search: z.string().max(100).optional(),
    kind: z.enum(['customer', 'supplier']).optional(),
    ...page,
  })
  .strict();
const paymentQuery = z.object({ contactId: z.string().uuid().optional(), ...page }).strict();

/**
 * The public API, version 1 (FEAT-05): invoices, contacts and payments received, for businesses on plans with API
 * access. Every route takes an API key with the named scope (or a signed-in member), and does exactly what the same
 * action does in the app: the same checks, numbering, approvals and audit trail.
 */
@Controller('v1')
@RequireModule('accounting')
export class PublicApiController {
  constructor(
    @Inject(SalesService) private readonly sales: SalesService,
    @Inject(ContactsService) private readonly contacts: ContactsService,
  ) {}

  @Get('invoices')
  @RequirePermission('accounting:invoice:read')
  @ApiKeyScope('invoices:read')
  listInvoices(@Query(new ZodValidationPipe(invoiceQuery)) q: z.infer<typeof invoiceQuery>) {
    return this.sales.list(actor().tenantId, q);
  }

  @Get('invoices/:id')
  @RequirePermission('accounting:invoice:read')
  @ApiKeyScope('invoices:read')
  invoice(@Param('id', uuid) id: string) {
    return this.sales.get(actor().tenantId, id);
  }

  /** Creates a draft. Issue it with POST /v1/invoices/:id/issue, which follows the company's approval rules. */
  @Post('invoices')
  @RequirePermission('accounting:invoice:create')
  @ApiKeyScope('invoices:write')
  createInvoice(@Body(new ZodValidationPipe(invoiceSchema)) b: z.infer<typeof invoiceSchema>) {
    return this.sales.createDraft(actor(), b);
  }

  @Post('invoices/:id/issue')
  @HttpCode(200)
  @RequirePermission('accounting:invoice:create')
  @ApiKeyScope('invoices:write')
  issueInvoice(@Param('id', uuid) id: string) {
    return this.sales.issue(actor(), id);
  }

  @Get('contacts')
  @RequirePermission('accounting:contact:read')
  @ApiKeyScope('contacts:read')
  listContacts(@Query(new ZodValidationPipe(contactQuery)) q: z.infer<typeof contactQuery>) {
    return this.contacts.list(actor().tenantId, q);
  }

  @Get('contacts/:id')
  @RequirePermission('accounting:contact:read')
  @ApiKeyScope('contacts:read')
  contact(@Param('id', uuid) id: string) {
    return this.contacts.get(actor().tenantId, id);
  }

  @Post('contacts')
  @RequirePermission('accounting:contact:create')
  @ApiKeyScope('contacts:write')
  createContact(@Body(new ZodValidationPipe(contactSchema)) b: z.infer<typeof contactSchema>) {
    const a = actor();
    return this.contacts.create(a.tenantId, a.userId, b);
  }

  @Get('payments')
  @RequirePermission('accounting:payment:read')
  @ApiKeyScope('payments:read')
  listPayments(@Query(new ZodValidationPipe(paymentQuery)) q: z.infer<typeof paymentQuery>) {
    return this.sales.listReceipts(actor().tenantId, q);
  }

  @Get('payments/:id')
  @RequirePermission('accounting:payment:read')
  @ApiKeyScope('payments:read')
  payment(@Param('id', uuid) id: string) {
    return this.sales.getReceipt(actor().tenantId, id);
  }
}
