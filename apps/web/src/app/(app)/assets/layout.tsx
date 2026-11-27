'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { SectionSelect } from '@/components/list-kit';
import { BackLink } from '@/components/back-link';
import { useSession } from '@/lib/session';

const TABS = [
  { href: '/assets', label: 'Asset register', permission: 'assets:asset:read', exact: true },
  {
    href: '/assets/depreciation',
    label: 'Depreciation runs',
    permission: 'assets:asset:read',
    exact: false,
  },
  {
    href: '/assets/categories',
    label: 'Categories',
    permission: 'assets:asset:read',
    exact: false,
  },
  {
    href: '/assets/reports',
    label: 'Summary report',
    permission: 'assets:asset:read',
    exact: false,
  },
];

/** Where "Back" goes from a page below the register. */
function backTo(path: string) {
  if (/^\/assets\/(?!categories|depreciation|reports)[^/]+/.test(path))
    return { href: '/assets', label: 'Back to the asset register' };
  return null;
}

export default function AssetsLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  if (!hasModule('assets')) return null;

  const shown = TABS.filter((t) => can(t.permission));
  const isTabCurrent = (t: (typeof TABS)[number]) =>
    t.exact
      ? path === t.href ||
        (path.startsWith('/assets/') &&
          !['/assets/depreciation', '/assets/categories', '/assets/reports'].some((p) =>
            path.startsWith(p),
          ))
      : path === t.href || path.startsWith(`${t.href}/`);

  return (
    <>
      <nav className="subnav" aria-label="Fixed assets sections">
        <SectionSelect
          label="Fixed assets section"
          current={shown.find(isTabCurrent)?.href ?? '/assets'}
          groups={[{ label: 'Fixed assets', items: shown }]}
        />
        <div className="subnav-group">
          <span className="subnav-label">Fixed assets</span>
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
      <BackLink fallback={backTo(path)} />
      {children}
    </>
  );
}
