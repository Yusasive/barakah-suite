'use client';

import { Badge, Button, Icon, ThemeToggle } from '@barakah/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { usePartnerSession } from '@/lib/session';

const NAV = [
  { key: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard' },
  { key: 'onboarding', label: 'Onboarding & KYC', icon: 'shield-check' },
  { key: 'pipeline', label: 'My Customers / Pipeline', icon: 'users' },
  { key: 'referrals', label: 'Referral Tools & QR', icon: 'handshake' },
  { key: 'network', label: 'Partner Network (L2)', icon: 'trending-up' },
  { key: 'commissions', label: 'Commissions & Payouts', icon: 'banknote' },
  { key: 'support', label: 'Support & Alerts', icon: 'life-buoy' },
] as const;

export default function PartnerHubLayout({ children }: { children: ReactNode }) {
  const { state, logout } = usePartnerSession();
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [path]);

  useEffect(() => {
    if (state.status === 'anonymous') router.replace('/login');
  }, [state.status, router]);

  if (state.status !== 'ready') {
    return (
      <div className="main" aria-busy="true">
        <span className="visually-hidden">Loading Partner Hub</span>
      </div>
    );
  }

  const { partner } = state;
  const inSection = (key: string) => path === `/${key}` || path.startsWith(`/${key}/`);
  const here = NAV.find((n) => inSection(n.key));

  return (
    <div className={`shell${open ? ' open' : ''}`}>
      <aside className="sidebar admin" aria-label="Partner Hub navigation">
        <div className="brand">
          <img className="brand-logo" src="/brand/logo-white.png" alt="Barakah Suite" />
          <span
            style={{
              fontSize: '0.625rem',
              fontWeight: 700,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
              padding: '2px 7px',
              borderRadius: '999px',
              background: 'rgba(16, 185, 129, 0.2)',
              border: '1px solid rgba(16, 185, 129, 0.45)',
              color: '#6ee7b7',
            }}
          >
            Partner Hub
          </span>
        </div>

        <div className="sidebar-nav">
          <div className="nav-label">Workspace</div>
          {NAV.map((item) => (
            <Link
              key={item.key}
              className="nav-item"
              href={`/${item.key}`}
              aria-current={inSection(item.key) ? 'page' : undefined}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </Link>
          ))}
        </div>

        <div className="sidebar-foot">
          <div className="side-card">
            <b>{partner.name}</b>
            <span style={{ textTransform: 'capitalize' }}>
              {partner.category} · {partner.tier} tier
            </span>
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
              <span className="crumb-root">Partner Hub</span>
              <Icon name="chevron-right" size="sm" />
              <strong>{here?.label ?? 'Workspace'}</strong>
            </nav>
          </div>
          <div className="topbar-right">
            <Badge tone={partner.onboardingStage === 'active' ? 'success' : 'warning'}>
              {partner.onboardingStage === 'active'
                ? 'Active Partner'
                : partner.onboardingStage.replace('_', ' ')}
            </Badge>
            {partner.isCertified && <Badge tone="success">Certified</Badge>}
            <ThemeToggle />
            <Button
              small
              variant="secondary"
              onClick={() => void logout().then(() => router.replace('/login'))}
            >
              Sign out
            </Button>
          </div>
        </header>

        <main className="main" id="main">
          {children}
        </main>
      </div>
    </div>
  );
}
