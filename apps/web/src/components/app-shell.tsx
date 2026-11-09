'use client';
import { Alert, Icon, LogoMark } from '@barakah/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { isCurrent, type NavItem, visibleNav } from '@/lib/nav';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

/** The signed-in frame: sidebar built from the person's access, top bar, trial and lapse notices. */
export function AppShell({ children }: { children: ReactNode }) {
  const { state, can, hasModule, logout } = useSession();
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const unread = useApi<{ unreadCount: number }>('/notifications/unread-count', undefined, {
    refetchMs: 60_000,
  });

  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (state.status === 'anonymous') router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [state.status, path, router]);

  if (state.status !== 'ready')
    return (
      <div className="main" aria-busy="true">
        <span className="visually-hidden">Loading</span>
      </div>
    );
  const { me, access } = state;
  const items = visibleNav(can, hasModule);
  const sub = access?.subscription;

  return (
    <div className={`shell${open ? ' open' : ''}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <LogoMark id="side" />
          <span>
            Barakah <span style={{ fontWeight: 400, opacity: 0.7 }}>Suite</span>
          </span>
        </div>
        {items.map((e) =>
          'group' in e ? (
            <div key={e.label} className="nav-label">
              {e.label}
            </div>
          ) : (
            <Link
              key={e.href}
              className="nav-item"
              href={e.href}
              aria-current={isCurrent(e as NavItem, path) ? 'page' : undefined}
            >
              <Icon name={e.icon} />
              <span>{e.label}</span>
            </Link>
          ),
        )}
        {sub?.status === 'trialing' && (
          <div className="side-card">
            <b>Free trial</b>
            <span>
              {sub.daysLeft} day{sub.daysLeft === 1 ? '' : 's'} left
            </span>
            <div className="bar">
              <i
                style={{
                  inlineSize: `${Math.max(4, Math.min(100, ((sub.daysLeft ?? 0) / 14) * 100))}%`,
                }}
              />
            </div>
          </div>
        )}
      </aside>
      <div style={{ minInlineSize: 0 }}>
        <header className="topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minInlineSize: 0 }}>
            <button
              className="btn btn-ghost btn-sm menu-btn"
              aria-label="Open menu"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
            >
              <Icon name="menu" />
            </button>
            <strong className="co-name">
              {access?.company.name ?? me.tenant?.name ?? 'Barakah Suite'}
            </strong>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Link
              className="icon-btn"
              href="/notifications"
              aria-label={`Notifications${unread.data?.unreadCount ? `, ${unread.data.unreadCount} unread` : ''}`}
            >
              <Icon name="bell" />
              {Boolean(unread.data?.unreadCount) && <span className="dot" />}
            </Link>
            <Link className="who" href="/profile" title="Profile and security">
              <span className="who-name">
                {me.name}
                <small>{access?.role?.name ?? me.tenant?.role ?? ''}</small>
              </span>
              <span className="avatar" aria-hidden="true">
                {initials(me.name)}
              </span>
            </Link>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => void logout().then(() => router.replace('/login'))}
            >
              Log out
            </button>
          </div>
        </header>
        <div className="main" id="main">
          {sub?.readOnly && (
            <Alert tone="warning">
              Your{' '}
              {sub.status === 'expired'
                ? 'trial or subscription has ended'
                : 'subscription payment is overdue'}
              , so Barakah Suite is view-only for now. You can still look at and export everything.{' '}
              {can('billing:subscription:create') && (
                <Link className="link" href="/billing">
                  Choose a plan
                </Link>
              )}
            </Alert>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
