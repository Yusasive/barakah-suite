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
} from '@nestjs/common';
import { z } from 'zod';
import { expenseSchema, reimburseExpenseSchema } from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { type ExpenseActor, ExpensesService } from './expenses.service.js';

const uuid = new ParseUUIDPipe();
const listQuery = z
  .object({
    state: z
      .string()
      .regex(/^[a-z_]{2,30}$/)
      .optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  })
  .strict();

function who(): ExpenseActor {
  const a = actor();
  return {
    tenantId: a.tenantId,
    userId: a.userId,
    seeAll: a.permissions.has('accounting:expense:approve'),
  };
}

/** Expense claims. Approval itself is the workflow engine's: /workflow/instances/:workflowId/(submit|approve|reject|request_changes...). */
@Controller('accounting')
@RequireModule('accounting')
export class ExpensesController {
  constructor(@Inject(ExpensesService) private readonly expenses: ExpensesService) {}

  @Get('expenses')
  @RequirePermission('accounting:expense:read')
  list(@Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.expenses.list(who(), q);
  }
  @Get('expense-categories')
  @RequirePermission('accounting:expense:create')
  categories() {
    return this.expenses.categories(actor().tenantId);
  }
  @Post('expenses')
  @RequirePermission('accounting:expense:create')
  create(@Body(new ZodValidationPipe(expenseSchema)) b: z.infer<typeof expenseSchema>) {
    return this.expenses.create(who(), b);
  }
  @Get('expenses/:id')
  @RequirePermission('accounting:expense:read')
  get(@Param('id', uuid) id: string) {
    return this.expenses.get(who(), id);
  }
  @Patch('expenses/:id')
  @HttpCode(200)
  @RequirePermission('accounting:expense:create')
  update(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(expenseSchema)) b: z.infer<typeof expenseSchema>,
  ) {
    return this.expenses.update(who(), id, b);
  }
  @Delete('expenses/:id')
  @HttpCode(204)
  @RequirePermission('accounting:expense:create')
  async remove(@Param('id', uuid) id: string) {
    await this.expenses.remove(who(), id);
  }
  @Post('expenses/:id/reimburse')
  @HttpCode(200)
  @RequirePermission('accounting:payment:create')
  reimburse(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(reimburseExpenseSchema)) b: z.infer<typeof reimburseExpenseSchema>,
  ) {
    return this.expenses.reimburse(who(), id, b);
  }
}
