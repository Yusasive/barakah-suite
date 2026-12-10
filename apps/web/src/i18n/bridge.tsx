'use client';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { setDisplayLocale } from '@/lib/display-locale';
import { type ErrorsT, setErrorTranslator } from '@/lib/messages';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { chosenLocale, useChangeLocale } from './use-change-locale';

/**
 * Hands the page's language to the plain helpers that run outside React (messageFor, showDate). It renders before
 * the rest of the app, so they speak the page's language from the first render on.
 */
export function I18nBridge() {
  const t = useTranslations('errors');
  setErrorTranslator(t as unknown as ErrorsT);
  setDisplayLocale(useLocale());
  return null;
}

/**
 * Keeps the language in step with the account once someone is signed in: a language saved on the account wins (so a
 * new device follows), and a choice made on this device before the account had one is saved to it.
 */
export function LocaleSync() {
  const { state } = useSession();
  const { current, apply } = useChangeLocale();
  const ready = state.status === 'ready' && !state.me.support;
  const saved = state.status === 'ready' ? state.me.locale : undefined;
  useEffect(() => {
    if (!ready) return;
    if (saved) {
      if (saved !== current) apply(saved);
      return;
    }
    const chosen = chosenLocale();
    if (chosen)
      void api('/me', { method: 'PATCH', body: { locale: chosen } }).catch(() => undefined);
    // only when the account or its saved language changes, not on every render in a new language
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, saved]);
  return null;
}
