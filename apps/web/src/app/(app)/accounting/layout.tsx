'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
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
        href: '/accounting/supplier-payments',
        label: 'Payments out',
        permission: 'accounting:payment:read',
      },
      {
        href: '/accounting/requisitions',
        label: 'Requisitions',
        permission: 'accounting:requisition:read',
      },
    ],
  },
  {
    label: 'Money and reports',
    tabs: [
      {
        href: '/accounting/banking',
        label: 'Banking',
        permission: 'accounting:bank_reconciliation:read',
      },
      { href: '/accounting/reports', label: 'Reports', permission: 'reports:report:read' },
    ],
  },
];

export default function AccountingLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  if (!hasModule('accounting')) return null;
  return (
    <>
      <nav className="subnav" aria-label="Accounting sections">
        <SectionSelect
          label="Accounting section"
          current={
            GROUPS.flatMap((g) => g.tabs).find(
              (t) => path === t.href || path.startsWith(`${t.href}/`),
            )?.href ?? ''
          }
          groups={GROUPS.map((g) => ({
            label: g.label,
            items: g.tabs.filter((t) => can(t.permission)),
          })).filter((g) => g.items.length > 0)}
        />
        {GROUPS.map((g) => {
          const shown = g.tabs.filter((t) => can(t.permission));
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
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </nav>
      {children}
    </>
  );
}
