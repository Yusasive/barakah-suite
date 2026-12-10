import { Icon, ThemeToggle } from '@barakah/ui';
import { PartnerBadge } from './partner-badge';

/** the brand panel beside the partner sign-in */
export function PartnerAside() {
  return (
    <aside className="auth-side partner-side">
      <div className="logo partner-logo">
        {}
        <img
          className="brand-logo"
          src="/brand/logo-white.png"
          alt="Barakah Suite"
          width={146}
          height={36}
        />
        <PartnerBadge />
      </div>
      <ThemeToggle className="auth-theme" />
      <div>
        <span className="auth-eyebrow">Barakah Partner Programme</span>
        <blockquote>
          Connect businesses. <b>Create value.</b> Grow together.
        </blockquote>
        <p className="auth-subcopy">
          Introduce Nigerian businesses to Barakah Suite and earn commission on every subscription
          they keep.
        </p>
        <ul className="auth-points">
          <li>
            <Icon name="handshake" />
            Your own referral links and QR codes
          </li>
          <li>
            <Icon name="banknote" />
            Commission on verified, paid subscriptions
          </li>
          <li>
            <Icon name="trending-up" />
            Grow your tier and your partner network
          </li>
        </ul>
      </div>
      <small>© 2026 Barakah Suite</small>
    </aside>
  );
}
