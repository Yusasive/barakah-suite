import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { z } from 'zod';
import { enquirySchema } from '@barakah/contracts';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { EnquiriesService } from './enquiries.service.js';

@Controller('public')
export class EnquiriesController {
  constructor(@Inject(EnquiriesService) private readonly enquiries: EnquiriesService) {}

  @Post('enquiries')
  @Public()
  @HttpCode(202)
  @RateLimit({ name: 'public-enquiry', limit: 5, windowSeconds: 600, by: 'ip' })
  async receive(
    @Body(new ZodValidationPipe(enquirySchema)) b: z.infer<typeof enquirySchema>,
    @Req() req: Request,
  ) {
    await this.enquiries.receive(b, req.ip);
    return { received: true };
  }
}
