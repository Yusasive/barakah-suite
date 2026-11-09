'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useSession } from '@/lib/session';

const TABS = [
  { href: '/settings/users', label: 'Users', permission: 'org:user:read' },
  { href: '/settings/roles', label: 'Roles', permission: 'org:role:read' },
];

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can } = useSession();
  return (
    <>
      <nav className="tabs" aria-label="Settings sections">
        {TABS.filter((t) => can(t.permission)).map((t) => (
          <Link
            key={t.href}
            className="tab"
            href={t.href}
            aria-current={path.startsWith(t.href) ? 'page' : undefined}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </>
  );
}
