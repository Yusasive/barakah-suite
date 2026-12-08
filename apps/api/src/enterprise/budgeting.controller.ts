import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  HttpCode,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { TenantMember } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { BudgetingService } from './budgeting.service.js';

const uuid = new ParseUUIDPipe();
const koboStr = z.string().regex(/^\d{1,15}$/, 'Amount in kobo');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

const createPeriodSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    startDate: isoDate,
    endDate: isoDate,
    status: z.enum(['draft', 'open', 'closed']).optional(),
  })
  .strict();

const updatePeriodSchema = z
  .object({
    status: z.enum(['draft', 'open', 'closed']),
  })
  .strict();

const importBudgetsSchema = z
  .object({ periodId: z.string().uuid(), csv: z.string().min(1).max(500_000), commit: z.boolean() })
  .strict();

const createBudgetSchema = z
  .object({
    periodId: z.string().uuid(),
    departmentId: z.string().uuid(),
    accountId: z.string().uuid(),
    categoryLabel: z.string().trim().min(2).max(120),
    budgetAmountKobo: koboStr,
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

const reviseBudgetSchema = z
  .object({
    newAmountKobo: koboStr,
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

@Controller('budgeting')
@TenantMember()
export class BudgetingController {
  constructor(@Inject(BudgetingService) private readonly svc: BudgetingService) {}

  @Get('summary')
  summary(@Query('periodId') periodId?: string) {
    return this.svc.summary(actor().tenantId, periodId || undefined);
  }

  @Post('periods')
  createPeriod(
    @Body(new ZodValidationPipe(createPeriodSchema)) body: z.infer<typeof createPeriodSchema>,
  ) {
    return this.svc.createPeriod(actor().tenantId, body);
  }

  @Patch('periods/:id')
  updatePeriod(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePeriodSchema)) body: z.infer<typeof updatePeriodSchema>,
  ) {
    return this.svc.updatePeriod(actor().tenantId, id, body);
  }

  @Post('budgets')
  createBudget(
    @Body(new ZodValidationPipe(createBudgetSchema)) body: z.infer<typeof createBudgetSchema>,
  ) {
    const a = actor();
    return this.svc.createBudget(a.tenantId, a.userId, body);
  }

  @Post('budgets/import')
  @HttpCode(200)
  importBudgets(
    @Body(new ZodValidationPipe(importBudgetsSchema)) body: z.infer<typeof importBudgetsSchema>,
  ) {
    const a = actor();
    return this.svc.importBudgets(a.tenantId, a.userId, body.periodId, body.csv, body.commit);
  }

  @Post('budgets/:id/revise')
  reviseBudget(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(reviseBudgetSchema)) body: z.infer<typeof reviseBudgetSchema>,
  ) {
    const a = actor();
    return this.svc.reviseBudget(a.tenantId, a.userId, id, body);
  }

  @Post('budgets/:id/approve')
  approveBudget(@Param('id', uuid) id: string) {
    const a = actor();
    return this.svc.approveBudget(a.tenantId, a.userId, id);
  }
}
