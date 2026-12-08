'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { BackLink } from '@/components/back-link';
import { UPCOMING } from '@/components/integration-placeholder';
import { SectionSelect } from '@/components/list-kit';
import { useSession } from '@/lib/session';

/** Where the money is: bank and cash accounts, and the ways money comes in (virtual account, wallet, POS). */
const TABS = [
  {
    href: '/banking/accounts',
    label: 'Cash and bank',
    permission: 'accounting:bank_reconciliation:read',
  },
  {
    href: '/banking/virtual-account',
    label: 'Virtual account',
    permission: 'accounting:bank_reconciliation:read',
  },
  { href: '/banking/wallet', label: 'Wallet', permission: 'accounting:bank_reconciliation:read' },
  { href: '/banking/pos', label: 'POS', permission: 'accounting:quick_sale:read' },
];

/** Trading-only screens a charity on the Zakah & Waqf plan does not need. */
const NOT_FOR_CHARITIES = new Set(['/banking/pos']);

export default function BankingLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  if (!hasModule('accounting')) return null;
  const charity = hasModule('foundation');
  const shown = TABS.filter(
    (t) => can(t.permission) && !(charity && NOT_FOR_CHARITIES.has(t.href)),
  );
  const current = TABS.find((t) => path === t.href || path.startsWith(`${t.href}/`));
  // a bank account's own page, its cash book or its edit form goes back to the list
  const back =
    current && path !== current.href
      ? { href: current.href, label: `Back to ${current.label}` }
      : null;
  return (
    <>
      <nav className="subnav" aria-label="Banking sections">
        <SectionSelect
          label="Banking section"
          current={current?.href ?? ''}
          groups={[{ items: shown }]}
        />
        <div className="subnav-group">
          <span className="subnav-label">Banking</span>
          <div className="subnav-items">
            {shown.map((t) => (
              <Link
                key={t.href}
                className="subnav-item"
                href={t.href}
                aria-current={current?.href === t.href ? 'page' : undefined}
              >
                {t.label}
                {UPCOMING.has(t.href) && <span className="soon-pill">Soon</span>}
              </Link>
            ))}
          </div>
        </div>
      </nav>
      {back && <BackLink fallback={back} />}
      {children}
    </>
  );
}
