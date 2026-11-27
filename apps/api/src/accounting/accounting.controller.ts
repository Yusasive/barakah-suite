import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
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
  journalSchema,
  stockAdjustmentSchema,
  applyCreditSchema,
  cancelSchema,
  contactSchema,
  contactLocationSchema,
  updateContactLocationSchema,
  creditNoteSchema,
  invoiceSchema,
  receiptSchema,
  itemSchema,
  updateContactSchema,
  updateItemSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { ageingDoc, statementDoc } from '../reports/adapters.js';
import { ReportOutput, ReportsService } from '../reports/reports.service.js';
import { ContactsService, listAccounts } from './contacts.service.js';
import { ChartService } from './chart.service.js';
import { ItemsService } from './items.service.js';
import { StockService } from './stock.service.js';
import { DbService } from '../db/db.service.js';
import { JournalsService } from './journals.service.js';
import { SalesService } from './sales.service.js';

const uuid = new ParseUUIDPipe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const page = {
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
};
const importSchema = z
  .object({
    csv: z.string().min(1).max(400_000),
    kind: z.enum(['customer', 'supplier']),
    commit: z.boolean(),
  })
  .strict();
const reverseSchema = z
  .object({ reason: z.string().trim().min(3).max(200), date: date.optional() })
  .strict();
const journalQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
    from: date.optional(),
    to: date.optional(),
    ...page,
  })
  .strict();
const itemQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
    active: z.enum(['true', 'false']).optional(),
    ...page,
  })
  .strict();
const contactQuery = z
  .object({
    search: z.string().max(100).optional(),
    kind: z.enum(['customer', 'supplier']).optional(),
    category: z.string().max(60).optional(),
    active: z.enum(['true', 'false']).optional(),
    ...page,
  })
  .strict();
const accountQuery = z
  .object({
    type: z.enum(['asset', 'liability', 'equity', 'income', 'expense']).optional(),
    active: z.enum(['true', 'false']).optional(),
  })
  .strict();
const invoiceQuery = z
  .object({
    status: z
      .enum(['draft', 'submitted', 'partially_paid', 'paid', 'overdue', 'cancelled'])
      .optional(),
    contactId: z.string().uuid().optional(),
    from: date.optional(),
    to: date.optional(),
    search: z.string().trim().max(100).optional(),
    ...page,
  })
  .strict();
const receiptQuery = z
  .object({
    contactId: z.string().uuid().optional(),
    search: z.string().trim().max(100).optional(),
    ...page,
  })
  .strict();
const format = z.enum(['json', 'xlsx', 'pdf']).optional();
const rangeQuery = z.object({ from: date.optional(), to: date.optional(), format }).strict();
const asOfQuery = z.object({ asOf: date.optional(), format }).strict();

function idemKey(k?: string) {
  if (k !== undefined && !/^[A-Za-z0-9_-]{8,100}$/.test(k))
    throw new DomainError(
      'INVALID_IDEMPOTENCY_KEY',
      400,
      'Idempotency-Key must be 8-100 letters, digits, - or _',
    );
  return k;
}

