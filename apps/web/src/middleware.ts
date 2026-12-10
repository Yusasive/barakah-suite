import { isLocale, LOCALE_COOKIE, LOCALE_PARAM, localeCookie } from '@barakah/contracts';
import { type NextRequest, NextResponse } from 'next/server';

/**
 * A language carried in from the marketing site (?lang=ha): save it the way the language switch does, then show the
 * same page without the parameter. An unknown value is dropped without changing anything.
 */
function arrivedWithLanguage(req: NextRequest): NextResponse | null {
  const lang = req.nextUrl.searchParams.get(LOCALE_PARAM);
  if (lang === null) return null;
  const params = new URLSearchParams(req.nextUrl.search);
  params.delete(LOCALE_PARAM);
  const query = params.toString();
  // back to the address the visitor used: behind a proxy (Render) the server's own idea of its host is an internal one
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
  const proto =
    req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    req.nextUrl.protocol.replace(':', '');
  const res = NextResponse.redirect(
    `${proto}://${host}${req.nextUrl.pathname}${query ? `?${query}` : ''}`,
    303,
  );
  if (isLocale(lang)) {
    const domain = process.env.NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN || undefined;
    // with a shared domain, clear a copy kept for this host alone so it cannot win over the shared one
    if (domain) res.headers.append('set-cookie', `${LOCALE_COOKIE}=; Path=/; Max-Age=0`);
    res.headers.append('set-cookie', localeCookie(lang, domain));
  }
  res.headers.set('cache-control', 'no-store');
  return res;
}

export function middleware(req: NextRequest) {
  const carried = arrivedWithLanguage(req);
  if (carried) return carried;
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
    req.nextUrl.pathname.startsWith('/invoice/') || req.nextUrl.pathname.startsWith('/waybill/')
      ? 'no-referrer'
      : 'strict-origin-when-cross-origin',
  );
  res.headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  return res;
}

export const config = { matcher: [{ source: '/((?!_next/static|_next/image|favicon.ico).*)' }] };
