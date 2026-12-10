// The languages Barakah Suite speaks. English is the source language: any text not yet translated shows in English.
// To add a language: add its code here, give it a name and an Intl tag below, and add messages/<code>.json to each app.
export const LOCALES = ['en', 'ha'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** the cookie that carries the chosen language; the marketing site and the app share it */
export const LOCALE_COOKIE = 'barakah_locale';

/** each language named in itself, as the language picker shows it */
export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', ha: 'Hausa' };

/** the tag dates, numbers and the html lang attribute use: Nigerian conventions in both languages */
export const INTL_LOCALE: Record<Locale, string> = { en: 'en-NG', ha: 'ha-NG' };

export const isLocale = (v: unknown): v is Locale =>
  typeof v === 'string' && (LOCALES as readonly string[]).includes(v);

/**
 * The language for a request: the saved choice first, then the browser's preferred languages, then English.
 * acceptLanguage is the raw Accept-Language header, e.g. "ha-NG,ha;q=0.9,en;q=0.8".
 */
export function pickLocale(saved?: string | null, acceptLanguage?: string | null): Locale {
  if (isLocale(saved)) return saved;
  const wanted = (acceptLanguage ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.find((p) => p.trim().startsWith('q='));
      return {
        base: tag.trim().toLowerCase().split('-')[0] ?? '',
        q: q ? Number(q.split('=')[1]) : 1,
      };
    })
    .filter((w) => w.base && Number.isFinite(w.q) && w.q > 0)
    .sort((a, b) => b.q - a.q);
  return wanted.map((w) => w.base).find(isLocale) ?? DEFAULT_LOCALE;
}

/** the Set-Cookie / document.cookie value that remembers a language for a year */
export function localeCookie(locale: Locale, domain?: string): string {
  return [
    `${LOCALE_COOKIE}=${locale}`,
    'Path=/',
    `Max-Age=${60 * 60 * 24 * 365}`,
    'SameSite=Lax',
    domain ? `Domain=${domain}` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

/** the language a Cookie header or document.cookie carries, if it carries one */
export function readLocaleCookie(cookies: string | null | undefined): Locale | null {
  const v = (cookies ?? '')
    .split(/;\s*/)
    .find((c) => c.startsWith(`${LOCALE_COOKIE}=`))
    ?.slice(LOCALE_COOKIE.length + 1);
  return isLocale(v) ? v : null;
}

/** where a language is written: document.cookie in a browser, a stand-in in tests */
export interface CookieJar {
  read(): string;
  write(cookie: string): void;
}

/**
 * Remember a language. With a domain (NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN) the cookie is shared by the marketing site and
 * the app. Two things could defeat that, and both are handled:
 * - a copy kept for this host alone (written before the domain was set) would be sent first and win, so it is cleared;
 * - a browser silently drops a cookie whose domain does not match the page (a mistyped setting), so if the shared
 *   cookie did not stick, the language is kept for this host alone: switching still works, only the sharing is lost.
 */
export function rememberLocale(jar: CookieJar, locale: Locale, domain?: string) {
  if (domain) {
    jar.write(`${LOCALE_COOKIE}=; Path=/; Max-Age=0`);
    jar.write(localeCookie(locale, domain));
    if (readLocaleCookie(jar.read()) === locale) return;
  }
  jar.write(localeCookie(locale));
}

/**
 * The address parameter that carries a language from the marketing site into the app (?lang=ha). It works where the
 * two share no domain for a cookie, such as two *.onrender.com addresses; the app saves it and drops it from the address.
 */
export const LOCALE_PARAM = 'lang';

/** an address with the language added, keeping its own parameters and #fragment */
export function withLocaleParam(href: string, locale: Locale): string {
  const hash = href.indexOf('#');
  const [path, fragment] = hash < 0 ? [href, ''] : [href.slice(0, hash), href.slice(hash)];
  const kept = path.replace(new RegExp(`([?&])${LOCALE_PARAM}=[^&]*&?`), '$1').replace(/[?&]$/, '');
  return `${kept}${kept.includes('?') ? '&' : '?'}${LOCALE_PARAM}=${locale}${fragment}`;
}

type Messages = { [key: string]: string | Messages };

/**
 * A translation laid over the English messages, so a key not yet translated shows in English
 * rather than as a bare key.
 */
export function withFallback<T extends Messages>(base: T, over: Messages | undefined): T {
  if (!over) return base;
  const out: Messages = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const b = base[k];
    if (typeof v === 'string') {
      if (typeof b === 'string' || b === undefined) out[k] = v;
    } else if (b && typeof b === 'object') out[k] = withFallback(b, v);
  }
  return out as T;
}

/** the arguments ({name}) and tags (<b>) a message uses, outside quoted ICU text */
function messageParts(msg: string): string[] {
  const bare = msg.replace(/'[{}<][^']*'/g, '');
  const args = [...bare.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((m) => `{${m[1]}}`);
  const tags = [...bare.matchAll(/<(\w+)>/g)].map((m) => `<${m[1]}>`);
  return [...new Set([...args, ...tags])].sort();
}

/**
 * What is wrong with a translation measured against the English messages: keys English does not have,
 * a text where English has a group (or the reverse), and a message whose {arguments} or <tags> differ.
 * Keys still missing from the translation are not problems: they show in English (see withFallback).
 */
export function translationProblems(base: Messages, over: Messages, at = ''): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(over)) {
    const key = at ? `${at}.${k}` : k;
    const b = base[k];
    if (b === undefined) out.push(`${key}: not in the English messages`);
    else if (typeof b !== typeof v) out.push(`${key}: shaped differently from English`);
    else if (typeof v === 'string') {
      const want = messageParts(b as string).join(' ');
      const got = messageParts(v).join(' ');
      if (want !== got)
        out.push(`${key}: uses ${got || 'nothing'} where English uses ${want || 'nothing'}`);
    } else out.push(...translationProblems(b as Messages, v, key));
  }
  return out;
}

/** the keys English has that a translation does not, so they still show in English */
export function untranslatedKeys(base: Messages, over: Messages | undefined, at = ''): string[] {
  return Object.entries(base).flatMap(([k, b]) => {
    const key = at ? `${at}.${k}` : k;
    const v = over?.[k];
    if (typeof b === 'string') return typeof v === 'string' ? [] : [key];
    return untranslatedKeys(b, typeof v === 'object' ? v : undefined, key);
  });
}
