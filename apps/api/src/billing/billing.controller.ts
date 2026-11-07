import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { AllowWhenReadOnly, RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { Public } from '../common/public.decorator.js';
import { currentContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { BillingService, type BillingActor } from './billing.service.js';

const checkoutSchema = z
  .object({ planKey: z.string().min(1).max(60), period: z.enum(['monthly', 'yearly']) })
  .strict();
const uuid = new ParseUUIDPipe();

function actor(): BillingActor {
  const c = currentContext();
  if (!c?.tenantId || !c.userId) throw new DomainError('UNAUTHENTICATED', 401, 'Sign in first');
  return { userId: c.userId, tenantId: c.tenantId };
}

/** Billing routes carry AllowWhenReadOnly: a lapsed company must always be able to see its plan and pay to come back. */
@Controller('billing')
export class BillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}

  @Get('plans')
  @Public()
  plans() {
    return this.billing.listPlans();
  }

  @Get('subscription')
  @AllowWhenReadOnly()
  @RequirePermission('billing:subscription:read')
  subscription() {
    return this.billing.getSubscription(actor().tenantId);
  }

  @Post('checkout')
  @HttpCode(200)
  @AllowWhenReadOnly()
  @RequirePermission('billing:subscription:create')
  @RateLimit({ name: 'billing-checkout', limit: 30, windowSeconds: 3600, by: 'ip' })
  checkout(
    @Body(new ZodValidationPipe(checkoutSchema)) b: z.infer<typeof checkoutSchema>,
    @Headers('idempotency-key') key?: string,
  ) {
    if (key !== undefined && !/^[A-Za-z0-9_-]{8,100}$/.test(key))
      throw new DomainError(
        'INVALID_IDEMPOTENCY_KEY',
        400,
        'Idempotency-Key must be 8-100 letters, digits, - or _',
      );
    return this.billing.checkout(actor(), b, key);
  }

  @Post('cancel')
  @HttpCode(204)
  @AllowWhenReadOnly()
  @RequirePermission('billing:subscription:edit')
  async cancel() {
    await this.billing.cancel(actor());
  }

  @Post('resume')
  @HttpCode(204)
  @AllowWhenReadOnly()
  @RequirePermission('billing:subscription:edit')
  async resume() {
    await this.billing.resume(actor());
  }

  @Get('invoices')
  @AllowWhenReadOnly()
  @RequirePermission('billing:subscription:read')
  invoices() {
    return this.billing.listInvoices(actor().tenantId);
  }

  @Get('invoices/:id')
  @AllowWhenReadOnly()
  @RequirePermission('billing:subscription:read')
  invoice(@Param('id', uuid) id: string) {
    return this.billing.getInvoice(actor().tenantId, id);
  }
}

/** The payment provider calls this. It has no sign-in: the signature over the exact bytes is the credential. */
@Controller('webhooks')
export class WebhooksController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}

  @Post('paystack')
  @HttpCode(200)
  @Public()
  @RateLimit({ name: 'webhook-paystack', limit: 600, windowSeconds: 60, by: 'ip' })
  paystack(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('x-paystack-signature') signature: string | undefined,
    @Body() body: unknown,
  ) {
    return this.billing.handleWebhook(req.rawBody ?? Buffer.alloc(0), signature, body);
  }
}
