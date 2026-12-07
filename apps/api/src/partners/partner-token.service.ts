import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';

export const PARTNER_ACCESS_TTL = 15 * 60;
export const PARTNER_REFRESH_TTL_SECONDS = 14 * 24 * 60 * 60;
export const PARTNER_REFRESH_COOKIE = 'barakah_partner_refresh';

const ISSUER = 'barakah-suite-partner';
const ACCESS_AUD = 'barakah-partner';

@Injectable()
export class PartnerTokenService {
  private readonly key: Uint8Array;
  constructor(
    @Inject(ENV) env: Env,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    // Dedicated signing key: prefer PLATFORM_JWT_SECRET (isolated from tenant JWT_SECRET), falling back to JWT_SECRET in dev/test.
    const secret = env.PLATFORM_JWT_SECRET ?? env.JWT_SECRET;
    this.key = new TextEncoder().encode(`partner:${secret}`);
  }

  async signAccess(partnerId: string): Promise<{ token: string; expiresIn: number }> {
    const iat = Math.floor(this.clock.now().getTime() / 1000);
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(partnerId)
      .setIssuer(ISSUER)
      .setAudience(ACCESS_AUD)
      .setIssuedAt(iat)
      .setExpirationTime(iat + PARTNER_ACCESS_TTL)
      .sign(this.key);
    return { token, expiresIn: PARTNER_ACCESS_TTL };
  }

  async verifyAccess(token: string): Promise<string> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: ACCESS_AUD,
        algorithms: ['HS256'],
        currentDate: this.clock.now(),
      });
      if (!payload.sub) throw new Error('missing sub');
      return payload.sub;
    } catch {
      throw new DomainError(
        'UNAUTHENTICATED',
        401,
        'Your partner session has expired. Please sign in again.',
      );
    }
  }
}
