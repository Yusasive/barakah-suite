'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { BackLink } from '@/components/back-link';
import { SectionSelect } from '@/components/list-kit';
import { useSession } from '@/lib/session';

const TABS = [
  { href: '/inventory', label: 'Items', permission: 'inventory:item:read', exact: true },
  {
    href: '/inventory/entries',
    label: 'Stock entries',
    permission: 'inventory:stock_entry:read',
    exact: false,
  },
  {
    href: '/inventory/waybills',
    label: 'Waybills',
    permission: 'inventory:stock_entry:read',
    exact: false,
  },
  {
    href: '/inventory/warehouses',
    label: 'Warehouses',
    permission: 'inventory:warehouse:read',
    exact: false,
  },
  {
    href: '/inventory/setup',
    label: 'Groups and units',
    permission: 'inventory:item:read',
    exact: false,
  },
  {
    href: '/inventory/reports',
    label: 'Reports',
    permission: 'inventory:item:read',
    exact: false,
  },
];

export default function InventoryLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  if (!hasModule('inventory')) return null;

  const shown = TABS.filter((t) => can(t.permission));
  const isTabCurrent = (t: (typeof TABS)[number]) =>
    t.exact ? path === t.href : path === t.href || path.startsWith(`${t.href}/`);
  const backFallback = path.startsWith('/inventory/entries/')
    ? { href: '/inventory/entries', label: 'Back to Stock entries' }
    : path.startsWith('/inventory/waybills/')
      ? { href: '/inventory/waybills', label: 'Back to Waybills' }
      : null;

  return (
    <>
      <nav className="subnav" aria-label="Inventory sections">
        <SectionSelect
          label="Inventory section"
          current={shown.find(isTabCurrent)?.href ?? '/inventory'}
          groups={[{ label: 'Inventory', items: shown }]}
        />
        <div className="subnav-group">
          <span className="subnav-label">Inventory</span>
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
