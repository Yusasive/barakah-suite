import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { DEFAULT_LIMITS, RATE_LIMIT_KEY, type RateLimitRule } from './rate-limit.decorator.js';
import { type Hit, RateLimiter } from './rate-limiter.js';

function refuse(res: Response, hit: Hit): never {
  res.setHeader('Retry-After', String(hit.resetSeconds));
  throw new DomainError(
    'RATE_LIMITED',
    429,
    `Too many requests. Try again in ${hit.resetSeconds} second${hit.resetSeconds === 1 ? '' : 's'}`,
  );
}

function advertise(res: Response, hit: Hit) {
  res.setHeader('RateLimit-Limit', String(hit.limit));
  res.setHeader('RateLimit-Remaining', String(hit.remaining));
  res.setHeader('RateLimit-Reset', String(hit.resetSeconds));
}

/** Stage one, before anyone is signed in: the caller's address, and any stricter rule declared on the route. */
@Injectable()
export class IpRateLimitGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!this.limiter.enabled) return true;
    const http = ctx.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    if (req.path.startsWith('/health')) return true; // the load balancer's checks must never be throttled
    const ip = req.ip ?? 'unknown';
    const rules =
      this.reflector.getAllAndOverride<RateLimitRule[]>(RATE_LIMIT_KEY, [
        ctx.getHandler(),
        ctx.getClass(),
      ]) ?? [];

    const hits: Hit[] = [await this.limiter.hit(`all:ip:${ip}`, DEFAULT_LIMITS.ipPerMinute, 60)];
    for (const r of rules) {
      const who =
        r.by === 'ip'
          ? ip
          : String((req.body as { email?: unknown } | undefined)?.email ?? '')
              .trim()
              .toLowerCase()
              .slice(0, 254);
      if (!who) continue; // no e-mail in the request: validation will reject it
      hits.push(await this.limiter.hit(`${r.name}:${r.by}:${who}`, r.limit, r.windowSeconds));
    }
    const blocked = hits.find((h) => !h.allowed);
    if (blocked) refuse(res, blocked);
    advertise(
      res,
      hits.reduce((a, b) => (b.remaining < a.remaining ? b : a)),
    );
    return true;
  }
}

/** Stage two, once the person and company are known: per person and per company (TRD 5.7). */
@Injectable()
export class PrincipalRateLimitGuard implements CanActivate {
  constructor(@Inject(RateLimiter) private readonly limiter: RateLimiter) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!this.limiter.enabled) return true;
    const c = currentContext();
    if (!c?.userId) return true;
    const res = ctx.switchToHttp().getResponse<Response>();
    const user = await this.limiter.hit(`all:user:${c.userId}`, DEFAULT_LIMITS.userPerMinute, 60);
    if (!user.allowed) refuse(res, user);
    if (c.tenantId) {
      const tenant = await this.limiter.hit(
        `all:tenant:${c.tenantId}`,
        DEFAULT_LIMITS.tenantPerMinute,
        60,
      );
      if (!tenant.allowed) refuse(res, tenant);
    }
    return true;
  }
}
