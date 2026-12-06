import type { Request, Response } from 'express';
import { DomainError } from '../common/domain-error.js';
import type { Env } from '../config/env.js';

export const REFRESH_COOKIE = 'refresh_token';

export function readCookie(req: Request, name: string): string | undefined {
  const raw = req.header('cookie');
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

export const readRefreshCookie = (req: Request): string | undefined =>
  readCookie(req, REFRESH_COOKIE);

// The browser only replaces (or clears) a cookie sent with the same attributes it was set with, so both use these.
function refreshCookieOptions(env: Env) {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production' || env.COOKIE_SAMESITE === 'none',
    sameSite: env.COOKIE_SAMESITE, // 'none' only when the web app and API sit on different sites (e.g. both on .onrender.com)
    path: '/auth',
  } as const;
}

export function setRefreshCookie(res: Response, token: string, env: Env): void {
  res.cookie(REFRESH_COOKIE, token, {
    ...refreshCookieOptions(env),
    maxAge: 30 * 24 * 3600 * 1000,
  });
}
/** Signing out must clear the cookie with its own attributes, or a cross-site browser keeps it (SEC-11). */
export const clearRefreshCookie = (res: Response, env: Env): void =>
  void res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(env));

export function assertAllowedOrigin(req: Request, env: Env): void {
  const origin = req.header('origin');
  if (origin && origin !== new URL(env.APP_BASE_URL).origin)
    throw new DomainError('FORBIDDEN', 403, 'This request came from an origin that is not allowed');
}
