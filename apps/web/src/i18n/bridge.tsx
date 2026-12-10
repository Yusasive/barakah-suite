'use client';
import type { Locale } from '@barakah/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { api } from '@/lib/api';
import { setDisplayLocale } from '@/lib/display-locale';
import { type ErrorsT, setErrorTranslator } from '@/lib/messages';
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
  const path = usePathname();
  const ready = state.status === 'ready' && !state.me.support;
  const saved = state.status === 'ready' ? state.me.locale : undefined;

  // Signing in can bring a saved language. The page change that follows sign-in cancels the re-render in it, so it is
  // tried again as the page settles, a few times at most (a browser that refuses the cookie must not keep refreshing).
  // Only that arrival sets a target: a switch the person makes here is theirs, and is never undone.
  const target = useRef<Locale | null>(null);
  const tries = useRef(0);
  const sent = useRef(false);

  useEffect(() => {
    if (!ready || !saved) return;
    target.current = saved === current ? null : saved;
    tries.current = 0;
    // only when the account's language arrives or changes, not when the page's language does
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, saved]);

  useEffect(() => {
    if (!ready) return;
    const want = target.current;
    if (want) {
      if (want === current) target.current = null;
      else if (tries.current < 3) {
        tries.current += 1;
        apply(want);
      }
      return;
    }
    // no language on the account yet: a choice made on this device before signing in is saved to it, once
    const chosen = chosenLocale();
    if (!saved && chosen && !sent.current) {
      sent.current = true;
      void api('/me', { method: 'PATCH', body: { locale: chosen } }).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, saved, current, path]);

  return null;
}
