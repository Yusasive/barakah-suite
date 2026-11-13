import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

/** What Google tells us about the person, after every check has passed. */
export interface GoogleProfile {
  /** Google's stable id for the account. The e-mail can change hands; this cannot. */
  sub: string;
  email: string;
  name: string;
}

const b64url = (b: Buffer) => b.toString('base64url');

/**
 * Talks to Google: builds the sign-in address (authorization code with PKCE, a state and a nonce) and turns the returned
 * code into a verified profile. The only class that touches Google, so tests replace it.
 */
@Injectable()
export class GoogleService {
  private readonly jwks = createRemoteJWKSet(new URL(JWKS_URL));

  constructor(@Inject(ENV) private readonly env: Env) {}

  get enabled(): boolean {
    return Boolean(this.env.GOOGLE_CLIENT_ID && this.env.GOOGLE_CLIENT_SECRET);
  }

  get redirectUri(): string {
    return `${this.env.API_BASE_URL.replace(/\/$/, '')}/auth/google/callback`;
  }

  /** Fresh one-time values for a sign-in. The verifier and nonce stay with us; Google only sees the challenge. */
  begin(): { state: string; nonce: string; verifier: string; url: string } {
    const state = b64url(randomBytes(24));
    const nonce = b64url(randomBytes(24));
    const verifier = b64url(randomBytes(48));
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const u = new URL(AUTH_URL);
    u.search = new URLSearchParams({
      client_id: this.env.GOOGLE_CLIENT_ID!,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return { state, nonce, verifier, url: u.toString() };
  }

  /** Exchanges the code for Google's signed ID token and checks it: signature, issuer, audience, expiry, nonce, verified e-mail. */
  async profileFromCode(code: string, verifier: string, nonce: string): Promise<GoogleProfile> {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: this.env.GOOGLE_CLIENT_ID!,
        client_secret: this.env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: this.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new DomainError('GOOGLE_FAILED', 502, 'Google did not accept the sign-in');
    const { id_token } = (await res.json()) as { id_token?: string };
    if (!id_token) throw new DomainError('GOOGLE_FAILED', 502, 'Google did not accept the sign-in');

    let payload;
    try {
      ({ payload } = await jwtVerify(id_token, this.jwks, {
        issuer: ISSUERS,
        audience: this.env.GOOGLE_CLIENT_ID!,
        algorithms: ['RS256'],
      }));
    } catch {
      throw new DomainError('GOOGLE_FAILED', 502, 'Google did not accept the sign-in');
    }
    if (payload.nonce !== nonce)
      throw new DomainError('GOOGLE_FAILED', 400, 'This sign-in does not match the one we began');
    if (typeof payload.email !== 'string' || !payload.sub)
      throw new DomainError('GOOGLE_FAILED', 502, 'Google did not share an e-mail address');
    if (payload.email_verified !== true)
      throw new DomainError(
        'GOOGLE_EMAIL_UNVERIFIED',
        403,
        'Google has not verified this e-mail address',
      );
    return {
      sub: payload.sub,
      email: payload.email.toLowerCase(),
      name: typeof payload.name === 'string' ? payload.name.trim() : '',
    };
  }
}
