'use client';
import { buttonClass, LogoMark } from '@barakah/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { APP_URL } from '@/lib/config';

const LINKS = [
  { href: '/features', label: 'What it does' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/contact', label: 'Contact' },
];

export function SiteHeader() {
  const path = usePathname();
  return (
    <header className="site-header">
      <div className="bar">
        <Link className="brand" href="/">
          <LogoMark id="site" />
          Barakah Suite
        </Link>
        <nav aria-label="Main">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} aria-current={path === l.href ? 'page' : undefined}>
              {l.label}
            </Link>
          ))}
          <a href={`${APP_URL}/login`}>Log in</a>
          <a className={buttonClass('primary', true)} href={`${APP_URL}/signup`}>
            Start free trial
          </a>
        </nav>
      </div>
    </header>
  );
}
