import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Response } from 'express';
import { currentContext } from './request-context.js';
import { Logger } from '../logger/logger.js';

/** A business-rule failure with a stable machine code (see TRD section 8.1 and Appendix B). */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
    readonly errors?: Array<{ path: string; message: string; code: string }>,
  ) {
    super(message);
  }
}

const slug = (code: string) => code.toLowerCase().replace(/_/g, '-');

/** Turns every failure into an RFC 7807 problem response. Internal details never reach the client. */
@Catch()
@Injectable()
export class ProblemFilter implements ExceptionFilter {
  constructor(@Inject(Logger) private readonly log: Logger) {}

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
    } else if (err instanceof HttpException) {
      status = err.getStatus();
      code = HttpStatus[status] ?? 'HTTP_ERROR';
      title = err.message;
      detail = err.message;
    }

    if (status >= 500) this.log.error({ err, requestId }, 'unhandled error');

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
