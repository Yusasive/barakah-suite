'use client';
import { Badge, Icon, ThemePicker } from '@barakah/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { roleLabel, StaffAvatar } from '@/components/console';
import type { Staff } from '@/lib/api';
import { idleWords, useSession } from '@/lib/session';

export function StaffMenu({ staff, onSignOut }: { staff: Staff; onSignOut: () => void }) {
  const { idleSeconds } = useSession();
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
        <StaffAvatar staff={staff} size={36} />
        <span className="who-name">
          {staff.name}
          <small>{roleLabel(staff.role)}</small>
        </span>
        <Icon name="chevron-down" />
      </button>
      {open && (
        <div className="user-panel" id="staff-panel">
          <div className="user-panel-head staff-panel-head">
            <StaffAvatar staff={staff} size={44} />
            <span className="staff-panel-who">
              <strong>{staff.name}</strong>
              <span className="muted small">{staff.email}</span>
              <span style={{ marginBlockStart: 6 }}>
                <Badge tone="info">{roleLabel(staff.role)}</Badge>
              </span>
            </span>
          </div>
          <p className="staff-note">
            <Icon name="clock" size="sm" /> Your session ends after {idleWords(idleSeconds)} without
            activity.
          </p>
          <ThemePicker />
          <Link href="/profile" className="user-item" onClick={() => setOpen(false)}>
            <Icon name="user" />
            My profile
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
