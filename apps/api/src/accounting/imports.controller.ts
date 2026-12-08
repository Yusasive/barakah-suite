import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { z } from 'zod';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { ImportsService } from './imports.service.js';

const body = z
  .object({
    csv: z.string().min(1).max(900_000),

    commit: z.boolean(),

    finalise: z.boolean().optional(),
  })
  .strict();
type Body = z.infer<typeof body>;
const LIMIT = { name: 'accounting-import', limit: 60, windowSeconds: 3600, by: 'ip' as const };

const need = (permission: string, what: string) => {
  if (!actor().permissions.has(permission))
    throw new DomainError(
      'FORBIDDEN',
      403,
      `You may import them as drafts, but not ${what}. Ask someone who may approve them`,
    );
};

@Controller('accounting/imports')
@RequireModule('accounting')
export class ImportsController {
  constructor(@Inject(ImportsService) private readonly imports: ImportsService) {}

  @Post('items')
  @HttpCode(200)
  @RequirePermission('accounting:item:create')
  @RateLimit(LIMIT)
  items(@Body(new ZodValidationPipe(body)) b: Body) {
    return this.imports.items(actor(), b.csv, b.commit);
  }

  @Post('invoices')
  @HttpCode(200)
  @RequirePermission('accounting:invoice:create')
  @RateLimit(LIMIT)
  invoices(@Body(new ZodValidationPipe(body)) b: Body) {
    if (b.finalise) need('accounting:invoice:approve', 'issue them straight away');
    return this.imports.invoices(actor(), b.csv, b.commit, Boolean(b.finalise));
  }

  @Post('bills')
  @HttpCode(200)
  @RequirePermission('accounting:bill:create')
  @RateLimit(LIMIT)
  bills(@Body(new ZodValidationPipe(body)) b: Body) {
    if (b.finalise) need('accounting:bill:approve', 'post them straight away');
    return this.imports.bills(actor(), b.csv, b.commit, Boolean(b.finalise));
  }

  @Post('receipts')
  @HttpCode(200)
  @RequirePermission('accounting:payment:create')
  @RateLimit(LIMIT)
  receipts(@Body(new ZodValidationPipe(body)) b: Body) {
    return this.imports.receipts(actor(), b.csv, b.commit);
  }

  @Post('supplier-payments')
  @HttpCode(200)
  @RequirePermission('accounting:payment:create')
  @RateLimit(LIMIT)
  supplierPayments(@Body(new ZodValidationPipe(body)) b: Body) {
    return this.imports.supplierPayments(actor(), b.csv, b.commit);
  }

  @Post('journals')
  @HttpCode(200)
  @RequirePermission('accounting:journal:create')
  @RateLimit(LIMIT)
  journals(@Body(new ZodValidationPipe(body)) b: Body) {
    return this.imports.journals(actor(), b.csv, b.commit);
  }
}
