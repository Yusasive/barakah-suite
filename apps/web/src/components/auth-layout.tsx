import { Icon, LogoMark, ThemeToggle } from '@barakah/ui';
import type { ReactNode } from 'react';

/** The split sign-in layout from the M2 designs: a pattern panel beside the form. */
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
      <aside className="auth-side pattern">
        <div className="logo">
          <LogoMark id="auth" />
          <span>
            Barakah <span>Suite</span>
          </span>
        </div>
        <ThemeToggle className="auth-theme" />
        <div>
          <blockquote>
            Run your business. Build <b>financial credibility.</b> Access ethical finance.
          </blockquote>
          <ul className="auth-points">
            <li>
              <Icon name="receipt" />
              Books that balance, automatically
            </li>
            <li>
              <Icon name="moon" />
              Zakah and ethical finance built in
            </li>
            <li>
              <Icon name="shield-check" />
              Your data, kept separate and safe
            </li>
          </ul>
        </div>
        <small>© 2026 MTECH Noble Hub International Ltd.</small>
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
          <small className="auth-legal">© 2026 MTECH Noble Hub International Ltd.</small>
        </div>
      </main>
    </div>
  );
}
