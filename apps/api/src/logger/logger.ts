import { Inject, Injectable } from '@nestjs/common';
import pino, { type Logger as Pino } from 'pino';
import { type Env, ENV } from '../config/env.js';
import { currentContext } from '../common/request-context.js';

/** Structured JSON logs, one line per event, always with request and tenant IDs. No secrets or personal data. */
@Injectable()
export class Logger {
  private readonly p: Pino;

  constructor(@Inject(ENV) env: Env) {
    this.p = pino({
      level: env.LOG_LEVEL,
      redact: ['password', '*.password', 'authorization', '*.token', 'req.headers.authorization'],
    });
  }

  private base() {
    const c = currentContext();
    return { requestId: c?.requestId, tenantId: c?.tenantId, userId: c?.userId };
  }

  info(obj: object, msg: string) {
    this.p.info({ ...this.base(), ...obj }, msg);
  }
  warn(obj: object, msg: string) {
    this.p.warn({ ...this.base(), ...obj }, msg);
  }
  error(obj: object, msg: string) {
    this.p.error({ ...this.base(), ...obj }, msg);
  }
}
