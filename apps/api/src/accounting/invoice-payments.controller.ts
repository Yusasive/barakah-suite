import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { InvoicePaymentsService } from './invoice-payments.service.js';

const account = z
  .object({
    bankCode: z.string().regex(/^\d{3,6}$/),
    accountNumber: z.string().regex(/^\d{10}$/, 'A Nigerian account number has 10 digits'),
  })
  .strict();
const toggle = z.object({ enabled: z.boolean() }).strict();
const pay = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict();
const confirm = z.object({ reference: z.string().min(10).max(120) }).strict();

/** Where the business is paid when a customer pays an invoice online. Changing it moves money, so it needs the settings permission and is always recorded. */
@Controller('accounting/online-payments')
@RequireModule('accounting')
export class InvoicePaymentsController {
  constructor(@Inject(InvoicePaymentsService) private readonly pay: InvoicePaymentsService) {}

  @Get()
  @RequirePermission('org:settings:read')
  status() {
    return this.pay.status(actor().tenantId);
  }
  @Get('banks')
  @RequirePermission('org:settings:read')
  async banks() {
    return { banks: await this.pay.banks() };
  }
  @Post('lookup')
  @HttpCode(200)
  @RequirePermission('org:settings:edit')
  @RateLimit({ name: 'payout-lookup', limit: 30, windowSeconds: 3600, by: 'ip' })
  lookup(@Body(new ZodValidationPipe(account)) b: z.infer<typeof account>) {
    return this.pay.lookup(b.bankCode, b.accountNumber);
  }
  @Put()
  @RequirePermission('org:settings:edit')
  @RateLimit({ name: 'payout-connect', limit: 10, windowSeconds: 3600, by: 'ip' })
  connect(@Body(new ZodValidationPipe(account)) b: z.infer<typeof account>) {
    const a = actor();
    return this.pay.connect(a, b);
  }
  @Patch()
  @HttpCode(200)
  @RequirePermission('org:settings:edit')
  setEnabled(@Body(new ZodValidationPipe(toggle)) b: z.infer<typeof toggle>) {
    return this.pay.setEnabled(actor(), b.enabled);
  }
}

/** The customer's side. No sign-in: a valid invoice link is the credential, and it can only ever pay that invoice. */
@Controller('public')
export class PublicInvoicePaymentsController {
  constructor(@Inject(InvoicePaymentsService) private readonly pay: InvoicePaymentsService) {}

  @Post('invoices/:token/pay')
  @Public()
  @HttpCode(200)
  @RateLimit({ name: 'public-invoice-pay', limit: 20, windowSeconds: 3600, by: 'ip' })
  start(@Param('token') token: string, @Body(new ZodValidationPipe(pay)) b: z.infer<typeof pay>) {
    return this.pay.start(token, b.email);
  }

  @Post('invoices/:token/confirm')
  @Public()
  @HttpCode(200)
  @RateLimit({ name: 'public-invoice-confirm', limit: 60, windowSeconds: 600, by: 'ip' })
  confirm(
    @Param('token') token: string,
    @Body(new ZodValidationPipe(confirm)) b: z.infer<typeof confirm>,
  ) {
    return this.pay.confirm(token, b.reference);
  }
}
