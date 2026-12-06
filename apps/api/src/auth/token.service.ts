import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const MFA_TTL_SECONDS = 5 * 60;
const ISSUER = 'barakah-suite';

/** A read-only support session a business approved (SEC-06). It views the company as its owner, never writes. */
export interface SupportClaims {
  grantId: string;
  tenantId: string;
  /** whose view of the company the session shows (the business owner) */
  ownerUserId: string;
  staffId: string;
  staffName: string;
  /** seconds since the epoch: when this token was issued */
  issuedAt: number;
}
export const SUPPORT_TTL_SECONDS = 15 * 60;
const SUPPORT_AUDIENCE = 'barakah-support';

export type SignInMethod = 'password' | 'google';

export interface AccessClaims {
  userId: string;
  tenantId?: string;
  sessionId: string;
  /** how this sign-in began, so a business can allow only some methods (FEAT-08) */
  signInMethod?: SignInMethod;
}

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
        { tid: c.tenantId, sid: c.sessionId, ...(c.signInMethod ? { sim: c.signInMethod } : {}) },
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
      signInMethod: p.sim === 'password' || p.sim === 'google' ? p.sim : undefined,
    };
  }

  /** Never longer than SUPPORT_TTL_SECONDS, and never past the grant's own end. */
  async signSupport(
    c: Omit<SupportClaims, 'issuedAt'>,
    secondsLeft: number,
  ): Promise<{ token: string; expiresIn: number }> {
    const ttl = Math.max(1, Math.min(SUPPORT_TTL_SECONDS, Math.floor(secondsLeft)));
    return {
      token: await this.sign(
        { gid: c.grantId, tid: c.tenantId, stf: c.staffId, stn: c.staffName },
        c.ownerUserId,
        SUPPORT_AUDIENCE,
        ttl,
      ),
      expiresIn: ttl,
    };
  }

  async verifySupport(token: string): Promise<SupportClaims> {
    const p = await this.verify(token, SUPPORT_AUDIENCE);
    if (
      !p.sub ||
      typeof p.gid !== 'string' ||
      typeof p.tid !== 'string' ||
      typeof p.stf !== 'string' ||
      typeof p.stn !== 'string' ||
      typeof p.iat !== 'number'
    )
      throw new DomainError('UNAUTHENTICATED', 401, 'This support session is not valid');
    return {
      grantId: p.gid,
      tenantId: p.tid,
      ownerUserId: p.sub,
      staffId: p.stf,
      staffName: p.stn,
      issuedAt: p.iat,
    };
  }

  /** Which kind of token this is, read without trusting it; the matching verify call does the checking. */
  static audienceOf(token: string): string | undefined {
    try {
      const body = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
      return typeof body.aud === 'string' ? body.aud : undefined;
    } catch {
      return undefined;
    }
  }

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

  /** The step between password (or Google) and the authenticator code; it remembers which came first. */
  signMfa(userId: string, signInMethod: SignInMethod = 'password'): Promise<string> {
    return this.sign({ sim: signInMethod }, userId, 'barakah-mfa', MFA_TTL_SECONDS);
  }

  async verifyMfaMethod(token: string): Promise<{ userId: string; signInMethod: SignInMethod }> {
    const userId = await this.verifyMfa(token);
    const p = await this.verify(token, 'barakah-mfa');
    return { userId, signInMethod: p.sim === 'google' ? 'google' : 'password' };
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
