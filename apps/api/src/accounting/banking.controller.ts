import {
  Body,
  Controller,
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
  bankAccountSchema,
  bookLineSchema,
  bookQuerySchema,
  importStatementSchema,
  matchSchema,
  reconciliationSchema,
  transferSchema,
  updateBankAccountSchema,
  updateReconciliationSchema,
  verifyBankAccountSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission, TenantMember } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { actor } from '../org/org.guards.js';
import { cashBookDoc } from '../reports/adapters.js';
import { ReportOutput, ReportsService } from '../reports/reports.service.js';
import { BankingService } from './banking.service.js';

const uuid = new ParseUUIDPipe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const page = {
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).optional(),
};
const lineQuery = z
  .object({
    status: z.enum(['matched', 'unmatched']).optional(),
    from: date.optional(),
    to: date.optional(),
    ...page,
  })
  .strict();
const ledgerQuery = z.object({ from: date.optional(), to: date.optional(), ...page }).strict();
const rangeQuery = z.object({ from: date.optional(), to: date.optional() }).strict();
const pageQuery = z.object({ ...page }).strict();
const reopenSchema = z.object({ reason: z.string().trim().max(300).optional() }).strict();

@Controller('accounting')
@RequireModule('accounting')
export class BankingController {
  constructor(
    @Inject(BankingService) private readonly banking: BankingService,
    @Inject(ReportOutput) private readonly out: ReportOutput,
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  // ---- bank accounts
  @Get('bank-accounts')
  @RequirePermission('accounting:bank_reconciliation:read')
  accounts() {
    return this.banking.listAccounts(actor());
  }
  @Get('bank-account-options')
  @TenantMember()
  accountOptions() {
    // Whoever records a payment, a quick sale or a reimbursement needs the list; no one else does.
    const a = actor();
    if (
      !['accounting:payment:read', 'accounting:quick_sale:read'].some((p) => a.permissions.has(p))
    )
      throw new DomainError('FORBIDDEN', 403, 'You do not have permission to do this');
    return this.banking.options(a);
  }
  /** The banks to choose from when adding a bank account. */
  @Get('bank-directory')
  @RequirePermission('accounting:account:create')
  directory() {
    return this.banking.directory();
  }
  /** Asks the bank whose account a number is, as soon as it is typed. */
  @Post('bank-accounts/verify')
  @HttpCode(200)
  @RequirePermission('accounting:account:create')
  @RateLimit({ name: 'bank-verify', limit: 60, windowSeconds: 3600, by: 'ip' })
  verify(
    @Body(new ZodValidationPipe(verifyBankAccountSchema))
    b: z.infer<typeof verifyBankAccountSchema>,
  ) {
    return this.banking.verify(b.bankCode, b.accountNumber);
  }
  @Post('bank-accounts')
  @RequirePermission('accounting:account:create')
  createAccount(
    @Body(new ZodValidationPipe(bankAccountSchema)) b: z.infer<typeof bankAccountSchema>,
  ) {
    return this.banking.createAccount(actor(), b);
  }
  @Get('bank-accounts/:id')
  @RequirePermission('accounting:bank_reconciliation:read')
  account(@Param('id', uuid) id: string) {
    return this.banking.getAccount(actor(), id);
  }
  @Patch('bank-accounts/:id')
  @HttpCode(200)
  @RequirePermission('accounting:account:edit')
  updateAccount(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateBankAccountSchema))
    b: z.infer<typeof updateBankAccountSchema>,
  ) {
    return this.banking.updateAccount(actor(), id, b);
  }

  // ---- statements and matching
  @Post('bank-accounts/:id/statements')
  @RequirePermission('accounting:bank_reconciliation:create')
  importStatement(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(importStatementSchema)) b: z.infer<typeof importStatementSchema>,
  ) {
    return this.banking.importStatement(actor(), id, b);
  }
  @Get('bank-accounts/:id/statement-lines')
  @RequirePermission('accounting:bank_reconciliation:read')
  lines(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(lineQuery)) q: z.infer<typeof lineQuery>,
  ) {
    return this.banking.listLines(actor(), id, q);
  }
  @Get('bank-accounts/:id/ledger-lines')
  @RequirePermission('accounting:bank_reconciliation:read')
  ledgerLines(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(ledgerQuery)) q: z.infer<typeof ledgerQuery>,
  ) {
    return this.banking.unclearedLedger(actor(), id, q);
  }
  @Post('bank-accounts/:id/auto-match')
  @HttpCode(200)
  @RequirePermission('accounting:bank_reconciliation:create')
  autoMatch(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(rangeQuery)) b: z.infer<typeof rangeQuery>,
  ) {
    return this.banking.autoMatch(actor(), id, b);
  }
  @Get('statement-lines/:lineId/suggestions')
  @RequirePermission('accounting:bank_reconciliation:read')
  suggestions(@Param('lineId', uuid) lineId: string) {
    return this.banking.suggestions(actor(), lineId);
  }
  @Post('statement-lines/:lineId/match')
  @HttpCode(200)
  @RequirePermission('accounting:bank_reconciliation:create')
  match(
    @Param('lineId', uuid) lineId: string,
    @Body(new ZodValidationPipe(matchSchema)) b: z.infer<typeof matchSchema>,
  ) {
    return this.banking.match(actor(), lineId, b.journalLineId);
  }
  @Post('statement-lines/:lineId/unmatch')
  @HttpCode(200)
  @RequirePermission('accounting:bank_reconciliation:create')
  unmatch(@Param('lineId', uuid) lineId: string) {
    return this.banking.unmatch(actor(), lineId);
  }
  @Post('statement-lines/:lineId/book')
  @HttpCode(200)
  @RequirePermission('accounting:bank_reconciliation:approve')
  book(
    @Param('lineId', uuid) lineId: string,
    @Body(new ZodValidationPipe(bookLineSchema)) b: z.infer<typeof bookLineSchema>,
  ) {
    return this.banking.book(actor(), lineId, b);
  }

  // ---- reconciliation: save, finish, reopen
  @Get('bank-accounts/:id/reconciliations')
  @RequirePermission('accounting:bank_reconciliation:read')
  reconciliations(@Param('id', uuid) id: string) {
    return this.banking.listReconciliations(actor(), id);
  }
  @Post('bank-accounts/:id/reconciliations')
  @RequirePermission('accounting:bank_reconciliation:create')
  startReconciliation(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(reconciliationSchema)) b: z.infer<typeof reconciliationSchema>,
  ) {
    return this.banking.createReconciliation(actor(), id, b);
  }
  @Get('reconciliations/:rid')
  @RequirePermission('accounting:bank_reconciliation:read')
  reconciliation(@Param('rid', uuid) rid: string) {
    return this.banking.getReconciliation(actor(), rid);
  }
  @Patch('reconciliations/:rid')
  @HttpCode(200)
  @RequirePermission('accounting:bank_reconciliation:edit')
  updateReconciliation(
    @Param('rid', uuid) rid: string,
    @Body(new ZodValidationPipe(updateReconciliationSchema))
    b: z.infer<typeof updateReconciliationSchema>,
  ) {
    return this.banking.updateReconciliation(actor(), rid, b);
  }
  @Post('reconciliations/:rid/finish')
  @HttpCode(200)
  @RequirePermission('accounting:bank_reconciliation:approve')
  finish(@Param('rid', uuid) rid: string) {
    return this.banking.finish(actor(), rid);
  }
  @Post('reconciliations/:rid/reopen')
  @HttpCode(200)
  @RequirePermission('accounting:bank_reconciliation:approve')
  reopen(
    @Param('rid', uuid) rid: string,
    @Body(new ZodValidationPipe(reopenSchema)) b: z.infer<typeof reopenSchema>,
  ) {
    return this.banking.reopen(actor(), rid, b.reason);
  }

  // ---- transfers, cash and bank books
  @Post('transfers')
  @RequirePermission('accounting:payment:create')
  transfer(
    @Body(new ZodValidationPipe(transferSchema)) b: z.infer<typeof transferSchema>,
    @Headers('idempotency-key') key?: string,
  ) {
    if (key !== undefined && !/^[A-Za-z0-9_-]{8,100}$/.test(key))
      throw new DomainError(
        'INVALID_IDEMPOTENCY_KEY',
        400,
        'Idempotency-Key must be 8-100 letters, digits, - or _',
      );
    return this.banking.transfer(actor(), b, key);
  }
  @Get('transfers')
  @RequirePermission('accounting:payment:read')
  transfers(@Query(new ZodValidationPipe(pageQuery)) q: z.infer<typeof pageQuery>) {
    return this.banking.listTransfers(actor(), q);
  }
  @Get('cash-and-bank')
  @RequirePermission('accounting:bank_reconciliation:read')
  cashAndBank() {
    return this.banking.cashAndBank(actor());
  }
  @Get('cash-and-bank/:accountId/book')
  @RequirePermission('reports:report:read')
  async cashBook(
    @Param('accountId', uuid) accountId: string,
    @Query(new ZodValidationPipe(bookQuerySchema)) q: z.infer<typeof bookQuerySchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const j = await this.banking.cashBook(a, accountId, q.from, q.to);
    return this.out.respond(res, a, q.format, j, async () =>
      cashBookDoc(await this.reports.companyName(a.tenantId), j),
    );
  }
}
