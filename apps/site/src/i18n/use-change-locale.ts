'use client';
import {
  INTL_LOCALE,
  LOCALES,
  LOCALE_NAMES,
  rememberLocale,
  type Locale,
} from '@barakah/contracts';
import { useLocale } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

const documentCookies = {
  read: () => document.cookie,
  write: (c: string) => {
    document.cookie = c;
  },
};

export const LANGUAGE_OPTIONS = LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }));

/** the current language and a way to change it: remember it in the shared cookie, then re-render in it */
export function useChangeLocale() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const intl = useLocale();
  const current = LOCALES.find((l) => INTL_LOCALE[l] === intl) ?? 'en';
  const change = (next: string) => {
    if (!(LOCALES as readonly string[]).includes(next) || next === current) return;
    rememberLocale(
      documentCookies,
      next as Locale,
      process.env.NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN || undefined,
    );
    startTransition(() => router.refresh());
  };
  return { current, change, pending };
}
