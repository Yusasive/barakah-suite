import { type NextRequest, NextResponse } from 'next/server';

/**
 * Every page gets a fresh content-security-policy nonce: only our own scripts, with that nonce, may run (TRD 11: no inline
 * scripts). The browser may talk only to this site and the API. Invoice links carry a secret in the address, so those pages
 * also refuse to leak it through the Referer header.
 */
export function middleware(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const api = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';
  const dev = process.env.NODE_ENV !== 'production';
  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self'`,
    `worker-src 'self'`,
    `manifest-src 'self'`,
    `connect-src 'self' ${api}${dev ? ' ws:' : ''}`,
    `frame-src 'none'`,
    `frame-ancestors 'none'`,
    `object-src 'none'`,
    `base-uri 'none'`,
    `form-action 'self'`,
  ].join('; ');

  const headers = new Headers(req.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('content-security-policy', csp);
  res.headers.set('x-content-type-options', 'nosniff');
  res.headers.set('x-frame-options', 'DENY');
  res.headers.set(
    'referrer-policy',
    req.nextUrl.pathname.startsWith('/invoice/')
      ? 'no-referrer'
      : 'strict-origin-when-cross-origin',
  );
  res.headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  return res;
}

export const config = { matcher: [{ source: '/((?!_next/static|_next/image|favicon.ico).*)' }] };
