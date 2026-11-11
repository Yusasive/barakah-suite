'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useSession } from '@/lib/session';

const TABS = [
  { href: '/accounting/invoices', label: 'Invoices', permission: 'accounting:invoice:read' },
  { href: '/accounting/receipts', label: 'Receipts', permission: 'accounting:payment:read' },
  { href: '/accounting/customers', label: 'Customers', permission: 'accounting:contact:read' },
  {
    href: '/accounting/quick-sale',
    label: 'Quick sale',
    permission: 'accounting:quick_sale:create',
  },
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
  { href: '/accounting/waybills', label: 'Waybills', permission: 'accounting:waybill:read' },
  {
    href: '/accounting/banking',
    label: 'Banking',
    permission: 'accounting:bank_reconciliation:read',
  },
  { href: '/accounting/reports', label: 'Reports', permission: 'reports:report:read' },
];

export default function AccountingLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  if (!hasModule('accounting')) return null;
  return (
    <>
      <nav className="tabs" aria-label="Accounting sections">
        {TABS.filter((t) => can(t.permission)).map((t) => (
          <Link
            key={t.href}
            className="tab"
            href={t.href}
            aria-current={path === t.href || path.startsWith(`${t.href}/`) ? 'page' : undefined}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </>
  );
}
