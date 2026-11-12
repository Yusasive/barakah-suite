'use client';
import { Icon } from '@barakah/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { applyTheme, readTheme, type ThemeChoice } from '@/lib/theme';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

/** The account control in the top bar: looks like a button, opens a small panel with profile and log out. */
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
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const path = usePathname();
  const [theme, setTheme] = useState<ThemeChoice>('system');
  useEffect(() => setTheme(readTheme()), []);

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
        <span className="visually-hidden">Account menu: </span>
        <span className="avatar" aria-hidden="true">
          {initials(name)}
        </span>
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
          <div className="theme-pick" role="group" aria-label="Appearance">
            <span className="muted small">Appearance</span>
            <div className="segmented">
              {(
                [
                  ['light', 'Light'],
                  ['dark', 'Dark'],
                  ['system', 'Device'],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={theme === v}
                  onClick={() => {
                    applyTheme(v);
                    setTheme(v);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <Link className="user-item" href="/profile">
            <Icon name="circle-user-round" />
            Profile and security
          </Link>
          <button type="button" className="user-item" onClick={onLogout}>
            <Icon name="log-out" />
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