@Controller('accounting')
@RequireModule('accounting')
export class AccountingController {
  constructor(
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(ItemsService) private readonly items: ItemsService,
    @Inject(StockService) private readonly stock: StockService,
    @Inject(ChartService) private readonly chart: ChartService,
    @Inject(DbService) private readonly db: DbService,
    @Inject(SalesService) private readonly sales: SalesService,
    @Inject(JournalsService) private readonly journals: JournalsService,
    @Inject(ReportOutput) private readonly out: ReportOutput,
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  // ---- journal entries: the books as entries, and manual journals
  @Get('journal-entries')
  @RequirePermission('accounting:journal:read')
  listJournals(@Query(new ZodValidationPipe(journalQuery)) q: z.infer<typeof journalQuery>) {
    return this.journals.list(actor().tenantId, q);
  }
  @Get('journal-entries/:id')
  @RequirePermission('accounting:journal:read')
  journal(@Param('id', uuid) id: string) {
    return this.journals.get(actor().tenantId, id);
  }
  @Post('journal-entries/:id/reverse')
  @RequirePermission('accounting:journal:create')
  reverseJournal(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(reverseSchema)) b: z.infer<typeof reverseSchema>,
  ) {
    return this.journals.reverse(actor(), id, b);
  }
  @Get('journals')
  @RequirePermission('accounting:journal:read')
  listJournalDocs(
    @Query(new ZodValidationPipe(z.object({ ...page }).strict()))
    q: {
      limit?: number;
      offset?: number;
    },
  ) {
    return this.journals.listDocs(actor().tenantId, q);
  }
  @Post('journals')
  @RequirePermission('accounting:journal:create')
  createJournal(@Body(new ZodValidationPipe(journalSchema)) b: z.infer<typeof journalSchema>) {
    return this.journals.create(actor(), b);
  }
  @Get('journals/:id')
  @RequirePermission('accounting:journal:read')
  journalDoc(@Param('id', uuid) id: string) {
    return this.journals.getDoc(actor().tenantId, id);
  }
  @Patch('journals/:id')
  @RequirePermission('accounting:journal:create')
  updateJournal(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(journalSchema)) b: z.infer<typeof journalSchema>,
  ) {
    return this.journals.update(actor(), id, b);
  }
  @Post('journals/:id/post')
  @HttpCode(200)
  @RequirePermission('accounting:journal:create')
  postJournal(@Param('id', uuid) id: string) {
    return this.journals.post(actor(), id);
  }

  // ---- chart of accounts (read only here; the cost account of a bill line is chosen from it)
  @Get('accounts')
  @RequirePermission('accounting:account:read')
  accounts(@Query(new ZodValidationPipe(accountQuery)) q: z.infer<typeof accountQuery>) {
    return listAccounts(this.db, actor().tenantId, {
      type: q.type,
      active: q.active === undefined ? undefined : q.active === 'true',
    });
  }

  // ---- items (the price list)
  @Get('items')
  @RequirePermission('accounting:item:read')
  listItems(@Query(new ZodValidationPipe(itemQuery)) q: z.infer<typeof itemQuery>) {
    return this.items.list(actor().tenantId, {
      ...q,
      active: q.active === undefined ? undefined : q.active === 'true',
    });
  }
  @Post('items')
  @RequirePermission('accounting:item:create')
  createItem(@Body(new ZodValidationPipe(itemSchema)) b: z.infer<typeof itemSchema>) {
    const a = actor();
    return this.items.create(a.tenantId, a.userId, b);
  }
  @Patch('items/:id')
  @HttpCode(200)
  @RequirePermission('accounting:item:edit')
  updateItem(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateItemSchema)) b: z.infer<typeof updateItemSchema>,
  ) {
    return this.items.update(actor().tenantId, id, b);
  }

  @Get('items/:id/stock')
  @RequirePermission('accounting:item:read')
  itemStock(@Param('id', uuid) id: string) {
    return this.stock.history(actor().tenantId, id);
  }
  @Post('items/:id/stock-adjustments')
  @HttpCode(200)
  @RequirePermission('accounting:item:edit')
  adjustStock(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(stockAdjustmentSchema)) b: z.infer<typeof stockAdjustmentSchema>,
  ) {
    return this.stock.adjust(actor(), id, b);
  }
  /** The accounts payable account every bill is recorded in, shown on the bill form so it is clear it is automatic. */
  @Get('payable-account')
  @RequirePermission('accounting:bill:create')
  async payableAccount() {
    return { account: await this.chart.mapped(actor().tenantId, 'AP_CONTROL') };
  }
  /** Where the value of a stock correction can go: an expense for a loss, equity for opening stock. */
  @Get('stock-adjustment-accounts')
  @RequirePermission('accounting:item:edit')
  stockAdjustmentAccounts() {
    return this.chart.postable(actor().tenantId, 'expense', 'equity');
  }
  /** Active income accounts an invoice line can earn into. Sales staff may not read the whole chart, only this. */
  @Get('revenue-accounts')
  @RequirePermission('accounting:invoice:create')
  async revenueAccounts() {
    const a = actor();
    return {
      ...(await this.chart.postable(a.tenantId, 'income')),
      // where the amount a customer owes is recorded, shown on the form so it is clear it is automatic
      receivable: await this.chart.mapped(a.tenantId, 'AR_CONTROL'),
    };
  }

  // ---- contacts
  @Get('contacts')
  @RequirePermission('accounting:contact:read')
  listContacts(@Query(new ZodValidationPipe(contactQuery)) q: z.infer<typeof contactQuery>) {
    return this.contacts.list(actor().tenantId, {
      ...q,
      active: q.active === undefined ? undefined : q.active === 'true',
    });
  }
  @Post('contacts/import')
  @HttpCode(200)
  @RequirePermission('accounting:contact:create')
  @RateLimit({ name: 'contacts-import', limit: 30, windowSeconds: 3600, by: 'ip' })
  importContacts(@Body(new ZodValidationPipe(importSchema)) b: z.infer<typeof importSchema>) {
    const a = actor();
    return this.contacts.importCsv(a.tenantId, a.userId, b);
  }
  @Post('contacts')
  @RequirePermission('accounting:contact:create')
  createContact(@Body(new ZodValidationPipe(contactSchema)) b: z.infer<typeof contactSchema>) {
    const a = actor();
    return this.contacts.create(a.tenantId, a.userId, b);
  }
  @Get('contact-categories')
  @RequirePermission('accounting:contact:read')
  contactCategories(
    @Query(new ZodValidationPipe(z.object({ kind: z.enum(['customer', 'supplier']) }).strict()))
    q: {
      kind: 'customer' | 'supplier';
    },
  ) {
    return this.contacts.categories(actor().tenantId, q.kind);
  }
  @Get('contacts/:id')
  @RequirePermission('accounting:contact:read')
  contact(@Param('id', uuid) id: string) {
    return this.contacts.get(actor().tenantId, id);
  }
  @Patch('contacts/:id')
  @HttpCode(200)
  @RequirePermission('accounting:contact:edit')
  updateContact(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateContactSchema)) b: z.infer<typeof updateContactSchema>,
  ) {
    return this.contacts.update(actor().tenantId, id, b);
  }
  @Get('contacts/:id/locations')
  @RequirePermission('accounting:contact:read')
  contactLocations(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(z.object({ all: z.enum(['true', 'false']).optional() }).strict()))
    q: { all?: 'true' | 'false' },
  ) {
    return this.contacts.locations(actor().tenantId, id, q.all === 'true');
  }
  @Post('contacts/:id/locations')
  @RequirePermission('accounting:contact:edit')
  addContactLocation(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(contactLocationSchema)) b: z.infer<typeof contactLocationSchema>,
  ) {
    return this.contacts.addLocation(actor().tenantId, id, b);
  }
  @Patch('contacts/:id/locations/:locationId')
  @RequirePermission('accounting:contact:edit')
  updateContactLocation(
    @Param('id', uuid) id: string,
    @Param('locationId', uuid) locationId: string,
    @Body(new ZodValidationPipe(updateContactLocationSchema))
    b: z.infer<typeof updateContactLocationSchema>,
  ) {
    return this.contacts.updateLocation(actor().tenantId, id, locationId, b);
  }
  @Get('contacts/:id/statement')
  @RequirePermission('accounting:contact:read')
  async statement(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(rangeQuery)) q: z.infer<typeof rangeQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const j = await this.contacts.statement(a.tenantId, id, q.from, q.to);
    return this.out.respond(
      res,
      a,
      q.format,
      j,
      async () => statementDoc(await this.reports.companyName(a.tenantId), j),
      'accounting:contact:export',
    );
  }

  /** The supplier side: what we owe them, bill by bill and payment by payment. */
  @Get('contacts/:id/supplier-statement')
  @RequirePermission('accounting:contact:read')
  async supplierStatement(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(rangeQuery)) q: z.infer<typeof rangeQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const j = await this.contacts.supplierStatement(a.tenantId, id, q.from, q.to);
    return this.out.respond(
      res,
      a,
      q.format,
      j,
      async () =>
        statementDoc(await this.reports.companyName(a.tenantId), j, {
          charges: 'Bills',
          payments: 'Payments',
          closing: 'Closing balance (we owe)',
        }),
      'accounting:contact:export',
    );
  }

  // ---- invoices
  @Get('invoices')
  @RequirePermission('accounting:invoice:read')
  listInvoices(@Query(new ZodValidationPipe(invoiceQuery)) q: z.infer<typeof invoiceQuery>) {
    return this.sales.list(actor().tenantId, q);
  }
  @Post('invoices')
  @RequirePermission('accounting:invoice:create')
  createInvoice(@Body(new ZodValidationPipe(invoiceSchema)) b: z.infer<typeof invoiceSchema>) {
    return this.sales.createDraft(actor(), b);
  }
  @Get('invoices/:id')
  @RequirePermission('accounting:invoice:read')
  invoice(@Param('id', uuid) id: string) {
    return this.sales.get(actor().tenantId, id);
  }
  @Patch('invoices/:id')
  @HttpCode(200)
  @RequirePermission('accounting:invoice:edit')
  updateInvoice(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(invoiceSchema)) b: z.infer<typeof invoiceSchema>,
  ) {
    return this.sales.updateDraft(actor(), id, b);
  }
  @Delete('invoices/:id')
  @HttpCode(204)
  @RequirePermission('accounting:invoice:delete')
  async deleteInvoice(@Param('id', uuid) id: string) {
    await this.sales.deleteDraft(actor(), id);
  }
  @Post('invoices/:id/issue')
  @HttpCode(200)
  @RequirePermission('accounting:invoice:create')
  issueInvoice(@Param('id', uuid) id: string) {
    return this.sales.issue(actor(), id);
  }
  @Post('invoices/:id/cancel')
  @HttpCode(200)
  @RequirePermission('accounting:invoice:approve')
  cancelInvoice(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(cancelSchema)) b: z.infer<typeof cancelSchema>,
  ) {
    return this.sales.cancel(actor(), id, b.reason);
  }

  // ---- receipts
  @Get('receipts')
  @RequirePermission('accounting:payment:read')
  listReceipts(@Query(new ZodValidationPipe(receiptQuery)) q: z.infer<typeof receiptQuery>) {
    return this.sales.listReceipts(actor().tenantId, q);
  }
  @Post('receipts')
  @RequirePermission('accounting:payment:create')
  receipt(
    @Body(new ZodValidationPipe(receiptSchema)) b: z.infer<typeof receiptSchema>,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.sales.receipt(actor(), b, idemKey(key));
  }
  @Get('receipts/:id')
  @RequirePermission('accounting:payment:read')
  getReceipt(@Param('id', uuid) id: string) {
    return this.sales.getReceipt(actor().tenantId, id);
  }
  @Post('receipts/:id/apply')
  @HttpCode(200)
  @RequirePermission('accounting:payment:create')
  applyReceipt(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(applyCreditSchema)) b: z.infer<typeof applyCreditSchema>,
  ) {
    return this.sales.applyCredit(actor(), 'receipt', id, b.allocations);
  }

  // ---- credit notes: anyone with create may draft; issuing (which posts) needs approve
  @Post('credit-notes')
  @RequirePermission('accounting:credit_note:create')
  createCreditNote(
    @Body(new ZodValidationPipe(creditNoteSchema)) b: z.infer<typeof creditNoteSchema>,
  ) {
    return this.sales.createCreditNote(actor(), b);
  }
  @Get('credit-notes/:id')
  @RequirePermission('accounting:credit_note:read')
  creditNote(@Param('id', uuid) id: string) {
    return this.sales.getCreditNote(actor().tenantId, id);
  }
  @Post('credit-notes/:id/issue')
  @HttpCode(200)
  @RequirePermission('accounting:credit_note:approve')
  issueCreditNote(@Param('id', uuid) id: string) {
    return this.sales.issueCreditNote(actor(), id);
  }
  @Delete('credit-notes/:id')
  @HttpCode(204)
  @RequirePermission('accounting:credit_note:edit')
  async deleteCreditNote(@Param('id', uuid) id: string) {
    await this.sales.deleteCreditNote(actor(), id);
  }
  @Post('credit-notes/:id/apply')
  @HttpCode(200)
  @RequirePermission('accounting:credit_note:approve')
  applyCreditNote(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(applyCreditSchema)) b: z.infer<typeof applyCreditSchema>,
  ) {
    return this.sales.applyCredit(actor(), 'credit_note', id, b.allocations);
  }

  // ---- reports
  @Get('reports/receivables-ageing')
  @RequirePermission('reports:report:read')
  async ageing(
    @Query(new ZodValidationPipe(asOfQuery)) q: z.infer<typeof asOfQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const j = await this.sales.ageing(a.tenantId, q.asOf);
    return this.out.respond(res, a, q.format, j, async () =>
      ageingDoc(
        await this.reports.companyName(a.tenantId),
        'Receivables ageing',
        'receivables-ageing',
        j,
      ),
    );
  }
}
