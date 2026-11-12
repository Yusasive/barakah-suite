import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { DomainError } from '../../common/domain-error.js';
import { PlatformAuthService, type StaffProfile } from './platform-auth.service.js';
import { PlatformTokenService } from './platform-token.service.js';

export type StaffRequest = Request & { staff?: StaffProfile };

/** Staff routes need a platform access token. A tenant token fails here (different key, issuer and audience). */
@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(
    @Inject(PlatformTokenService) private readonly tokens: PlatformTokenService,
    @Inject(PlatformAuthService) private readonly auth: PlatformAuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<StaffRequest>();
    const m = req.header('authorization')?.match(/^Bearer (\S+)$/i);
    if (!m) throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
    req.staff = await this.auth.staff(await this.tokens.verifyAccess(m[1]!));
    return true;
  }
}
