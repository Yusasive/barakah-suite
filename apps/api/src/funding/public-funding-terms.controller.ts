import { Controller, Get, Inject, Param } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { FundingService } from './funding.service.js';

const versionParam = z.string().regex(/^[0-9A-Za-z._-]{3,60}$/);

/** The Funding Terms and Conditions staff have published: shown on the public site and in the app. */
@Controller('public/funding-terms')
export class PublicFundingTermsController {
  constructor(@Inject(FundingService) private readonly funding: FundingService) {}

  @Get()
  @Public()
  @RateLimit({ name: 'public-funding-terms', limit: 120, windowSeconds: 60, by: 'ip' })
  current() {
    return this.funding.publishedTerms();
  }

  /** A past version, so the wording a business agreed to can be shown again. */
  @Get(':version')
  @Public()
  @RateLimit({ name: 'public-funding-terms', limit: 120, windowSeconds: 60, by: 'ip' })
  version(@Param('version') version: string) {
    return this.funding.publishedTerms(new ZodValidationPipe(versionParam).transform(version));
  }
}
