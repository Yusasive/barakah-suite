'use client';
import { Icon, LanguagePicker, ThemePicker } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import { LANGUAGE_OPTIONS, useChangeLocale } from '@/i18n/use-change-locale';
import { MyAvatar } from './avatar';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

export function UserMenu({
  name,
  email,
  role,
  onLogout,
}: {
  name: string;
  email?: string | null;
  role?: string;
  onLogout: () => void;
}) {
  const t = useTranslations('userMenu');
  const tl = useTranslations('language');
  const language = useChangeLocale();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      root.current?.querySelector('button')?.focus();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className="user-menu" ref={root}>
      <button
        type="button"
        className="user-trigger"
        aria-expanded={open}
        aria-controls="user-panel"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="visually-hidden">{t('accountMenu')} </span>
        <MyAvatar />
        <span className="who-name">
          {name}
          {role && <small>{role}</small>}
        </span>
        <Icon name="chevron-down" />
      </button>
      {open && (
        <div className="user-panel" id="user-panel">
          <div className="user-panel-head">
            <strong>{name}</strong>
            {email && <span className="muted small">{email}</span>}
          </div>
          <ThemePicker />
          <LanguagePicker
            label={tl('label')}
            value={language.current}
            options={LANGUAGE_OPTIONS}
            onChange={language.change}
            disabled={language.pending}
          />
          <Link className="user-item" href="/profile">
            <Icon name="circle-user-round" />
            {t('profile')}
          </Link>
          <button type="button" className="user-item" onClick={onLogout}>
            <Icon name="log-out" />
            {t('logOut')}
          </button>
        </div>
      )}
    </div>
  );
}
