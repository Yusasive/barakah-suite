import { Icon, ThemeToggle } from '@barakah/ui';
import type { ReactNode } from 'react';

/** Sovereign Editorial split sign-in layout grounded in Barakah Suite Visual Guidelines v1.2. */
export function AuthLayout({
  title,
  sub,
  children,
  foot,
  icon,
}: {
  title: string;
  sub?: string;
  children: ReactNode;
  foot?: ReactNode;
  icon?: string;
}) {
  return (
    <div className="auth">
      <aside className="auth-side">
        <div className="logo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="brand-logo"
            src="/brand/logo-white.png"
            alt="Barakah Suite"
            width={146}
            height={36}
          />
        </div>
        <ThemeToggle className="auth-theme" />
        <div>
          <span className="auth-eyebrow">Business Operating System</span>
          <blockquote>
            You don&apos;t need <b>more tools.</b> You need <b>one system.</b>
          </blockquote>
          <p className="auth-subcopy">
            Accounting, sales, inventory, and workforce management unified in one Shariah-aligned
            platform built for real African businesses.
          </p>
          <ul className="auth-points">
            <li>
              <Icon name="receipt" />
              Double-entry books that balance automatically
            </li>
            <li>
              <Icon name="moon" />
              Zakah and ethical finance built into your ledger
            </li>
            <li>
              <Icon name="shield-check" />
              Bank-grade tenant isolation and audit trails
            </li>
          </ul>
          <div className="auth-pillars" aria-hidden="true">
            <span>Trustworthy</span>
            <span>Empowering</span>
            <span>Intelligent</span>
            <span>Progressive</span>
          </div>
        </div>
        <small>© 2026 Barakah Suite · Visual Identity v1.2</small>
      </aside>
      <main className="auth-main" id="main">
        <div className="auth-card">
          <div>
            {icon && (
              <span className="auth-icon" aria-hidden="true">
                <Icon name={icon} />
              </span>
            )}
            <h1>{title}</h1>
            {sub && <p className="sub">{sub}</p>}
          </div>
          {children}
          {foot && <p className="auth-foot">{foot}</p>}
          <small className="auth-legal">© 2026 Barakah Suite</small>
        </div>
      </main>
    </div>
  );
}
