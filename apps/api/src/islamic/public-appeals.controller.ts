import { Controller, Get, Inject, Param } from '@nestjs/common';
import { Public } from '../common/public.decorator.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { IslamicService } from './islamic.service.js';

@Controller('public/appeals')
export class PublicAppealsController {
  constructor(@Inject(IslamicService) private readonly islamic: IslamicService) {}

  @Get(':token')
  @Public()
  @RateLimit({ name: 'public-appeal', limit: 60, windowSeconds: 60, by: 'ip' })
  getAppeal(@Param('token') token: string) {
    return this.islamic.publicAppeal(token);
  }
}
