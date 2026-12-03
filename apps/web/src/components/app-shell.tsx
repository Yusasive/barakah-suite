'use client';
import { PrintBrand } from './print-brand';
import { Alert, Icon, ReadOnlyProvider, ThemeToggle } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { isCurrent, type NavItem, visibleNav } from '@/lib/nav';
import { apiFile, getActiveBranchId, setActiveBranchId } from '@/lib/api';
import { useApi } from '@/lib/queries';
import type { Branch } from '@/lib/types';
import { useBlobUrl } from '@/lib/use-blob-url';
import { OfflineBanner } from './offline-banner';
import { useSession } from '@/lib/session';
import { CommandPalette } from './command-palette';
import { NotificationBell } from './notification-bell';
import { UserMenu } from './user-menu';

/** The signed-in frame: sidebar built from the person's access, top bar, trial and lapse notices. */
/** Screens that work while the company is view-only: billing (to pay), the person's own profile, their notifications. */
const VIEW_ONLY_EXEMPT = ['/billing', '/profile', '/notifications'];

export function AppShell({ children }: { children: ReactNode }) {
  const { state, can, hasModule, logout } = useSession();
  const qc = useQueryClient();
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [branchId, setBranchId] = useState<string>(() => getActiveBranchId() ?? '');
  const isOwnerEnterprise =
    state.status === 'ready' &&
    state.access?.role?.key === 'owner' &&
    Boolean(state.access?.plan?.features?.multi_branch);
  const branchesQ = useApi<{ branches: Branch[] }>('/org/branches', undefined, {
    enabled: isOwnerEnterprise && can('org:branch:read'),
    staleTime: 5 * 60_000,
  });
  const activeBranches = (branchesQ.data?.branches ?? []).filter((b) => b.isActive);
  useEffect(() => {
    if (state.status === 'ready' && !isOwnerEnterprise && getActiveBranchId()) {
      setActiveBranchId(null);
      setBranchId('');
    }
  }, [state.status, isOwnerEnterprise]);
  const unread = useApi<{ unreadCount: number }>('/notifications/unread-count', undefined, {
    refetchMs: 60_000,
  });
  const approvalsInbox = useApi<{ items: Array<{ id: string }> }>('/workflow/inbox', undefined, {
    enabled: state.status === 'ready',
    refetchMs: 60_000,
  });
  const pendingApprovals = approvalsInbox.data?.items.length ?? 0;
  const vendorMe = useApi<{
    enrolled: boolean;
    profile?: { tier: string; verification_status: string };
  }>('/vendor/me', undefined, {
    enabled: state.status === 'ready',
    staleTime: 5 * 60_000,
  });

  const profile = useApi<{ hasLogo: boolean }>('/org/profile', undefined, {
    enabled: can('org:settings:read'),
    staleTime: 5 * 60_000,
  });
  const hasLogo = Boolean(profile.data?.hasLogo);
  const logoUrl = useBlobUrl(
    hasLogo ? async () => (await apiFile('/org/logo')).blob : null,
    hasLogo,
  );

  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  // On a phone, list tables become cards (see .stack in the stylesheet). Each cell needs its column's name and table roles
  // restated, because a table drawn as blocks loses its table meaning for some screen readers.
  useEffect(() => {
    const root = document.getElementById('main');
    if (!root) return;
    const label = () => {
      root
        .querySelectorAll<HTMLTableElement>('.table-wrap.stack table, table.doc-lines')
        .forEach((t) => {
          if (t.getAttribute('role') !== 'table') t.setAttribute('role', 'table');
          const heads = [...t.querySelectorAll('thead th')].map((h) =>
            h.querySelector('.visually-hidden') ? '' : (h.textContent?.trim() ?? ''),
          );
          t.querySelectorAll('thead, tbody, tfoot').forEach((g) => {
            if (g.getAttribute('role') !== 'rowgroup') g.setAttribute('role', 'rowgroup');
          });
          t.querySelectorAll('tr').forEach((tr) => {
            if (tr.getAttribute('role') !== 'row') tr.setAttribute('role', 'row');
          });
          t.querySelectorAll('th').forEach((h) => {
            if (h.getAttribute('role') !== 'columnheader') h.setAttribute('role', 'columnheader');
          });
          t.querySelectorAll('tbody tr').forEach((tr) =>
            [...tr.children].forEach((td, i) => {
              if (td.getAttribute('role') !== 'cell') td.setAttribute('role', 'cell');
              if (!td.hasAttribute('data-label')) td.setAttribute('data-label', heads[i] ?? '');
            }),
          );
        });
    };
    let rafId: number | null = null;
    const scheduleLabel = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        label();
      });
    };
    label();
    const mo = new MutationObserver(scheduleLabel);
    mo.observe(root, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [state.status, path]);
  useEffect(() => {
    if (state.status === 'anonymous') router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [state.status, path, router]);

  if (state.status !== 'ready')
    return (
      <div className="shell shell-loading" aria-busy="true">
        <aside className="sidebar" aria-hidden="true">
          <div className="brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="brand-logo" src="/brand/logo-white.png" alt="Barakah Suite" />
          </div>
          <div className="shell-skel-nav">
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        </aside>
        <div style={{ minInlineSize: 0 }}>
          <header className="topbar" aria-hidden="true">
            <span className="skeleton" style={{ inlineSize: 160, blockSize: 24 }} />
            <span className="skeleton" style={{ inlineSize: 120, blockSize: 32 }} />
          </header>
          <div className="main">
            <span className="visually-hidden">Loading</span>
            <span className="skeleton" style={{ inlineSize: 240, blockSize: 28 }} />
            <div className="stats">
              <div className="card">
                <span className="skeleton" style={{ inlineSize: '60%' }} />
                <span className="skeleton" style={{ inlineSize: '85%', blockSize: 24 }} />
              </div>
              <div className="card">
                <span className="skeleton" style={{ inlineSize: '55%' }} />
                <span className="skeleton" style={{ inlineSize: '80%', blockSize: 24 }} />
              </div>
              <div className="card">
                <span className="skeleton" style={{ inlineSize: '65%' }} />
                <span className="skeleton" style={{ inlineSize: '75%', blockSize: 24 }} />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  const { me, access } = state;
  const items = visibleNav(can, hasModule);
  const sub = access?.subscription;
  // View-only after a lapse: every change is locked on screen, as the server refuses it anyway. Paying to come back, the
  // person's own profile and their notifications stay open.
  const locked = Boolean(sub?.readOnly) && !VIEW_ONLY_EXEMPT.some((p) => path.startsWith(p));

  return (
    <div className={`shell${open ? ' open' : ''}`}>
      <button
        type="button"
        className="drawer-backdrop"
        aria-label="Close navigation menu"
        tabIndex={open ? 0 : -1}
        onClick={() => setOpen(false)}
      />
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="brand-logo" src="/brand/logo-white.png" alt="Barakah Suite" />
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
              {e.href === '/approvals' && pendingApprovals > 0 && (
                <span
                  aria-label={`${pendingApprovals} waiting for approval`}
                  style={{
                    marginInlineStart: 'auto',
                    minInlineSize: 20,
                    blockSize: 20,
                    paddingInline: 6,
                    borderRadius: 999,
                    background: '#D5B523',
                    color: '#0F2418',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    lineHeight: 1,
                  }}
                >
                  {pendingApprovals > 99 ? '99+' : pendingApprovals}
                </span>
              )}
            </Link>
          ),
        )}
        <div style={{ marginBlockStart: 'auto', display: 'grid', gap: 10, paddingBlockStart: 12 }}>
          <Link
            href="/vendor"
            className="side-card"
            style={{
              marginBlockStart: 0,
              borderColor: path.startsWith('/vendor')
                ? 'rgba(213, 181, 35, 0.65)'
                : 'rgba(213, 181, 35, 0.28)',
              background: path.startsWith('/vendor')
                ? 'rgba(213, 181, 35, 0.14)'
                : 'linear-gradient(135deg, rgba(213, 181, 35, 0.12), rgba(255, 255, 255, 0.04))',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <b style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Icon name="store" size="sm" />
                {vendorMe.data?.enrolled ? 'My Vendor Business' : 'Become a Vendor'}
              </b>
              <Icon name="arrow-right" size="sm" />
            </div>
            <span>
              {vendorMe.data?.enrolled && vendorMe.data.profile
                ? `${vendorMe.data.profile.tier.toUpperCase()} · Verification ${vendorMe.data.profile.verification_status}`
                : 'List your catalogue on Barakah Vendor Network & manage enquiries.'}
            </span>
          </Link>
          {sub?.status === 'trialing' &&
            (can('billing:subscription:read') ? (
              <Link href="/billing" className="side-card" style={{ marginBlockStart: 0 }}>
                <b>Free trial</b>
                <span>
                  {sub.daysLeft} day{sub.daysLeft === 1 ? '' : 's'} left · Choose a plan
                </span>
                <div className="bar">
                  <i
                    style={{
                      inlineSize: `${Math.max(4, Math.min(100, ((sub.daysLeft ?? 0) / 14) * 100))}%`,
                    }}
                  />
                </div>
              </Link>
            ) : (
              <div className="side-card" style={{ marginBlockStart: 0 }}>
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
            ))}
        </div>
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
            <span className="co-name">
              {logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="co-logo" src={logoUrl} alt="" />
              ) : (
                <Icon name="building-2" />
              )}
              <strong>{access?.company.name ?? me.tenant?.name ?? 'Barakah Suite'}</strong>
            </span>
            {isOwnerEnterprise && activeBranches.length > 0 && (
              <select
                className={`branch-switch${branchId ? ' active' : ''}`}
                aria-label="Active branch"
                value={branchId}
                onChange={(e) => {
                  const next = e.target.value;
                  setBranchId(next);
                  setActiveBranchId(next || null);
                  void qc.invalidateQueries();
                }}
              >
                <option value="">All branches</option>
                {activeBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <CommandPalette />
            <ThemeToggle />
            <NotificationBell unread={unread.data?.unreadCount ?? 0} />
            <UserMenu
              name={me.name}
              email={me.email}
              role={access?.role?.name ?? me.tenant?.role ?? ''}
              onLogout={() => void logout().then(() => router.replace('/login'))}
            />
          </div>
        </header>
        <div className={`main${locked ? ' read-only' : ''}`} id="main">
          <OfflineBanner />
          {sub?.readOnly && (
            <Alert tone="warning">
              Your{' '}
              {sub.status === 'expired'
                ? 'trial or subscription has ended'
                : 'subscription payment is overdue'}
              , so Barakah Suite is view-only for now. You can still look at, print and export
              everything; buttons that would change records are faded until you renew.{' '}
              {can('billing:subscription:create') && (
                <Link className="link" href="/billing">
                  Choose a plan
                </Link>
              )}
            </Alert>
          )}
          <ReadOnlyProvider value={locked}>{children}</ReadOnlyProvider>
          <PrintBrand />
        </div>
      </div>
    </div>
  );
}
