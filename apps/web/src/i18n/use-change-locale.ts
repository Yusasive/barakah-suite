'use client';
import {
  INTL_LOCALE,
  isLocale,
  LOCALE_NAMES,
  LOCALES,
  readLocaleCookie,
  rememberLocale,
  type Locale,
} from '@barakah/contracts';
import { useToast } from '@barakah/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useTransition } from 'react';
import { api } from '@/lib/api';
import { setDisplayLocale } from '@/lib/display-locale';
import { useSession } from '@/lib/session';

export const LANGUAGE_OPTIONS = LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }));

const documentCookies = {
  read: () => document.cookie,
  write: (c: string) => {
    document.cookie = c;
  },
};

/** the language this browser chose before, if it chose one (not the one guessed from the browser's settings) */
export function chosenLocale(): Locale | null {
  return typeof document === 'undefined' ? null : readLocaleCookie(document.cookie);
}

/**
 * The current language and a way to change it: remember it in the cookie the marketing site shares, re-render the
 * page in it, and, for someone signed in, save it to their account so every device they use follows.
 */
export function useChangeLocale() {
  const router = useRouter();
  const toast = useToast();
  const t = useTranslations('language');
  const { state, reload } = useSession();
  const [pending, startTransition] = useTransition();
  const intl = useLocale();
  const current = LOCALES.find((l) => INTL_LOCALE[l] === intl) ?? 'en';
  // a support session looks at someone else's account: the language changes on this screen only
  const signedIn = state.status === 'ready' && !state.me.support;

  const apply = useCallback(
    (next: Locale) => {
      // the plain helpers (showDate) switch now, so the re-render that follows is in the new language throughout
      setDisplayLocale(INTL_LOCALE[next]);
      rememberLocale(
        documentCookies,
        next,
        process.env.NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN || undefined,
      );
      startTransition(() => router.refresh());
    },
    [router],
  );

  const change = (next: string) => {
    if (!isLocale(next) || next === current) return;
    apply(next);
    if (signedIn)
      void api('/me', { method: 'PATCH', body: { locale: next } })
        .then(() => reload())
        .catch(() => toast(t('saveFailed'), 'info'));
  };
  return { current, change, apply, pending };
}
