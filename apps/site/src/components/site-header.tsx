'use client';
import { buttonClass, Icon, LogoMark, ThemeToggle } from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { APP_URL } from '@/lib/config';

const LINKS = [
  { href: '/features', label: 'What it does' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/contact', label: 'Contact' },
];

export function SiteHeader() {
  const path = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <header className="site-header">
      <div className="bar">
        <Link className="brand" href="/">
          <LogoMark id="site" />
          Barakah Suite
        </Link>
        <ThemeToggle className="site-theme" />
        <button
          className="menu-toggle"
          type="button"
          aria-label={`${menuOpen ? 'Close' : 'Open'} navigation menu`}
          aria-expanded={menuOpen}
          aria-controls="site-navigation"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Icon name="menu" />
        </button>
        <nav id="site-navigation" aria-label="Main" data-open={menuOpen ? 'true' : 'false'}>
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={path === l.href ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}
            >
              {l.label}
            </Link>
          ))}
          <a href={`${APP_URL}/login`} onClick={() => setMenuOpen(false)}>
            Log in
          </a>
          <a
            className={buttonClass('primary', true)}
            href={`${APP_URL}/signup`}
            onClick={() => setMenuOpen(false)}
          >
            Start free trial
          </a>
        </nav>
      </div>
    </header>
  );
}
