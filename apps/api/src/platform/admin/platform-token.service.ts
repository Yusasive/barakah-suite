import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import { Clock } from '../../common/clock.js';
import { DomainError } from '../../common/domain-error.js';
import { type Env, ENV } from '../../config/env.js';

export const PLATFORM_ACCESS_TTL = 15 * 60;
export const PLATFORM_MFA_TTL = 5 * 60;
const ISSUER = 'barakah-suite-platform';
const ACCESS_AUD = 'barakah-platform';
const MFA_AUD = 'barakah-platform-mfa';

/** Staff tokens. A different key, issuer and audience from tenant tokens, so neither kind is ever accepted as the other. */
@Injectable()
export class PlatformTokenService {
  private readonly key?: Uint8Array;
  constructor(
    @Inject(ENV) env: Env,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    if (env.PLATFORM_JWT_SECRET) this.key = new TextEncoder().encode(env.PLATFORM_JWT_SECRET);
  }

  private async sign(sub: string, aud: string, ttl: number, claims: Record<string, unknown> = {}) {
    if (!this.key) throw new Error('The platform realm is not configured');
    const iat = Math.floor(this.clock.now().getTime() / 1000);
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(sub)
      .setIssuer(ISSUER)
      .setAudience(aud)
      .setIssuedAt(iat)
      .setExpirationTime(iat + ttl)
      .sign(this.key);
  }

  private async verify(token: string, aud: string) {
    if (!this.key) throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: aud,
        algorithms: ['HS256'],
        currentDate: this.clock.now(),
      });
      if (!payload.sub) throw new Error('no subject');
      return payload.sub;
    } catch {
      throw new DomainError(
        'UNAUTHENTICATED',
        401,
        'Your session is not valid. Please sign in again',
      );
    }
  }

  async signAccess(userId: string): Promise<{ token: string; expiresIn: number }> {
    return {
      token: await this.sign(userId, ACCESS_AUD, PLATFORM_ACCESS_TTL),
      expiresIn: PLATFORM_ACCESS_TTL,
    };
  }
  verifyAccess = (token: string): Promise<string> => this.verify(token, ACCESS_AUD);

  signMfa = (userId: string): Promise<string> => this.sign(userId, MFA_AUD, PLATFORM_MFA_TTL);
  verifyMfa = (token: string): Promise<string> => this.verify(token, MFA_AUD);
}
