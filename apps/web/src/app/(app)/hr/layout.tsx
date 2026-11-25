'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { SectionSelect } from '@/components/list-kit';
import { useSession } from '@/lib/session';

const TABS = [
  { href: '/hr', label: 'Employees', permission: 'hr:employee:read', exact: true },
  { href: '/hr/leave', label: 'Leave', permission: 'hr:leave:read', exact: false },
  { href: '/hr/attendance', label: 'Attendance', permission: 'hr:attendance:read', exact: false },
  {
    href: '/hr/setup',
    label: 'Departments & shifts',
    permission: 'hr:employee:read',
    exact: false,
  },
  { href: '/hr/reports', label: 'Reports', permission: 'hr:employee:read', exact: false },
];

export default function HrLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  if (!hasModule('hr')) return null;

  const shown = TABS.filter((t) => can(t.permission));
  const isTabCurrent = (t: (typeof TABS)[number]) =>
    t.exact ? path === t.href : path === t.href || path.startsWith(`${t.href}/`);

  return (
    <>
      <nav className="subnav" aria-label="HR sections">
        <SectionSelect
          label="HR section"
          current={shown.find(isTabCurrent)?.href ?? '/hr'}
          groups={[{ label: 'Human resources', items: shown }]}
        />
        <div className="subnav-group">
          <span className="subnav-label">Human resources</span>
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
