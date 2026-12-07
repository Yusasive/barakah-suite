import { Icon, ThemeToggle } from '@barakah/ui';

/** The brand panel beside the staff sign-in and invitation pages. */
export function AuthAside() {
  return (
    <aside className="auth-side admin-side">
      <div className="logo">
        {}
        <img
          className="brand-logo"
          src="/brand/logo-white.png"
          alt="Barakah Suite"
          width={146}
          height={36}
        />
        <span
          style={{
            fontSize: '0.65rem',
            fontWeight: 700,
            letterSpacing: '0.1em',
            textTransform: 'uppercase',
            padding: '3px 8px',
            borderRadius: '999px',
            background: 'rgba(213, 181, 35, 0.18)',
            border: '1px solid rgba(213, 181, 35, 0.35)',
            color: '#e3c645',
          }}
        >
          Admin
        </span>
      </div>
      <ThemeToggle className="auth-theme" />
      <div>
        <blockquote>
          Run the platform with care. <b>Every action</b> is recorded.
        </blockquote>
        <ul className="auth-points">
          <li>
            <Icon name="shield-check" />
            Two-step sign-in, always
          </li>
          <li>
            <Icon name="file-check" />
            Every action is recorded
          </li>
          <li>
            <Icon name="lock" />
            Separate from every business account
          </li>
        </ul>
      </div>
      <small>© 2026 Barakah Suite</small>
    </aside>
  );
}
