'use client';
import { Button, Icon, ThemeToggle } from '@barakah/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { get } from '@/lib/api';
import { CommandPalette } from '@/components/command-palette';
import { StaffMenu } from '@/components/staff-menu';
import { visibleSections } from '@/lib/nav';
import { idleWords, useSession } from '@/lib/session';

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  const { state, logout, idleWarning, stay, idleSeconds } = useSession();
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // what is waiting in each queue this person can open, refreshed every minute (ADM-01)
  const [counts, setCounts] = useState<Record<string, number>>({});
  const ready = state.status === 'ready';
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const fetchCounts = () =>
      get<{ counts: Record<string, number> }>('/admin/queue-counts')
        .then((r) => alive && setCounts(r.counts))
        .catch(() => {}); // badges are a hint: if counting fails they are simply not shown
    void fetchCounts();
    const t = setInterval(fetchCounts, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [ready, path]);
  useEffect(() => setOpen(false), [path]);
  // On a phone, tables become cards (.stack): each cell is given its column's name, and table roles are restated for screen readers.
  useEffect(() => {
    const root = document.getElementById('main');
    if (!root) return;
    const label = () =>
      root.querySelectorAll<HTMLTableElement>('.table-wrap.stack table').forEach((t) => {
        const heads = [...t.querySelectorAll('thead th')].map((h) =>
          h.querySelector('.visually-hidden') ? '' : (h.textContent?.trim() ?? ''),
        );
        t.setAttribute('role', 'table');
        t.querySelectorAll('thead, tbody').forEach((g) => g.setAttribute('role', 'rowgroup'));
        t.querySelectorAll('tr').forEach((tr) => tr.setAttribute('role', 'row'));
        t.querySelectorAll('th').forEach((h) => h.setAttribute('role', 'columnheader'));
        t.querySelectorAll('tbody tr').forEach((tr) =>
          [...tr.children].forEach((td, i) => {
            td.setAttribute('role', 'cell');
            if (!td.hasAttribute('data-label')) td.setAttribute('data-label', heads[i] ?? '');
          }),
        );
      });
    label();
    const mo = new MutationObserver(label);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [state.status, path]);
  useEffect(() => {
    if (state.status === 'anonymous') router.replace('/login');
  }, [state.status, router]);

  if (state.status !== 'ready')
    return (
      <div className="main" aria-busy="true">
        <span className="visually-hidden">Loading</span>
      </div>
    );
  const { staff } = state;
  const sections = visibleSections(undefined, staff.permissions);
  // a business's own page (/companies/<id>) still belongs to its section
  const inSection = (key: string) => path === `/${key}` || path.startsWith(`/${key}/`);
  const here = sections.find((s) => inSection(s.key));

  return (
    <div className={`shell${open ? ' open' : ''}`}>
      <aside className="sidebar admin" aria-label="Console navigation">
        <div className="brand">
          {}
          <img className="brand-logo" src="/brand/logo-white.png" alt="Barakah Suite" />
          <span
            style={{
              fontSize: '0.625rem',
              fontWeight: 700,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
              padding: '2px 7px',
              borderRadius: '999px',
              background: 'rgba(213, 181, 35, 0.18)',
              border: '1px solid rgba(213, 181, 35, 0.35)',
              color: '#e3c645',
            }}
          >
            Admin
          </span>
        </div>
        <div className="sidebar-nav">
          {sections.map((s, i) => (
            <Fragment key={s.key}>
              {s.group && s.group !== sections[i - 1]?.group && (
                <div className="nav-label">{s.group}</div>
              )}
              <Link
                className={`nav-item${s.built ? '' : ' soon'}`}
                href={`/${s.key}`}
                aria-current={inSection(s.key) ? 'page' : undefined}
              >
                <Icon name={s.icon} />
                <span>{s.short ?? s.label}</span>
                {(counts[s.key] ?? 0) > 0 && (
                  <span className="nav-count" aria-label={`${counts[s.key]} waiting`}>
                    {counts[s.key]! > 99 ? '99+' : counts[s.key]}
                  </span>
                )}
                {!s.built && (
                  <>
                    <span className="soon-tag" aria-hidden="true">
                      Soon
                    </span>
                    <span className="visually-hidden"> (arrives in Milestone 5)</span>
                  </>
                )}
              </Link>
            </Fragment>
          ))}
        </div>
        <div className="sidebar-foot">
          <div className="side-card">
            <b>Staff session</b>
            <span>Ends after {idleWords(idleSeconds)} of inactivity.</span>
          </div>
        </div>
      </aside>
      {open && (
        <button
          type="button"
          className="scrim"
          aria-label="Close menu"
          onClick={() => setOpen(false)}
        />
      )}
      <div style={{ minInlineSize: 0 }}>
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="btn btn-ghost btn-sm menu-btn"
              aria-label="Open menu"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
            >
              <Icon name="menu" />
            </button>
            <nav className="crumbs-bar" aria-label="You are here">
              <span className="crumb-root">Console</span>
              <Icon name="chevron-right" size="sm" />
              <strong>{here?.label ?? (inSection('profile') ? 'My profile' : 'Not found')}</strong>
            </nav>
          </div>
          <div className="topbar-right">
            <CommandPalette permissions={staff.permissions} />
            <span className="env-tag">Staff only</span>
            <ThemeToggle />
            <StaffMenu
              staff={staff}
              onSignOut={() => void logout().then(() => router.replace('/login'))}
            />
          </div>
        </header>
        <div className="main" id="main">
          {idleWarning !== null && (
            <div className="alert alert-warning" role="alert">
              <span>
                You will be signed out in {idleWarning} second{idleWarning === 1 ? '' : 's'} because
                there has been no activity.
              </span>
              <Button small variant="secondary" onClick={stay}>
                Stay signed in
              </Button>
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}
