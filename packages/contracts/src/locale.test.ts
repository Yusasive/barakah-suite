import { describe, expect, it } from 'vitest';
import {
  LOCALE_COOKIE,
  withLocaleParam,
  localeCookie,
  pickLocale,
  readLocaleCookie,
  rememberLocale,
  translationProblems,
  untranslatedKeys,
  withFallback,
} from './locale.js';

describe('pickLocale', () => {
  it('prefers a saved choice', () => {
    expect(pickLocale('ha', 'en-GB,en;q=0.9')).toBe('ha');
    expect(pickLocale('en', 'ha-NG')).toBe('en');
  });
  it('ignores a saved value that is not a supported language', () => {
    expect(pickLocale('fr', 'ha-NG,ha;q=0.9')).toBe('ha');
  });
  it('follows the browser, best match by weight', () => {
    expect(pickLocale(undefined, 'fr-FR,ha;q=0.8,en;q=0.5')).toBe('ha');
    expect(pickLocale(undefined, 'en;q=0.4,ha;q=0.9')).toBe('ha');
    expect(pickLocale(undefined, 'ha;q=0,en')).toBe('en');
  });
  it('falls back to English', () => {
    expect(pickLocale(undefined, undefined)).toBe('en');
    expect(pickLocale(null, 'yo-NG,ig;q=0.8')).toBe('en');
    expect(pickLocale('', '*')).toBe('en');
  });
});

describe('localeCookie', () => {
  it('builds a year-long cookie, with a domain only when given', () => {
    expect(localeCookie('ha')).toBe('barakah_locale=ha; Path=/; Max-Age=31536000; SameSite=Lax');
    expect(localeCookie('en', '.barakahsuite.com')).toContain('Domain=.barakahsuite.com');
  });
});

describe('withFallback', () => {
  it('lays a translation over English, keeping English for untranslated keys', () => {
    const en = { a: 'Hello', b: { c: 'Save', d: 'Cancel' } };
    expect(withFallback(en, { b: { c: 'Ajiye' } })).toEqual({
      a: 'Hello',
      b: { c: 'Ajiye', d: 'Cancel' },
    });
  });
  it('ignores a translation whose shape does not match English', () => {
    const en = { a: 'Hello', b: { c: 'Save' } };
    expect(withFallback(en, { a: { x: 'y' }, b: 'flat' })).toEqual(en);
  });
});

describe('translationProblems', () => {
  const en = {
    a: 'Hello {name}',
    b: { c: 'Read <link>this</link>', d: '{n, plural, one {# day} other {# days}}' },
  };
  it('accepts a translation that keeps the same arguments and tags', () => {
    expect(
      translationProblems(en, {
        a: 'Sannu {name}',
        b: { c: '<link>Karanta</link>', d: '{n, plural, other {kwana #}}' },
      }),
    ).toEqual([]);
  });
  it('reports unknown keys, changed shapes and lost arguments or tags', () => {
    expect(translationProblems(en, { x: 'y', a: 'Sannu', b: { c: 'Karanta' } })).toEqual([
      'x: not in the English messages',
      'a: uses nothing where English uses {name}',
      'b.c: uses nothing where English uses <link>',
    ]);
    expect(translationProblems(en, { b: 'flat' })).toEqual(['b: shaped differently from English']);
  });
  it('ignores braces quoted as text', () => {
    expect(translationProblems({ a: "POST /x/'{id}'" }, { a: "POST /x/'{id}' yanzu" })).toEqual([]);
  });
});

describe('untranslatedKeys', () => {
  it('lists the English keys a translation does not cover', () => {
    expect(untranslatedKeys({ a: 'A', b: { c: 'C', d: 'D' } }, { b: { c: 'X' } })).toEqual([
      'a',
      'b.d',
    ]);
  });
});

/** a browser cookie store for one host: keeps host-only and domain cookies apart, and drops a foreign domain */
function browserJar(host: string) {
  const jar = new Map<string, string>(); // `${domain ?? ''}` -> value, host-only first as browsers send older first
  const writes: string[] = [];
  return {
    writes,
    read: () => [...jar.entries()].map(([, v]) => `${LOCALE_COOKIE}=${v}`).join('; '),
    write(cookie: string) {
      writes.push(cookie);
      const [pair = '', ...attrs] = cookie.split('; ');
      const value = pair.slice(pair.indexOf('=') + 1);
      const domain = attrs
        .find((a) => a.startsWith('Domain='))
        ?.slice(7)
        .replace(/^\./, '');
      if (domain && host !== domain && !host.endsWith(`.${domain}`)) return; // the browser refuses it
      const key = domain ?? '';
      if (attrs.includes('Max-Age=0')) jar.delete(key);
      else jar.set(key, value);
    },
  };
}

describe('readLocaleCookie', () => {
  it('finds the language among other cookies, and ignores anything else', () => {
    expect(readLocaleCookie('a=1; barakah_locale=ha; b=2')).toBe('ha');
    expect(readLocaleCookie('barakah_locale=fr')).toBeNull();
    expect(readLocaleCookie(undefined)).toBeNull();
  });
});

describe('rememberLocale', () => {
  it('writes one cookie for this host when no domain is set', () => {
    const jar = browserJar('app.barakahsuite.com');
    rememberLocale(jar, 'ha');
    expect(readLocaleCookie(jar.read())).toBe('ha');
    expect(jar.writes).toHaveLength(1);
  });
  it('shares the language on the domain, clearing an older copy kept for this host alone', () => {
    const jar = browserJar('app.barakahsuite.com');
    rememberLocale(jar, 'en'); // before the domain was configured
    rememberLocale(jar, 'ha', '.barakahsuite.com');
    expect(jar.read()).toBe('barakah_locale=ha');
  });
  it('still switches language when the domain is wrong for this host', () => {
    const jar = browserJar('app.barakahsuite.com');
    rememberLocale(jar, 'ha', '.example.com');
    expect(readLocaleCookie(jar.read())).toBe('ha');
  });
});

describe('withLocaleParam', () => {
  it("adds the language, keeping the address's own parameters and fragment", () => {
    expect(withLocaleParam('https://app.x/signup', 'ha')).toBe('https://app.x/signup?lang=ha');
    expect(withLocaleParam('https://app.x/signup?plan=growth', 'ha')).toBe(
      'https://app.x/signup?plan=growth&lang=ha',
    );
    expect(withLocaleParam('https://app.x/settings#keys', 'en')).toBe(
      'https://app.x/settings?lang=en#keys',
    );
  });
  it('replaces a language already there instead of adding a second', () => {
    expect(withLocaleParam('https://app.x/login?lang=en', 'ha')).toBe(
      'https://app.x/login?lang=ha',
    );
    expect(withLocaleParam('https://app.x/login?lang=en&next=%2Fx', 'ha')).toBe(
      'https://app.x/login?next=%2Fx&lang=ha',
    );
  });
});
