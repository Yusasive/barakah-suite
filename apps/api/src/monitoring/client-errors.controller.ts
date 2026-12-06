import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { ErrorReporter } from './error-reporter.js';

const clientError = z
  .object({
    app: z.enum(['web', 'admin']),
    name: z.string().max(100).optional(),
    message: z.string().min(1).max(1000),
    stack: z.string().max(8000).optional(),
    url: z.string().max(500).optional(),
    digest: z.string().max(100).optional(),
  })
  .strict();

/** Where the two web apps report a crash in the browser (OPS-02). Open to anyone, so small, strict and throttled. */
@Controller('monitoring')
export class ClientErrorsController {
  constructor(@Inject(ErrorReporter) private readonly reporter: ErrorReporter) {}

  @Post('client-errors')
  @HttpCode(204)
  @Public()
  @RateLimit({ name: 'client-errors', limit: 30, windowSeconds: 600, by: 'ip' })
  report(
    @Body(new ZodValidationPipe(clientError)) b: z.infer<typeof clientError>,
    @Req() req: Request,
  ) {
    let path: string | undefined;
    try {
      path = b.url ? new URL(b.url).pathname : undefined;
    } catch {
      path = undefined;
    }
    this.reporter.capture({
      source: b.app,
      name: b.name,
      message: b.message,
      stack: b.stack,
      path,
      context: {
        userAgent: req.header('user-agent')?.slice(0, 200) ?? null,
        ...(b.digest ? { digest: b.digest } : {}),
      },
    });
  }
}
