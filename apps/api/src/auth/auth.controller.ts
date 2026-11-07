import { randomUUID } from 'node:crypto';
import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  emailOnlySchema,
  loginSchema,
  mfaVerifySchema,
  registerSchema,
  resetPasswordSchema,
  tokenSchema,
} from '@barakah/contracts';
import { z } from 'zod';
import { Public } from '../common/public.decorator.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { type Env, ENV } from '../config/env.js';
import { AuthService, type RequestMeta } from './auth.service.js';
import {
  assertAllowedOrigin,
  clearRefreshCookie,
  readRefreshCookie,
  setRefreshCookie,
} from './cookies.js';

const meta = (req: Request): RequestMeta => ({ ip: req.ip, userAgent: req.header('user-agent') });
const IDEMPOTENCY = /^[0-9a-f-]{36}$/i;

@Public()
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @RateLimit({ name: 'register', limit: 20, windowSeconds: 3600, by: 'ip' })
  @Post('register')
  async register(
    @Body(new ZodValidationPipe(registerSchema)) body: z.infer<typeof registerSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = req.header('idempotency-key');
    const out = await this.auth.register(body, key && IDEMPOTENCY.test(key) ? key : randomUUID());
    res.status(out.replayed ? 200 : 201);
    return {
      userId: out.userId,
      tenantId: out.tenantId,
      message: 'Check your e-mail to confirm your address',
    };
  }

  @RateLimit({ name: 'verify', limit: 60, windowSeconds: 3600, by: 'ip' })
  @Post('verify-email')
  @HttpCode(204)
  async verifyEmail(@Body(new ZodValidationPipe(tokenSchema)) body: { token: string }) {
    await this.auth.verifyEmail(body.token);
  }

  @RateLimit(
    { name: 'resend', limit: 5, windowSeconds: 3600, by: 'email' },
    { name: 'resend', limit: 30, windowSeconds: 3600, by: 'ip' },
  )
  @Post('resend-verification')
  @HttpCode(202)
  async resend(@Body(new ZodValidationPipe(emailOnlySchema)) body: { email: string }) {
    await this.auth.resendVerification(body.email);
    return { message: 'If that account needs confirming, we sent a new link' };
  }

  @RateLimit(
    { name: 'login', limit: 10, windowSeconds: 60, by: 'email' },
    { name: 'login', limit: 30, windowSeconds: 60, by: 'ip' },
  )
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: z.infer<typeof loginSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.auth.login(body.email, body.password, meta(req));
    if (r.mfaRequired) return r;
    setRefreshCookie(res, r.refreshToken, this.env);
    const { refreshToken: _omit, ...rest } = r;
    return rest;
  }

  @RateLimit({ name: 'mfa', limit: 30, windowSeconds: 60, by: 'ip' })
  @Post('2fa/verify')
  @HttpCode(200)
  async mfa(
    @Body(new ZodValidationPipe(mfaVerifySchema)) body: z.infer<typeof mfaVerifySchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.auth.completeMfa(body.mfaToken, body, meta(req));
    setRefreshCookie(res, r.refreshToken, this.env);
    const { refreshToken: _omit, ...rest } = r;
    return rest;
  }

  @RateLimit({ name: 'refresh', limit: 60, windowSeconds: 60, by: 'ip' })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertAllowedOrigin(req, this.env);
    const token = readRefreshCookie(req);
    if (!token) {
      clearRefreshCookie(res);
      return this.auth.refresh('', meta(req)); // throws UNAUTHENTICATED with the standard message
    }
    try {
      const r = await this.auth.refresh(token, meta(req));
      setRefreshCookie(res, r.refreshToken, this.env);
      return { accessToken: r.accessToken, expiresIn: r.expiresIn };
    } catch (e) {
      if ((e as { code?: string }).code !== 'REFRESH_RACE') clearRefreshCookie(res);
      throw e;
    }
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertAllowedOrigin(req, this.env);
    await this.auth.logout(readRefreshCookie(req));
    clearRefreshCookie(res);
  }

  @RateLimit(
    { name: 'forgot', limit: 5, windowSeconds: 3600, by: 'email' },
    { name: 'forgot', limit: 30, windowSeconds: 3600, by: 'ip' },
  )
  @Post('forgot-password')
  @HttpCode(202)
  async forgot(@Body(new ZodValidationPipe(emailOnlySchema)) body: { email: string }) {
    await this.auth.forgotPassword(body.email);
    return {
      message:
        'If an account exists, we sent a reset link. It works once and expires in 30 minutes',
    };
  }

  @RateLimit({ name: 'reset', limit: 20, windowSeconds: 3600, by: 'ip' })
  @Post('reset-password')
  @HttpCode(204)
  async reset(
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: { token: string; password: string },
  ) {
    await this.auth.resetPassword(body.token, body.password);
  }
}
