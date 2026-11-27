'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { BackLink } from '@/components/back-link';
import { SectionSelect } from '@/components/list-kit';
import { useSession } from '@/lib/session';

const TABS = [
  { href: '/crm', label: 'Pipeline', permission: 'crm:lead:read', exact: true },
  { href: '/crm/prospects', label: 'Prospects', permission: 'crm:lead:read', exact: false },
  { href: '/crm/contacts', label: 'Contacts', permission: 'crm:contact:read', exact: false },
  { href: '/crm/activities', label: 'Activities', permission: 'crm:lead:read', exact: false },
  { href: '/crm/reports', label: 'Reports', permission: 'crm:lead:read', exact: false },
];

export default function CrmLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  if (!hasModule('crm')) return null;

  const shown = TABS.filter((t) => can(t.permission));
  const isTabCurrent = (t: (typeof TABS)[number]) =>
    t.exact ? path === t.href : path === t.href || path.startsWith(`${t.href}/`);

  return (
    <>
      <nav className="subnav" aria-label="CRM sections">
        <SectionSelect
          label="CRM section"
          current={shown.find(isTabCurrent)?.href ?? '/crm'}
          groups={[{ label: 'Customer relationships', items: shown }]}
        />
        <div className="subnav-group">
          <span className="subnav-label">Customer relationships</span>
          <div className="subnav-items">
            {shown.map((t) => (
              <Link
                key={t.href}
                className="subnav-item"
                href={t.href}
                aria-current={isTabCurrent(t) ? 'page' : undefined}
              >
                {t.label}
              </Link>
            ))}
          </div>
        </div>
      </nav>
      <BackLink fallback={path !== '/crm' ? { href: '/crm', label: 'Back to pipeline' } : null} />
      {children}
    </>
  );
}
