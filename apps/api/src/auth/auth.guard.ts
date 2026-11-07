import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { DomainError } from '../common/domain-error.js';
import { IS_PUBLIC } from '../common/public.decorator.js';
import { currentContext } from '../common/request-context.js';
import { TokenService } from './token.service.js';

/** Deny by default: every route needs a valid access token unless it is marked @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TokenService) private readonly tokens: TokenService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]))
      return true;
    const header = ctx.switchToHttp().getRequest<Request>().header('authorization');
    const m = header?.match(/^Bearer (\S+)$/i);
    if (!m) throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
    const claims = await this.tokens.verifyAccess(m[1]!);
    const rc = currentContext();
    if (rc)
      Object.assign(rc, {
        actor: 'tenant_user',
        userId: claims.userId,
        tenantId: claims.tenantId,
        sessionId: claims.sessionId,
      });
    return true;
  }
}
