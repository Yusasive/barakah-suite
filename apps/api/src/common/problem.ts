import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import type { Response } from 'express';
import { DomainError } from './domain-error.js';
import { currentContext } from './request-context.js';
import { Logger } from '../logger/logger.js';
import { ErrorReporter } from '../monitoring/error-reporter.js';

export { DomainError };

const isParserError = (e: unknown): e is { status: number; type: string } =>
  typeof e === 'object' &&
  e !== null &&
  typeof (e as { status?: unknown }).status === 'number' &&
  ['entity.too.large', 'entity.parse.failed'].includes(String((e as { type?: unknown }).type));

const slug = (code: string) => code.toLowerCase().replace(/_/g, '-');

@Catch()
@Injectable()
export class ProblemFilter implements ExceptionFilter {
  constructor(
    @Inject(Logger) private readonly log: Logger,
    @Optional() @Inject(ErrorReporter) private readonly reporter?: ErrorReporter,
  ) {}

  catch(err: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId = currentContext()?.requestId;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let title = 'Something went wrong';
    let detail =
      'The request could not be completed. Quote the request ID when contacting support.';
    let errors: DomainError['errors'];

    if (err instanceof DomainError) {
      status = err.status;
      code = err.code;
      title = err.message;
      detail = err.message;
      errors = err.errors;
    } else if (isParserError(err)) {
      // Raised by the request body parser before any of our code runs: too large, or not valid JSON.
      status = err.status;
      code = err.type === 'entity.too.large' ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON';
      title = detail =
        err.type === 'entity.too.large'
          ? 'The request is too large'
          : 'The request body is not valid JSON';
    } else if (err instanceof HttpException) {
      status = err.getStatus();
      code = HttpStatus[status] ?? 'HTTP_ERROR';
      title = err.message;
      detail = err.message;
    }

    if (status >= 500) {
      this.log.error({ err, requestId }, 'unhandled error');
      // OPS-02: every server error is recorded, grouped and, when new, announced to staff
      const req = host
        .switchToHttp()
        .getRequest<{ method?: string; originalUrl?: string; route?: { path?: string } }>();
      const rc = currentContext();
      this.reporter?.capture({
        source: 'api',
        error: err,
        method: req?.method,
        path: req?.route?.path ?? req?.originalUrl,
        httpStatus: status,
        requestId,
        companyId: rc?.tenantId,
        userId: rc?.userId,
      });
    }

    res
      .status(status)
      .type('application/problem+json')
      .json({
        type: `https://docs.barakahsuite.com/errors/${slug(code)}`,
        title,
        status,
        code,
        detail,
        requestId,
        ...(errors ? { errors } : {}),
      });
  }
}
