import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  NestMiddleware,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import { json, text, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { DomainError } from '../common/domain-error.js';
import type { Env } from '../config/env.js';

export function configureApp(app: INestApplication, env: Env): void {
  const express = app as NestExpressApplication;
  express.set('trust proxy', env.TRUST_PROXY_HOPS); // only then is X-Forwarded-For believed: otherwise anyone could spoof an address
  express.disable('x-powered-by');
  // Compress JSON, text, and CSV payloads >= 1 KB with Brotli or Gzip to cut wire transfer size by 70–85%.
  express.use((req: Request, res: Response, next: NextFunction) => {
    const ae = req.header('accept-encoding') ?? '';
    const enc = /\bbr\b/i.test(ae) ? 'br' : /\bgzip\b/i.test(ae) ? 'gzip' : null;
    if (!enc) return next();
    const origSend = res.send.bind(res);
    res.send = ((body?: unknown) => {
      if (res.headersSent || res.getHeader('content-encoding')) return origSend(body);
      const ct = String(res.getHeader('content-type') ?? '');
      const compressible =
        typeof body === 'string' || Buffer.isBuffer(body)
          ? !ct || /\b(json|text\/|csv|xml|svg)\b/i.test(ct)
          : false;
      if (!compressible) return origSend(body);
      const raw = Buffer.isBuffer(body) ? body : Buffer.from(body as string, 'utf8');
      if (raw.length < 1024) return origSend(body);
      const compressed =
        enc === 'br'
          ? brotliCompressSync(raw, {
              params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 },
            })
          : gzipSync(raw, { level: 6 });
      res.setHeader('Content-Encoding', enc);
      res.setHeader('Content-Length', compressed.length);
      const vary = res.getHeader('vary');
      res.setHeader('Vary', vary ? `${String(vary)}, Accept-Encoding` : 'Accept-Encoding');
      return origSend(compressed);
    }) as Response['send'];
    next();
  });
  // Answers carry personal and financial data, so no browser or proxy may keep a copy. Set for every response, errors included.
  express.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });
  express.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"],
        },
      },
      strictTransportSecurity: { maxAge: 63_072_000, includeSubDomains: true, preload: true },
      referrerPolicy: { policy: 'no-referrer' },
      crossOriginResourcePolicy: { policy: 'same-site' },
      crossOriginOpenerPolicy: { policy: 'same-origin' },
    }),
  );
  express.enableCors({
    origin: [
      ...new Set(
        [env.APP_BASE_URL, env.SITE_BASE_URL, env.ADMIN_BASE_URL, env.PARTNER_BASE_URL].map(
          (u) => new URL(u).origin,
        ),
      ),
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: [
      'content-type',
      'authorization',
      'idempotency-key',
      'x-request-id',
      'x-client',
      'x-branch-id',
      'x-upload-key',
      'if-match',
    ],
    exposedHeaders: [
      'content-disposition', // lets the app read a download's file name
      'x-request-id',
      'retry-after',
      'ratelimit-limit',
      'ratelimit-remaining',
      'ratelimit-reset',
      'etag',
    ],
    maxAge: 600,
  });
  const keepRaw = (req: unknown, _res: unknown, buf: Buffer) => {
    (req as Request & { rawBody?: Buffer }).rawBody = buf;
  };
  const small = json({ limit: '1mb', verify: keepRaw });
  const large = json({ limit: '15mb', verify: keepRaw }); // document uploads: 10 MB of file is about 13.4 MB as base64 (DOC-001)
  const logoUpload = json({ limit: '3mb', verify: keepRaw }); // a 2 MB logo is about 2.8 MB as base64
  const applicantFile = json({ limit: '7mb', verify: keepRaw }); // a 5 MB CV is about 6.7 MB as base64
  // attendance devices on the ZKTeco ADMS protocol send tab-separated text, whatever content type they claim
  const deviceText = text({ type: () => true, limit: '2mb' });
  express.use((req: Request, res: Response, next: NextFunction) =>
    req.method === 'POST' && req.path.startsWith('/iclock/')
      ? deviceText(req, res, next)
      : req.method === 'POST' &&
          (req.path.startsWith('/attachments/') || req.path.startsWith('/amanah/kyc/'))
        ? large(req, res, next)
        : req.method === 'POST' &&
            /^\/public\/careers\/[^/]+\/applications\/[^/]+\/files$/.test(req.path)
          ? applicantFile(req, res, next)
          : req.method === 'PUT' && req.path === '/org/logo'
            ? logoUpload(req, res, next)
            : small(req, res, next),
  );
  express.use(
    (err: { status?: number; type?: string }, req: Request, res: Response, next: NextFunction) => {
      if (err?.type !== 'entity.too.large' && err?.type !== 'entity.parse.failed') return next(err);
      const tooLarge = err.type === 'entity.too.large';
      const requestId = req.header('x-request-id') ?? randomUUID();
      res.setHeader('x-request-id', requestId);
      res
        .status(tooLarge ? 413 : 400)
        .type('application/problem+json')
        .json({
          type: `https://docs.barakahsuite.com/errors/${tooLarge ? 'payload-too-large' : 'invalid-json'}`,
          title: tooLarge ? 'The request is too large' : 'The request body is not valid JSON',
          status: tooLarge ? 413 : 400,
          code: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON',
          detail: tooLarge
            ? 'Send less data in one request'
            : 'Check the request body and send it again',
          requestId,
        });
    },
  );
}

@Injectable()
export class RequireJsonMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    // attendance devices speak their own text protocol
    if (req.originalUrl.startsWith('/iclock/')) return next();
    const hasBody =
      ['POST', 'PUT', 'PATCH'].includes(req.method) &&
      (Number(req.header('content-length')) > 0 || req.header('transfer-encoding') === 'chunked');
    if (hasBody && !/^application\/json\b/i.test(req.header('content-type') ?? '')) {
      throw new DomainError('UNSUPPORTED_MEDIA_TYPE', 415, 'Send the request as application/json');
    }
    next();
  }
}
