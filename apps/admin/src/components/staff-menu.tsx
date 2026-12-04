'use client';
import { Badge, Icon, ThemePicker } from '@barakah/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Staff } from '@/lib/api';

const ROLE: Record<string, string> = {
  super_admin: 'Super admin',
  support: 'Support',
  kyc_reviewer: 'KYC reviewer',
  finance: 'Finance',
};
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

/** Who is signed in. A button that opens a small panel with their details, the session rule, and the way out. */
export function StaffMenu({ staff, onSignOut }: { staff: Staff; onSignOut: () => void }) {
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
        aria-controls="staff-panel"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="visually-hidden">Account menu: </span>
        <span className="avatar" aria-hidden="true">
          {initials(staff.name)}
        </span>
        <span className="who-name">
          {staff.name}
          <small>{ROLE[staff.role] ?? staff.role}</small>
        </span>
        <Icon name="chevron-down" />
      </button>
      {open && (
        <div className="user-panel" id="staff-panel">
          <div className="user-panel-head">
            <strong>{staff.name}</strong>
            <span className="muted small">{staff.email}</span>
            <span style={{ marginBlockStart: 6 }}>
              <Badge tone="info">{ROLE[staff.role] ?? staff.role}</Badge>
            </span>
          </div>
          <p className="staff-note">
            <Icon name="clock" size="sm" /> Your session ends after 15 minutes without activity.
          </p>
          <ThemePicker />
          <Link href="/profile" className="user-item" onClick={() => setOpen(false)}>
            <Icon name="user" />
            Profile &amp; password
          </Link>
          <button type="button" className="user-item" onClick={onSignOut}>
            <Icon name="log-out" />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
