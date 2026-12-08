'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { SectionSelect } from '@/components/list-kit';
import { useSession } from '@/lib/session';

const TABS = [
  { href: '/halal-finance/overview', label: 'Overview', permission: 'islamic:zakah:read' },
  { href: '/halal-finance/zakah', label: 'Zakah', permission: 'islamic:zakah:read' },
  {
    href: '/halal-finance/zakah-calculator',
    label: 'Zakah calculator',
    permission: 'islamic:zakah:read',
  },
  { href: '/halal-finance/funds', label: 'Funds & Donations', permission: 'islamic:fund:read' },
  {
    href: '/halal-finance/disbursements',
    label: 'Disbursements',
    permission: 'islamic:disbursement:read',
  },
  { href: '/halal-finance/waqf', label: 'Waqf', permission: 'islamic:waqf:read' },
  {
    href: '/halal-finance/qard-hasan',
    label: 'Qard Hasan',
    permission: 'islamic:qard_hasan:read',
  },
  { href: '/halal-finance/takaful', label: 'Takaful', permission: 'islamic:zakah:read' },
  { href: '/halal-finance/contracts', label: 'Halal Contracts', permission: 'islamic:zakah:read' },
  { href: '/halal-finance/funding', label: 'Funding', permission: 'funding:readiness:read' },
  {
    href: '/halal-finance/investments',
    label: 'Investments',
    permission: 'funding:investment:read',
  },
];

/**
 * A charity on the Zakah & Waqf plan has Zakah, funds, disbursements and Waqf in its own menu; here it keeps the
 * financing side, where it asks partners for funding.
 */
const CHARITY_TABS: Array<(typeof TABS)[number]> = [
  {
    href: '/halal-finance/funding',
    label: 'Funding requests',
    permission: 'funding:readiness:read',
  },
  {
    href: '/halal-finance/qard-hasan',
    label: 'Qard Hasan',
    permission: 'islamic:qard_hasan:read',
  },
  { href: '/halal-finance/takaful', label: 'Takaful', permission: 'islamic:zakah:read' },
  { href: '/halal-finance/contracts', label: 'Halal Contracts', permission: 'islamic:zakah:read' },
  {
    href: '/halal-finance/investments',
    label: 'Investments',
    permission: 'funding:investment:read',
  },
];

export default function HalalFinanceLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();

  const shown = (hasModule('foundation') ? CHARITY_TABS : TABS).filter((t) => can(t.permission));
  if (shown.length === 0) return null;

  const isTabCurrent = (t: (typeof TABS)[number]) =>
    path === t.href || path.startsWith(`${t.href}/`);

  return (
    <>
      <nav className="subnav" aria-label="Halal Finance sections">
        <SectionSelect
          label="Halal Finance section"
          current={shown.find(isTabCurrent)?.href ?? shown[0]!.href}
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
