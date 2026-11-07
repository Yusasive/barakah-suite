import { randomUUID } from 'node:crypto';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { runWithContext } from './request-context.js';

/** Gives every request an ID (reusing a sane inbound one) and a context that lives for the whole request. */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const inbound = req.header('x-request-id');
    const requestId = inbound && /^[\w-]{8,64}$/.test(inbound) ? inbound : randomUUID();
    res.setHeader('x-request-id', requestId);
    const source = req.header('x-client') === 'web' ? 'web' : 'api';
    runWithContext({ requestId, actor: 'anonymous', branchScope: 'all', ip: req.ip, source }, next);
  }
}
