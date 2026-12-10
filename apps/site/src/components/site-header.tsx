'use client';
import { buttonClass, Icon, LanguageToggle, ThemeToggle } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { LANGUAGE_OPTIONS, useChangeLocale } from '@/i18n/use-change-locale';
import { AppLink } from '@/components/app-link';

const LINKS = [
  { href: '/features', key: 'features' },
  { href: '/pricing', key: 'pricing' },
  { href: '/contact', key: 'contact' },
] as const;

export function SiteHeader() {
  const t = useTranslations('header');
  const tc = useTranslations('common');
  const path = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const language = useChangeLocale();
  return (
    <header className="site-header">
      <div className="bar">
        <Link className="brand" href="/" aria-label={tc('homeLabel')}>
          {}
          <img
            className="brand-logo brand-logo-light"
            src="/brand/logo.png"
            alt=""
            width={146}
            height={36}
          />
          <img
            className="brand-logo brand-logo-dark"
            src="/brand/logo-white.png"
            alt=""
            width={146}
            height={36}
          />
        </Link>
        <div className="site-theme">
          <LanguageToggle
            value={language.current}
            options={LANGUAGE_OPTIONS}
            onChange={language.change}
            label={tc('language')}
            disabled={language.pending}
          />
          <ThemeToggle />
        </div>
        <button
          className="menu-toggle"
          type="button"
          aria-label={menuOpen ? t('closeMenu') : t('openMenu')}
          aria-expanded={menuOpen}
          aria-controls="site-navigation"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Icon name="menu" />
        </button>
        <nav id="site-navigation" aria-label={t('main')} data-open={menuOpen ? 'true' : 'false'}>
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={path === l.href ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}
            >
              {t(l.key)}
            </Link>
          ))}
          <AppLink path="/login" onClick={() => setMenuOpen(false)}>
            {tc('logIn')}
          </AppLink>
          <AppLink
            className={buttonClass('primary', true)}
            path="/signup"
            onClick={() => setMenuOpen(false)}
          >
            {tc('startTrial')}
          </AppLink>
        </nav>
      </div>
    </header>
  );
}
