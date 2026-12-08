'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { BackLink } from '@/components/back-link';
import { UPCOMING } from '@/components/integration-placeholder';
import { SectionSelect } from '@/components/list-kit';
import { useSession } from '@/lib/session';

const GROUPS = [
  {
    label: 'Sales',
    tabs: [
      { href: '/accounting/invoices', label: 'Invoices', permission: 'accounting:invoice:read' },
      { href: '/accounting/receipts', label: 'Receipts', permission: 'accounting:payment:read' },
      { href: '/accounting/customers', label: 'Customers', permission: 'accounting:contact:read' },
      { href: '/accounting/items', label: 'Items', permission: 'accounting:item:read' },
      {
        href: '/accounting/quick-sale',
        label: 'Quick sale',
        permission: 'accounting:quick_sale:create',
      },
      { href: '/accounting/waybills', label: 'Waybills', permission: 'accounting:waybill:read' },
    ],
  },
  {
    label: 'Purchases',
    tabs: [
      { href: '/accounting/bills', label: 'Bills', permission: 'accounting:bill:read' },
      { href: '/accounting/suppliers', label: 'Suppliers', permission: 'accounting:contact:read' },
      {
        href: '/accounting/vendors',
        label: 'Vendor Database',
        permission: 'accounting:contact:read',
      },
      {
        href: '/accounting/supplier-payments',
        label: 'Payments out',
        permission: 'accounting:payment:read',
      },
      {
        href: '/accounting/requisitions',
        label: 'Requisitions',
        permission: 'accounting:requisition:read',
      },
      { href: '/accounting/expenses', label: 'Expenses', permission: 'accounting:expense:read' },
      {
        href: '/accounting/suppliers-bank',
        label: 'Suppliers bank',
        permission: 'accounting:contact:read',
      },
    ],
  },
  {
    label: 'Banking and reports',
    tabs: [
      {
        href: '/accounting/banking',
        label: 'Banking',
        permission: 'accounting:bank_reconciliation:read',
      },
      {
        href: '/accounting/pos-transactions',
        label: 'POS transactions',
        permission: 'accounting:quick_sale:read',
      },
      {
        href: '/accounting/virtual-bank-account',
        label: 'Virtual account records',
        permission: 'accounting:bank_reconciliation:read',
      },
      {
        href: '/accounting/journal-entries',
        label: 'Journal entries',
        permission: 'accounting:journal:read',
      },
      {
        href: '/accounting/chart',
        label: 'Chart of accounts',
        permission: 'accounting:account:read',
      },
      {
        href: '/accounting/fiscal-years',
        label: 'Fiscal years',
        permission: 'accounting:account:read',
      },
      { href: '/accounting/tax', label: 'Tax rates', permission: 'accounting:account:read' },
      { href: '/accounting/reports', label: 'Reports', permission: 'reports:report:read' },
    ],
  },
];

/** Trading-only screens a charity on the Zakah & Waqf plan does not need. */
const NOT_FOR_CHARITIES = new Set([
  '/accounting/quick-sale',
  '/accounting/waybills',
  '/accounting/pos-transactions',
  '/accounting/vendors',
]);

function backTarget(path: string): { href: string; label: string } | null {
  if (path.startsWith('/accounting/credit-notes/'))
    return { href: '/accounting/invoices', label: 'Back to Invoices' };
  if (path.startsWith('/accounting/supplier-credit-notes/'))
    return { href: '/accounting/bills', label: 'Back to Bills' };
  if (path.startsWith('/accounting/journals/')) {
    const rest = path.slice('/accounting/journals/'.length).split('/');
    if (rest.length >= 2 && rest.at(-1) === 'edit')
      return { href: `/accounting/journals/${rest[0]}`, label: 'Back' };
    return { href: '/accounting/journal-entries', label: 'Back to Journal entries' };
  }
  const tab = GROUPS.flatMap((g) => g.tabs).find((t) => path.startsWith(`${t.href}/`));
  if (!tab) return null;
  const rest = path.slice(tab.href.length + 1).split('/');
  if (rest.length >= 2 && rest.at(-1) === 'edit' && rest[0] !== 'book')
    return { href: `${tab.href}/${rest[0]}`, label: 'Back' };
  return { href: tab.href, label: `Back to ${tab.label}` };
}

export default function AccountingLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  if (!hasModule('accounting')) return null;
  const back = backTarget(path);
  const charity = hasModule('foundation');
  const show = (t: { href: string; permission: string }) =>
    can(t.permission) && !(charity && NOT_FOR_CHARITIES.has(t.href));
  return (
    <>
      <nav className="subnav" aria-label={charity ? 'Finance sections' : 'Accounting sections'}>
        <SectionSelect
          label={charity ? 'Finance section' : 'Accounting section'}
          current={
            GROUPS.flatMap((g) => g.tabs).find(
              (t) => path === t.href || path.startsWith(`${t.href}/`),
            )?.href ?? ''
          }
          groups={GROUPS.map((g) => ({
            label: g.label,
            items: g.tabs.filter(show),
          })).filter((g) => g.items.length > 0)}
        />
        {GROUPS.map((g) => {
          const shown = g.tabs.filter(show);
          if (shown.length === 0) return null;
          return (
            <div key={g.label} className="subnav-group">
              <span className="subnav-label">{g.label}</span>
              <div className="subnav-items">
                {shown.map((t) => (
                  <Link
                    key={t.href}
                    className="subnav-item"
                    href={t.href}
                    aria-current={
                      path === t.href || path.startsWith(`${t.href}/`) ? 'page' : undefined
                    }
                  >
                    {t.label}
                    {UPCOMING.has(t.href) && <span className="soon-pill">Soon</span>}
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </nav>
      {}
      {path.split('/').length > 3 && <BackLink fallback={back} />}
      {children}
    </>
  );
}
