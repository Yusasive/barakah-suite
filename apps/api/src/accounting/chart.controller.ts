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
import type { Response } from 'express';
import type { z } from 'zod';
import { accountSchema, importAccountsSchema, updateAccountSchema } from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { ChartService } from './chart.service.js';

const uuid = new ParseUUIDPipe();

/** The chart of accounts. Posting to it is the ledger's job; this is how the chart itself is kept. */
@Controller('accounting')
@RequireModule('accounting')
export class ChartController {
  constructor(@Inject(ChartService) private readonly chart: ChartService) {}

  @Get('chart')
  @RequirePermission('accounting:account:read')
  tree() {
    return this.chart.tree(actor().tenantId);
  }

  @Get('chart/export')
  @RequirePermission('accounting:account:export')
  async export(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="chart-of-accounts.csv"');
    return this.chart.exportCsv(actor().tenantId);
  }

  @Post('chart/import')
  @HttpCode(200)
  @RequirePermission('accounting:account:create')
  import(
    @Body(new ZodValidationPipe(importAccountsSchema)) b: z.infer<typeof importAccountsSchema>,
  ) {
    return this.chart.importCsv(actor(), b);
  }

  @Post('accounts')
  @RequirePermission('accounting:account:create')
  create(@Body(new ZodValidationPipe(accountSchema)) b: z.infer<typeof accountSchema>) {
    return this.chart.create(actor(), b);
  }

  @Patch('accounts/:id')
  @HttpCode(204)
  @RequirePermission('accounting:account:edit')
  async update(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateAccountSchema)) b: z.infer<typeof updateAccountSchema>,
  ) {
    await this.chart.update(actor(), id, b);
  }

  @Post('accounts/:id/deactivate')
  @HttpCode(204)
  @RequirePermission('accounting:account:edit')
  async deactivate(@Param('id', uuid) id: string) {
    await this.chart.setActive(actor(), id, false);
  }

  @Post('accounts/:id/reactivate')
  @HttpCode(204)
  @RequirePermission('accounting:account:edit')
  async reactivate(@Param('id', uuid) id: string) {
    await this.chart.setActive(actor(), id, true);
  }
}
