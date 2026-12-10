import { INTL_LOCALE, LOCALE_COOKIE, pickLocale, withFallback } from '@barakah/contracts';
import { getRequestConfig } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import en from './messages/en.json';

// No language in the address: the language comes from the barakah_locale cookie (shared with the marketing site),
// then the browser's Accept-Language, then English. Hausa text not yet written falls back to English.
export default getRequestConfig(async () => {
  const lang = pickLocale(
    (await cookies()).get(LOCALE_COOKIE)?.value,
    (await headers()).get('accept-language'),
  );
  const messages =
    lang === 'en' ? en : withFallback(en, (await import(`./messages/${lang}.json`)).default);
  return { locale: INTL_LOCALE[lang], messages, timeZone: 'Africa/Lagos' };
});
