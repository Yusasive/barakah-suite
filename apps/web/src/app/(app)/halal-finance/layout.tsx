'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { SectionSelect } from '@/components/list-kit';
import { useSession } from '@/lib/session';

/**
 * Halal Finance sub-sections.
 * Upcoming M5 Islamic finance tabs (Zakah, Donations & Funds, Waqf, Qard Hasan, Investments)
 * slot into this list as each slice ships.
 */
const TABS = [
  {
    href: '/halal-finance/funding',
    label: 'Funding',
    permission: 'funding:readiness:read',
  },
];

export default function HalalFinanceLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can } = useSession();

  const shown = TABS.filter((t) => can(t.permission));
  if (shown.length === 0) return null;

  const isTabCurrent = (t: (typeof TABS)[number]) =>
    path === t.href || path.startsWith(`${t.href}/`);

  return (
    <>
      <nav className="subnav" aria-label="Halal Finance sections">
        <SectionSelect
          label="Halal Finance section"
          current={shown.find(isTabCurrent)?.href ?? '/halal-finance/funding'}
          groups={[{ label: 'Halal Finance', items: shown }]}
        />
        <div className="subnav-group">
          <span className="subnav-label">Halal Finance</span>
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
      {children}
    </>
  );
}
