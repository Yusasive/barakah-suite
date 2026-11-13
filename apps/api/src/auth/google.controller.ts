import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { googleCompleteSchema } from '@barakah/contracts';
import { z } from 'zod';
import { DomainError } from '../common/domain-error.js';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { type Env, ENV } from '../config/env.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { AuthService, type GoogleOutcome, type RequestMeta } from './auth.service.js';
import { assertAllowedOrigin, readCookie, setRefreshCookie } from './cookies.js';
import { GoogleService } from './google.service.js';
import { TokenService } from './token.service.js';

const STATE_COOKIE = 'google_oauth';
const meta = (req: Request): RequestMeta => ({ ip: req.ip, userAgent: req.header('user-agent') });

/** Only a path on our own site: never an address someone else chose, which would turn sign-in into an open redirect. */
export function safeNext(raw: unknown): string {
  return typeof raw === 'string' && /^\/(?![/\\])[\w\-./?=&%]{0,200}$/.test(raw)
    ? raw
    : '/dashboard';
}

/** The error codes the web app knows how to explain. Anything else is shown as a general failure. */
const SHOWN = new Set([
  'GOOGLE_CANCELLED',
  'GOOGLE_EMAIL_UNVERIFIED',
  'GOOGLE_MISMATCH',
  'GOOGLE_IN_USE',
  'ACCOUNT_DISABLED',
]);

@Public()
@Controller('auth')
export class GoogleController {
  constructor(
    @Inject(GoogleService) private readonly google: GoogleService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private requireEnabled() {
    if (!this.google.enabled) throw new DomainError('NOT_FOUND', 404, 'Not found');
  }
  private web(path: string, hash = '') {
    return `${this.env.APP_BASE_URL.replace(/\/$/, '')}${path}${hash ? `#${hash}` : ''}`;
  }
  private clearState(res: Response) {
    res.clearCookie(STATE_COOKIE, { path: '/auth/google' });
  }

  /** Tells the web app whether to show the Google buttons. */
  @Get('providers')
  providers() {
    return { google: this.google.enabled };
  }

  /** Sends the browser to Google. The state, nonce and PKCE verifier wait in a short-lived cookie for the way back. */
  @RateLimit({ name: 'google-start', limit: 30, windowSeconds: 60, by: 'ip' })
  @Get('google/start')
  async start(@Query('next') next: string | undefined, @Res() res: Response) {
    this.requireEnabled();
    const b = this.google.begin();
    const value = await this.tokens.signOauthState(
      { nonce: b.nonce, verifier: b.verifier, next: safeNext(next) },
      b.state,
    );
    res.cookie(STATE_COOKIE, value, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'lax', // Google sends the person back by a normal link, which a strict cookie would not travel with
      path: '/auth/google',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(302, b.url);
  }

  /** Where Google sends people back. Every outcome is a redirect to the web app, which shows the next step or the error. */
  @RateLimit({ name: 'google-callback', limit: 30, windowSeconds: 60, by: 'ip' })
  @Get('google/callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    this.requireEnabled();
    const raw = readCookie(req, STATE_COOKIE);
    this.clearState(res);
    const fail = (c: string) => res.redirect(302, this.web('/login', `google_error=${c}`));
    if (error) return fail('GOOGLE_CANCELLED');
    if (!raw || !code || !state) return fail('GOOGLE_FAILED');
    try {
      const saved = await this.tokens.verifyOauthState(raw);
      if (saved.state !== state) return fail('GOOGLE_FAILED');
      const profile = await this.google.profileFromCode(code, saved.verifier, saved.nonce);
      const out = await this.auth.googleSignIn(profile, meta(req));
      const next = encodeURIComponent(saved.next);
      if (out.kind === 'session') {
        setRefreshCookie(res, out.session.refreshToken, this.env);
        return res.redirect(302, this.web(`/login?google=ok&next=${next}`));
      }
      // The secrets travel in the fragment, which browsers never send to any server or put in a Referer header.
      if (out.kind === 'mfa')
        return res.redirect(302, this.web(`/login?next=${next}`, `google_mfa=${out.mfaToken}`));
      const q = new URLSearchParams({
        ticket: out.ticket,
        name: profile.name,
        email: profile.email,
      });
      return res.redirect(302, this.web(`/signup/google?next=${next}`, q.toString()));
    } catch (e) {
      const c = (e as { code?: string }).code ?? '';
      return fail(SHOWN.has(c) ? c : 'GOOGLE_FAILED');
    }
  }

  /** Finishes a first-time Google sign-up once the business is named. */
  @RateLimit({ name: 'google-complete', limit: 20, windowSeconds: 3600, by: 'ip' })
  @Post('google/complete')
  @HttpCode(200)
  async complete(
    @Body(new ZodValidationPipe(googleCompleteSchema)) body: z.infer<typeof googleCompleteSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.requireEnabled();
    assertAllowedOrigin(req, this.env);
    const out: GoogleOutcome = await this.auth.completeGoogleSignup(body, meta(req));
    if (out.kind === 'mfa') return { mfaRequired: true, mfaToken: out.mfaToken };
    if (out.kind !== 'session') throw new DomainError('GOOGLE_FAILED', 400, 'Please start again');
    setRefreshCookie(res, out.session.refreshToken, this.env);
    const { refreshToken: _omit, ...rest } = out.session;
    return rest;
  }
}
