import { Module } from '@nestjs/common';
import { AmanahModule } from '../amanah/amanah.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { HrModule } from '../hr/hr.module.js';
import { PrivacyModule } from '../privacy/privacy.module.js';
import { JobsController } from './jobs.controller.js';

@Module({
  imports: [AmanahModule, BillingModule, HrModule, PrivacyModule],
  controllers: [JobsController],
})
export class JobsModule {}
