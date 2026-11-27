'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { SectionSelect } from '@/components/list-kit';
import { BackLink } from '@/components/back-link';
import { useSession } from '@/lib/session';

const TABS = [
  { href: '/hr/me', label: 'My HR', permission: 'hr:self:read', exact: false },
  { href: '/hr', label: 'Employees', permission: 'hr:employee:read', exact: true },
  {
    href: '/hr/announcements',
    label: 'Announcements',
    permission: 'hr:employee:read',
    exact: false,
  },
  { href: '/hr/leave', label: 'Leave', permission: 'hr:leave:read', exact: false },
  { href: '/hr/attendance', label: 'Attendance', permission: 'hr:attendance:read', exact: false },
  {
    href: '/hr/setup',
    label: 'Departments & shifts',
    permission: 'hr:employee:read',
    exact: false,
  },
  {
    href: '/hr/recruitment',
    label: 'Recruitment',
    permission: 'hr:recruitment:read',
    exact: false,
  },
  { href: '/hr/performance', label: 'Performance', permission: 'hr:appraisal:read', exact: false },
  { href: '/hr/reports', label: 'Reports', permission: 'hr:employee:read', exact: false },
];

/** Where "Back" goes from a page below one of the HR sections. */
function backTo(path: string) {
  if (path.startsWith('/hr/employees/')) return { href: '/hr', label: 'Back to employees' };
  if (path.startsWith('/hr/recruitment/'))
    return { href: '/hr/recruitment', label: 'Back to recruitment' };
  if (path.startsWith('/hr/performance/'))
    return { href: '/hr/performance?tab=appraisals', label: 'Back to appraisals' };
  if (path.startsWith('/hr/me/')) return { href: '/hr/me', label: 'Back to My HR' };
  return null;
}

export default function HrLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const { can, hasModule } = useSession();
  // someone without access to the staff list starts at their own HR
  const toMine = path === '/hr' && !can('hr:employee:read') && can('hr:self:read');
  useEffect(() => {
    if (toMine) router.replace('/hr/me');
  }, [toMine, router]);
  if (!hasModule('hr') || toMine) return null;

  const shown = TABS.filter((t) => can(t.permission));
  const isTabCurrent = (t: (typeof TABS)[number]) =>
    t.exact
      ? path === t.href || (t.href === '/hr' && path.startsWith('/hr/employees/'))
      : path === t.href || path.startsWith(`${t.href}/`);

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
      <BackLink fallback={backTo(path)} />
      {children}
    </>
  );
}
