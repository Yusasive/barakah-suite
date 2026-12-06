import { Controller, Get, Header, Inject } from '@nestjs/common';
import { Public } from '../common/public.decorator.js';
import { type Env, ENV } from '../config/env.js';
import { openApiDocument } from './openapi.js';

/** The public API's description, open to anyone so tools and the developer page can read it (FEAT-05 follow-up). */
@Controller('v1')
export class ApiDocsController {
  private readonly doc: ReturnType<typeof openApiDocument>;
  constructor(@Inject(ENV) env: Env) {
    this.doc = openApiDocument(env.API_BASE_URL);
  }

  @Get('openapi.json')
  @Public()
  @Header('cache-control', 'public, max-age=3600')
  @Header('access-control-allow-origin', '*')
  openapi() {
    return this.doc;
  }
}
