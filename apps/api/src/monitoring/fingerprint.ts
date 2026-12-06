import { createHash } from 'node:crypto';

/** Removes what must never be stored with an error: e-mail addresses, bearer tokens, keys and long secrets. */
export function scrub(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [secret]')
    .replace(/\b(bk|whsec|sk|pk)_[A-Za-z0-9._-]{8,}/g, '[secret]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[token]')
    .replace(/\b\d{10,11}\b/g, '[number]') // phone numbers, BVN, NIN, account numbers
    .replace(/(password|secret|token|authorization)(["'\s:=]+)[^\s"',}]+/gi, '$1$2[secret]');
}

/** The same error with different ids, amounts or dates still groups together. */
export function normalise(text: string): string {
  return text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/\b\d+(\.\d+)?\b/g, '<n>')
    .replace(/"[^"]{20,}"/g, '"<text>"')
    .slice(0, 300);
}

/** The first frame of our own code: where the error happened, without line numbers that change with each build. */
export function topFrame(stack: string | undefined): string | null {
  if (!stack) return null;
  for (const line of stack.split('\n').slice(1)) {
    const l = line.trim();
    if (!l.startsWith('at ') && !l.includes('@')) continue;
    if (/node_modules|node:internal|<anonymous>|chrome-extension:|moz-extension:/.test(l)) continue;
    return l
      .replace(/^at\s+/, '')
      .replace(/:\d+:\d+\)?$/, '')
      .replace(/\?[^)\s]*/, '')
      .replace(/https?:\/\/[^/]+/, '')
      .replace(/\.[0-9a-f]{8,}\./g, '.')
      .slice(0, 200);
  }
  return null;
}

export function fingerprint(parts: {
  source: string;
  name: string;
  message: string;
  location: string | null;
}): string {
  return createHash('sha256')
    .update([parts.source, parts.name, normalise(parts.message), parts.location ?? ''].join('|'))
    .digest('hex');
}

/** A route with its ids taken out, so /invoices/1 and /invoices/2 are the same place. */
export const routeOf = (path: string | undefined) =>
  path
    ? path
        .split('?')[0]!
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
        .replace(/\/\d+(?=\/|$)/g, '/:n')
        .slice(0, 200)
    : undefined;
