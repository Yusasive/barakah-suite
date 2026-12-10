import Link from 'next/link';
import { APP_URL } from '@/lib/config';

const PRODUCT = [
  { href: '/features#accounting', label: 'Accounting & Invoices' },
  { href: '/features#banking', label: 'Cash & Bank Match' },
  { href: '/features#operations', label: 'Stock & Delivery' },
  { href: '/features#islamic', label: 'Zakah & Halal Finance' },
  { href: '/pricing', label: 'Plans & Pricing' },
];

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-grid">
          <div className="footer-brand">
            <Link className="footer-logo" href="/" aria-label="Barakah Suite home">
              <img src="/brand/logo-white.png" alt="" width={146} height={36} />
            </Link>
            <p>
              The ethical finance engine and modern management ecosystem for Nigerian MSMEs.
              Bookkeeping, inventory, payroll, and halal financing in one trusted platform.
            </p>
            <a className="footer-cta" href={`${APP_URL}/signup`}>
              Start your free trial
            </a>
          </div>

          <nav aria-labelledby="footer-product">
            <h2 id="footer-product">Product</h2>
            <ul className="footer-links">
              {PRODUCT.map((l) => (
                <li key={l.href}>
                  <Link href={l.href}>{l.label}</Link>
                </li>
              ))}
            </ul>
          </nav>

          <nav aria-labelledby="footer-company">
            <h2 id="footer-company">Company & Support</h2>
            <ul className="footer-links">
              <li>
                <Link href="/features">What it does</Link>
              </li>
              <li>
                <Link href="/contact">Contact and demo</Link>
              </li>
              <li>
                <Link href="/developers">API for developers</Link>
              </li>
              <li>
                <Link href="/funding-terms">Funding terms</Link>
              </li>
              <li>
                <a href={`${APP_URL}/login`}>Log in</a>
              </li>
              <li>
                <a href={`${APP_URL}/signup`}>Start free trial</a>
              </li>
            </ul>
          </nav>

          <div>
            <h2>Get in touch</h2>
            <ul className="footer-links footer-contact">
              <li>
                <span className="footer-label">E-mail</span>
                <a href="mailto:support@barakahsuite.com">support@barakahsuite.com</a>
              </li>
              <li>
                <span className="footer-label">Phone</span>
                <a href="tel:+2348063890629">+234 806 389 0629</a>
              </li>
              <li>
                <span className="footer-label">Office</span>
                <address>19A Guda Abdullahi Road, Farm Center, Kano, Nigeria</address>
              </li>
            </ul>
          </div>
        </div>

        <div className="footer-bottom">
          <small>© {new Date().getFullYear()} Barakah Suite. All rights reserved.</small>
          <small>Built for Nigerian small and medium businesses.</small>
          <small>Barakah Suite does not guarantee financing.</small>
        </div>
      </div>
    </footer>
  );
}
