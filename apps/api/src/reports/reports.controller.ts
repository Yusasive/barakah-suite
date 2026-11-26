import { Controller, Get, Inject, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { ReportOutput, ReportsService } from './reports.service.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const format = z.enum(['json', 'xlsx', 'pdf']).optional();
const asOfQuery = z.object({ asOf: date.optional(), format }).strict();
const rangeQuery = z.object({ from: date.optional(), to: date.optional(), format }).strict();
/** The profit and loss can be read on either basis for comparison; without one it follows the company's setting. */
const plQuery = rangeQuery.extend({ basis: z.enum(['accrual', 'cash']).optional() });
const uuid = new ParseUUIDPipe();

/** Exports are heavier than reads, so they carry their own limit per person. */
const EXPORT_LIMIT = { name: 'report-export', limit: 120, windowSeconds: 3600, by: 'ip' as const };

@Controller('accounting/reports')
@RequireModule('accounting')
export class ReportsController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(ReportOutput) private readonly out: ReportOutput,
  ) {}

  @Get('trial-balance')
  @RequirePermission('reports:report:read')
  @RateLimit(EXPORT_LIMIT)
  async trialBalance(
    @Query(new ZodValidationPipe(asOfQuery)) q: z.infer<typeof asOfQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const r = await this.reports.trialBalance(a.tenantId, q.asOf);
    return this.out.respond(res, a, q.format, r.json, async () => r.doc);
  }

  @Get('profit-and-loss')
  @RequirePermission('reports:report:read')
  @RateLimit(EXPORT_LIMIT)
  async profitAndLoss(
    @Query(new ZodValidationPipe(plQuery)) q: z.infer<typeof plQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const r = await this.reports.profitAndLoss(a.tenantId, q);
    return this.out.respond(res, a, q.format, r.json, async () => r.doc);
  }

  @Get('balance-sheet')
  @RequirePermission('reports:report:read')
  @RateLimit(EXPORT_LIMIT)
  async balanceSheet(
    @Query(new ZodValidationPipe(asOfQuery)) q: z.infer<typeof asOfQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const r = await this.reports.balanceSheet(a.tenantId, q.asOf);
    return this.out.respond(res, a, q.format, r.json, async () => r.doc);
  }

  @Get('vat-summary')
  @RequirePermission('reports:report:read')
  @RateLimit(EXPORT_LIMIT)
  async vatSummary(
    @Query(new ZodValidationPipe(rangeQuery)) q: z.infer<typeof rangeQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const r = await this.reports.vatSummary(a.tenantId, q);
    return this.out.respond(res, a, q.format, r.json, async () => r.doc);
  }

  @Get('sales-analytics')
  @RequirePermission('reports:report:read')
  @RateLimit(EXPORT_LIMIT)
  async salesAnalytics(
    @Query(new ZodValidationPipe(rangeQuery)) q: z.infer<typeof rangeQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const r = await this.reports.salesAnalytics(a.tenantId, q);
    return this.out.respond(res, a, q.format, r.json, async () => r.doc);
  }

  @Get('sales-by-person')
  @RequirePermission('reports:report:read')
  @RateLimit(EXPORT_LIMIT)
  async salesByPerson(
    @Query(new ZodValidationPipe(rangeQuery)) q: z.infer<typeof rangeQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const r = await this.reports.salesByPerson(a.tenantId, q);
    return this.out.respond(res, a, q.format, r.json, async () => r.doc);
  }

  @Get('cash-flow')
  @RequirePermission('reports:report:read')
  @RateLimit(EXPORT_LIMIT)
  async cashFlow(
    @Query(new ZodValidationPipe(rangeQuery)) q: z.infer<typeof rangeQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const r = await this.reports.cashFlow(a.tenantId, q);
    return this.out.respond(res, a, q.format, r.json, async () => r.doc);
  }

  @Get('ledger-accounts')
  @RequirePermission('reports:report:read')
  ledgerAccounts() {
    return this.reports.ledgerAccounts(actor().tenantId);
  }

  /** Every account's ledger in one report. For one account, use general-ledger/:accountId. */
  @Get('general-ledger')
  @RequirePermission('reports:report:read')
  @RateLimit(EXPORT_LIMIT)
  async generalLedgerAll(
    @Query(new ZodValidationPipe(rangeQuery)) q: z.infer<typeof rangeQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const r = await this.reports.generalLedgerAll(a.tenantId, q);
    return this.out.respond(res, a, q.format, r.json, async () => r.doc);
  }

  @Get('general-ledger/:accountId')
  @RequirePermission('reports:report:read')
  @RateLimit(EXPORT_LIMIT)
  async generalLedger(
    @Param('accountId', uuid) accountId: string,
    @Query(new ZodValidationPipe(rangeQuery)) q: z.infer<typeof rangeQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    const r = await this.reports.generalLedger(a.tenantId, accountId, q);
    return this.out.respond(res, a, q.format, r.json, async () => r.doc);
  }
}
