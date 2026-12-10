'use client';
import { Icon, LanguageToggle, ThemeToggle } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { LANGUAGE_OPTIONS, useChangeLocale } from '@/i18n/use-change-locale';

const POINTS = [
  ['books', 'receipt'],
  ['zakah', 'moon'],
  ['isolation', 'shield-check'],
] as const;
const PILLARS = ['trustworthy', 'empowering', 'intelligent', 'progressive'] as const;

export function AuthLayout({
  title,
  sub,
  children,
  foot,
  icon,
}: {
  title: string;
  sub?: string;
  children: ReactNode;
  foot?: ReactNode;
  icon?: string;
}) {
  const t = useTranslations('auth');
  const tl = useTranslations('language');
  const language = useChangeLocale();
  return (
    <div className="auth">
      <aside className="auth-side">
        <div className="logo">
          {}
          <img
            className="brand-logo"
            src="/brand/logo-white.png"
            alt="Barakah Suite"
            width={146}
            height={36}
          />
        </div>
        <div className="auth-theme auth-toggles">
          <LanguageToggle
            value={language.current}
            options={LANGUAGE_OPTIONS}
            onChange={language.change}
            label={tl('label')}
            disabled={language.pending}
          />
          <ThemeToggle />
        </div>
        <div>
          <span className="auth-eyebrow">{t('eyebrow')}</span>
          <blockquote>{t.rich('quote', { b: (c) => <b>{c}</b> })}</blockquote>
          <p className="auth-subcopy">{t('subcopy')}</p>
          <ul className="auth-points">
            {POINTS.map(([key, icon]) => (
              <li key={key}>
                <Icon name={icon} />
                {t(`points.${key}`)}
              </li>
            ))}
          </ul>
          <div className="auth-pillars" aria-hidden="true">
            {PILLARS.map((p) => (
              <span key={p}>{t(`pillars.${p}`)}</span>
            ))}
          </div>
        </div>
        <small>{t('identity')}</small>
      </aside>
      <main className="auth-main" id="main">
        <div className="auth-card">
          <div>
            {icon && (
              <span className="auth-icon" aria-hidden="true">
                <Icon name={icon} />
              </span>
            )}
            <h1>{title}</h1>
            {sub && <p className="sub">{sub}</p>}
          </div>
          {children}
          {foot && <p className="auth-foot">{foot}</p>}
          <small className="auth-legal">{t('legal')}</small>
        </div>
      </main>
    </div>
  );
}
