'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { BackLink } from '@/components/back-link';
import { UPCOMING } from '@/components/integration-placeholder';
import { useSession } from '@/lib/session';

const TABS: Array<{ href: string; label: string; permission: string; module?: string }> = [
  { href: '/settings/company', label: 'Company', permission: 'org:settings:read' },
  {
    href: '/settings/professional-services',
    label: 'Professional Services',
    permission: 'org:settings:read',
  },
  { href: '/settings/kyc', label: 'KYC & Verification', permission: 'org:settings:read' },
  { href: '/settings/invoices', label: 'Invoice settings', permission: 'org:settings:read' },
  { href: '/settings/payment-methods', label: 'Payment methods', permission: 'org:settings:read' },
  { href: '/settings/branches', label: 'Branches', permission: 'org:branch:read' },
  {
    href: '/settings/attendance-devices',
    label: 'Attendance devices',
    permission: 'hr:attendance:read',
    module: 'hr',
  },
  { href: '/settings/pos', label: 'POS integration', permission: 'org:settings:read' },
  {
    href: '/settings/virtual-bank-account',
    label: 'Virtual bank account',
    permission: 'org:settings:read',
  },
  {
    href: '/settings/virtual-wallets',
    label: 'Virtual bank wallets',
    permission: 'org:settings:read',
  },
  { href: '/settings/users', label: 'Users', permission: 'org:user:read' },
  { href: '/settings/roles', label: 'Roles', permission: 'org:role:read' },
  { href: '/settings/workflows', label: 'Workflows', permission: 'org:settings:read' },
  { href: '/settings/developer', label: 'API and webhooks', permission: 'org:settings:edit' },
  { href: '/settings/audit', label: 'Audit log', permission: 'org:audit_log:read' },
];

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  return (
    <>
      <nav className="tabs" aria-label="Settings sections">
        {TABS.filter((t) => can(t.permission) && (!t.module || hasModule(t.module))).map((t) => (
          <Link
            key={t.href}
            className="tab"
            href={t.href}
            aria-current={path.startsWith(t.href) ? 'page' : undefined}
          >
            {t.label}
            {UPCOMING.has(t.href) && <span className="soon-pill">Soon</span>}
          </Link>
        ))}
      </nav>
      <BackLink
        fallback={
          path.startsWith('/settings/roles/')
            ? { href: '/settings/roles', label: 'Back to roles' }
            : null
        }
      />
      {children}
    </>
  );
}
