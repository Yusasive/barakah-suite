import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const MFA_TTL_SECONDS = 5 * 60;
const ISSUER = 'barakah-suite';

export interface AccessClaims {
  userId: string;
  tenantId?: string;
  sessionId: string;
}

/** Short-lived signed tokens. Access tokens last 15 minutes; refresh happens silently through the session cookie. */
@Injectable()
export class TokenService {
  private readonly key: Uint8Array;
  constructor(
    @Inject(ENV) env: Env,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    this.key = new TextEncoder().encode(env.JWT_SECRET);
  }

  private async sign(
    claims: Record<string, unknown>,
    sub: string,
    aud: string,
    ttl: number,
  ): Promise<string> {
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
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: aud,
        algorithms: ['HS256'],
        currentDate: this.clock.now(),
      });
      return payload;
    } catch {
      throw new DomainError(
        'UNAUTHENTICATED',
        401,
        'Your session is not valid. Please sign in again',
      );
    }
  }

  async signAccess(c: AccessClaims): Promise<{ token: string; expiresIn: number }> {
    return {
      token: await this.sign(
        { tid: c.tenantId, sid: c.sessionId },
        c.userId,
        'barakah-app',
        ACCESS_TTL_SECONDS,
      ),
      expiresIn: ACCESS_TTL_SECONDS,
    };
  }

  async verifyAccess(token: string): Promise<AccessClaims> {
    const p = await this.verify(token, 'barakah-app');
    if (!p.sub || typeof p.sid !== 'string')
      throw new DomainError(
        'UNAUTHENTICATED',
        401,
        'Your session is not valid. Please sign in again',
      );
    return {
      userId: p.sub,
      tenantId: typeof p.tid === 'string' ? p.tid : undefined,
      sessionId: p.sid,
    };
  }

  /** Carries the Google round trip's secrets in a short-lived cookie, so a callback can be matched to the sign-in that began it. */
  signOauthState(claims: { nonce: string; verifier: string; next: string }, state: string) {
    return this.sign(claims, state, 'barakah-google-oauth', 10 * 60);
  }

  async verifyOauthState(token: string) {
    const p = await this.verify(token, 'barakah-google-oauth');
    if (!p.sub || typeof p.nonce !== 'string' || typeof p.verifier !== 'string')
      throw new DomainError('UNAUTHENTICATED', 401, 'This sign-in has expired. Please try again');
    return {
      state: p.sub,
      nonce: p.nonce,
      verifier: p.verifier,
      next: typeof p.next === 'string' ? p.next : '/dashboard',
    };
  }

  /** Proof that Google vouched for this e-mail, held for the few minutes it takes to name the business. */
  signGoogleSignup(profile: { sub: string; email: string; name: string }) {
    return this.sign(
      { email: profile.email, name: profile.name },
      profile.sub,
      'barakah-google-signup',
      15 * 60,
    );
  }

  async verifyGoogleSignup(token: string): Promise<{ sub: string; email: string; name: string }> {
    const p = await this.verify(token, 'barakah-google-signup');
    if (!p.sub || typeof p.email !== 'string')
      throw new DomainError('UNAUTHENTICATED', 401, 'This sign-up has expired. Please start again');
    return { sub: p.sub, email: p.email, name: typeof p.name === 'string' ? p.name : '' };
  }

  /** Proves the password step passed; only good for completing two-factor. */
  signMfa(userId: string): Promise<string> {
    return this.sign({}, userId, 'barakah-mfa', MFA_TTL_SECONDS);
  }

  async verifyMfa(token: string): Promise<string> {
    const p = await this.verify(token, 'barakah-mfa');
    if (!p.sub)
      throw new DomainError(
        'UNAUTHENTICATED',
        401,
        'Your session is not valid. Please sign in again',
      );
    return p.sub;
  }
}
