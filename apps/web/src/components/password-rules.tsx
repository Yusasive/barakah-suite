'use client';
import { Icon } from '@barakah/ui';
import { useTranslations } from 'next-intl';

const RULES = [
  ['length', (v: string) => v.length >= 10],
  ['letter', (v: string) => /[A-Za-z]/.test(v)],
  ['number', (v: string) => /\d/.test(v)],
] as const;

export function PasswordRules({ value }: { value: string }) {
  const t = useTranslations('auth.rules');
  return (
    <ul className="pw-rules" aria-label={t('label')}>
      {RULES.map(([key, ok]) => {
        const met = ok(value);
        return (
          <li key={key} className={met ? 'met' : undefined}>
            <span aria-hidden="true">
              <Icon name={met ? 'check' : 'circle'} size="sm" />
            </span>
            {t(key)}
            <span className="visually-hidden">{met ? t('done') : t('notYet')}</span>
          </li>
        );
      })}
    </ul>
  );
}
