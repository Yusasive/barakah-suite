'use client';
import { type Locale, readLocaleCookie, withLocaleParam } from '@barakah/contracts';
import { useLocale } from 'next-intl';
import { type AnchorHTMLAttributes, useEffect, useState } from 'react';
import { APP_URL } from '@/lib/config';

/**
 * A link into the app (sign up, log in) that carries the language the visitor chose here, so the app opens in it even
 * where the two share no cookie (two *.onrender.com addresses). Only a choice made with the language switch is carried:
 * a language guessed from the browser is left for the app to guess the same way. The address gains ?lang= after the
 * page has loaded, so the server and browser render the same link first.
 */
export function AppLink({
  path,
  ...rest
}: { path: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const shown = useLocale(); // changes when the visitor switches language, so the link follows
  const [chosen, setChosen] = useState<Locale | null>(null);
  useEffect(() => setChosen(readLocaleCookie(document.cookie)), [shown]);
  const href = `${APP_URL}${path}`;
  return <a {...rest} href={chosen ? withLocaleParam(href, chosen) : href} />;
}
