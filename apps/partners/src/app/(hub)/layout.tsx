'use client';

import { Badge, Button, Icon, ThemeToggle } from '@barakah/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { PartnerBadge } from '@/components/partner-badge';
import { words } from '@/lib/format';
import { usePartnerSession } from '@/lib/session';

const NAV = [
  { key: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard' },
  { key: 'onboarding', label: 'Account setup', icon: 'shield-check' },
  { key: 'pipeline', label: 'My customers', icon: 'users' },
  { key: 'referrals', label: 'Referral tools', icon: 'handshake' },
  { key: 'network', label: 'Partners I recruited', icon: 'trending-up' },
  { key: 'commissions', label: 'Commissions & payouts', icon: 'banknote' },
  { key: 'support', label: 'Messages & help', icon: 'life-buoy' },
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
        <div className="brand brand-stacked">
          <img className="brand-logo" src="/brand/logo-white.png" alt="Barakah Suite" />
          <PartnerBadge />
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
        <header className="topbar ph-topbar">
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
            <span className="ph-stage">
              <Badge tone={partner.onboardingStage === 'active' ? 'success' : 'warning'}>
                {partner.onboardingStage === 'active'
                  ? 'Active partner'
                  : `Setup: ${words(partner.onboardingStage)}`}
              </Badge>
            </span>
            {partner.isCertified && (
              <span className="ph-stage">
                <Badge tone="success">Certified</Badge>
              </span>
            )}
            <ThemeToggle />
            <Button
              small
              variant="secondary"
              aria-label="Sign out"
              onClick={() => void logout().then(() => router.replace('/login'))}
            >
              <span className="ph-signout-icon" aria-hidden="true">
                <Icon name="log-out" size="sm" />
              </span>
              <span className="ph-signout-text">Sign out</span>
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
