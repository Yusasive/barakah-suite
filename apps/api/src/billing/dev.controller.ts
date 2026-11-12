import { Controller, Get, Inject, NotFoundException, Param, Post } from '@nestjs/common';
import { Public } from '../common/public.decorator.js';
import { type Env, ENV } from '../config/env.js';
import { BillingService } from './billing.service.js';
import { FakeGateway } from './fake.gateway.js';
import { PaymentGateway } from './payment-gateway.js';

/**
 * A stand-in for Paystack's payment page, for development and the browser tests. It exists only while the fake provider is
 * configured, and never in production: in every other case these routes do not exist (404). Paying here goes through the same
 * signed-webhook path a real payment takes, so the whole flow is exercised.
 */
@Controller('dev/fake-gateway')
export class DevGatewayController {
  constructor(
    @Inject(PaymentGateway) private readonly gateway: PaymentGateway,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private fake(): FakeGateway {
    if (this.env.NODE_ENV === 'production' || !(this.gateway instanceof FakeGateway))
      throw new NotFoundException();
    return this.gateway;
  }

  @Get(':reference')
  @Public()
  info(@Param('reference') reference: string) {
    const t = this.fake().transactions.get(reference);
    if (!t) throw new NotFoundException();
    return {
      reference,
      amount: t.amountKobo.toString(),
      currency: t.input.currency,
      status: t.status,
      email: t.input.email,
      callbackUrl: t.input.callbackUrl,
    };
  }

  @Post(':reference/pay')
  @Public()
  async pay(@Param('reference') reference: string) {
    const gateway = this.fake();
    if (!gateway.transactions.has(reference)) throw new NotFoundException();
    gateway.succeed(reference);
    const w = gateway.webhookFor(reference);
    const r = await this.billing.handleWebhook(w.body, w.signature, JSON.parse(w.body.toString()));
    return { ok: true, outcome: r.status };
  }
}
