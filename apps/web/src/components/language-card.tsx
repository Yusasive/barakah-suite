'use client';
import { Card } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import { LANGUAGE_OPTIONS, useChangeLocale } from '@/i18n/use-change-locale';

/** the profile's language choice: saved to the account, so every device signed in to it follows */
export function LanguageCard() {
  const t = useTranslations('language');
  const { current, change, pending } = useChangeLocale();
  return (
    <Card title={t('profileTitle')} aria-busy={pending || undefined}>
      <p className="muted small">{t('profileHint')}</p>
      <div className="segmented" role="group" aria-label={t('label')}>
        {LANGUAGE_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            lang={o.value}
            aria-pressed={current === o.value}
            disabled={pending}
            onClick={() => change(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </Card>
  );
}
