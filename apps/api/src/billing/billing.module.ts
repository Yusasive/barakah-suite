import { Module } from '@nestjs/common';
import { type Env, ENV } from '../config/env.js';
import { BillingController, WebhooksController } from './billing.controller.js';
import { DevGatewayController } from './dev.controller.js';
import { BillingJobs } from './billing.jobs.js';
import { BillingService } from './billing.service.js';
import { FakeGateway } from './fake.gateway.js';
import { PaymentGateway } from './payment-gateway.js';
import { PaystackGateway } from './paystack.gateway.js';

@Module({
  controllers: [BillingController, WebhooksController, DevGatewayController],
  providers: [
    BillingService,
    BillingJobs,
    // Chosen by configuration. Production refuses the fake (see env validation).
    {
      provide: PaymentGateway,
      useFactory: (env: Env) =>
        env.PAYMENT_PROVIDER === 'paystack'
          ? new PaystackGateway(env)
          : new FakeGateway(env.APP_BASE_URL),
      inject: [ENV],
    },
  ],
  exports: [BillingService, BillingJobs, PaymentGateway],
})
export class BillingModule {}
