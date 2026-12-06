import { timingSafeEqual } from 'node:crypto';
import { Controller, Headers, HttpCode, Inject, NotFoundException, Post } from '@nestjs/common';
import { AmanahService } from '../amanah/amanah.service.js';
import { BillingJobs } from '../billing/billing.jobs.js';
import { Public } from '../common/public.decorator.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';
import { HrReminderJobs } from '../hr/hr-reminders.jobs.js';
import { PrivacyService } from '../privacy/privacy.service.js';
import { RateLimit } from '../security/rate-limit.decorator.js';

@Controller('internal/jobs')
export class JobsController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(HrReminderJobs) private readonly hr: HrReminderJobs,
    @Inject(BillingJobs) private readonly billing: BillingJobs,
    @Inject(AmanahService) private readonly amanah: AmanahService,
    @Inject(PrivacyService) private readonly privacy: PrivacyService,
  ) {}

  @Post('run')
  @HttpCode(200)
  @Public()
  @RateLimit({ name: 'jobs-run', limit: 30, windowSeconds: 3600, by: 'ip' })
  async run(@Headers('x-cron-secret') secret: string | undefined) {
    const expected = this.env.CRON_SECRET;
    if (!expected) throw new NotFoundException();
    const a = Buffer.from(secret ?? '');
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw new DomainError('FORBIDDEN', 403, 'Not allowed');
    const [hr, billing, amanah, privacy] = await Promise.all([
      this.hr.tick(),
      this.billing.tick(),
      this.amanah.tick(),
      this.privacy.anonymiseDue(),
    ]);
    return { hr, billing, amanah, privacy };
  }
}
