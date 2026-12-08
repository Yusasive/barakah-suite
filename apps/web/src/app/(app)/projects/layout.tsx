'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { SectionSelect } from '@/components/list-kit';
import { BackLink } from '@/components/back-link';
import { useSession } from '@/lib/session';

const TABS = [
  { href: '/projects', label: 'Projects', permission: 'projects:project:read', exact: true },
  {
    href: '/projects/reports',
    label: 'Profitability report',
    permission: 'projects:project:read',
    exact: false,
  },
];

export default function ProjectsLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, hasModule } = useSession();
  if (!hasModule('projects')) return null;

  const charity = hasModule('foundation');
  // a charity runs programmes and tracks spend against budget; "profitability" is a trading word
  const shown = TABS.filter((t) => can(t.permission)).map((t) =>
    charity ? { ...t, label: t.exact ? 'Projects and programmes' : 'Budget and spend report' } : t,
  );
  const isTabCurrent = (t: (typeof TABS)[number]) =>
    t.exact
      ? path === t.href || (path.startsWith('/projects/') && !path.startsWith('/projects/reports'))
      : path === t.href || path.startsWith(`${t.href}/`);

  return (
    <>
      <nav className="subnav" aria-label="Projects sections">
        <SectionSelect
          label="Projects section"
          current={shown.find(isTabCurrent)?.href ?? '/projects'}
          groups={[{ label: 'Projects', items: shown }]}
        />
        <div className="subnav-group">
          <span className="subnav-label">{charity ? 'Programmes' : 'Projects'}</span>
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
      <BackLink
        fallback={
          /^\/projects\/(?!reports)[^/]+/.test(path)
            ? { href: '/projects', label: 'Back to projects' }
            : null
        }
      />
      {children}
    </>
  );
}
