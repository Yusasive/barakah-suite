import { Module } from '@nestjs/common';
import { AmanahModule } from '../amanah/amanah.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { HrModule } from '../hr/hr.module.js';
import { JobsController } from './jobs.controller.js';

/** Scheduled work that can also be started from outside (the wake-up call). The jobs themselves live in their modules. */
@Module({ imports: [AmanahModule, BillingModule, HrModule], controllers: [JobsController] })
export class JobsModule {}
