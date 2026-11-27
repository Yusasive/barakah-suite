'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { SectionSelect } from '@/components/list-kit';
import { BackLink } from '@/components/back-link';
import { useSession } from '@/lib/session';

const TABS = [
  { href: '/payroll', label: 'Payroll runs', permission: 'payroll:run:read', exact: true },
  {
    href: '/payroll/my-payslips',
    label: 'My payslips',
    permission: 'payroll:payslip:read',
    exact: false,
  },
  {
    href: '/payroll/structures',
    label: 'Salaries & structures',
    permission: 'payroll:setup:read',
    exact: false,
  },
  {
    href: '/payroll/statutory',
    label: 'Statutory tables',
    permission: 'payroll:setup:read',
    exact: false,
  },
  { href: '/payroll/reports', label: 'Reports', permission: 'payroll:run:read', exact: false },
];

export default function PayrollLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  if (!hasModule('payroll')) return null;

  const shown = TABS.filter((t) => can(t.permission));
  const isTabCurrent = (t: (typeof TABS)[number]) =>
    t.exact
      ? path === t.href || path.startsWith('/payroll/runs/')
      : path === t.href || path.startsWith(`${t.href}/`);

  const backFallback = (() => {
    if (path === '/payroll') return null;
    if (can('payroll:run:read')) return { href: '/payroll', label: 'Back to payroll runs' };
    return { href: '/dashboard', label: 'Back to dashboard' };
  })();

  return (
    <>
      <nav className="subnav" aria-label="Payroll sections">
        <SectionSelect
          label="Payroll section"
          current={shown.find(isTabCurrent)?.href ?? '/payroll'}
          groups={[{ label: 'Payroll', items: shown }]}
        />
        <div className="subnav-group">
          <span className="subnav-label">Payroll</span>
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
      <BackLink fallback={backFallback} />
      {children}
    </>
  );
}
