import { LogoMark } from '@barakah/ui';
import Link from 'next/link';
import { APP_URL } from '@/lib/config';

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="cols">
          <div className="footer-brand-col">
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 10,
                marginBottom: 12,
                color: '#fff',
                fontWeight: 600,
                fontSize: 'var(--text-lg)',
              }}
            >
              <span style={{ width: 32, height: 32, display: 'inline-block' }}>
                <LogoMark id="ft" />
              </span>
              <span>Barakah Suite</span>
            </div>
            <p style={{ color: 'var(--green-300)', fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>
              The ethical finance engine and modern management ecosystem for Nigerian MSMEs.
              Bookkeeping, inventory, payroll, and halal financing in one trusted platform.
            </p>
          </div>
          <div>
            <h2>Product</h2>
            <ul>
              <li>
                <Link href="/features#accounting">Accounting & Invoices</Link>
              </li>
              <li>
                <Link href="/features#banking">Cash & Bank Match</Link>
              </li>
              <li>
                <Link href="/features#operations">Stock & Delivery</Link>
              </li>
              <li>
                <Link href="/features#islamic">Zakah & Halal Finance</Link>
              </li>
              <li>
                <Link href="/pricing">Plans & Pricing</Link>
              </li>
            </ul>
          </div>
          <div>
            <h2>Company & Support</h2>
            <ul>
              <li>
                <Link href="/features">What it does</Link>
              </li>
              <li>
                <Link href="/contact">Contact and demo</Link>
              </li>
              <li>
                <a href={`${APP_URL}/login`}>Log in</a>
              </li>
              <li>
                <a href={`${APP_URL}/signup`}>Start free trial</a>
              </li>
            </ul>
          </div>
        </div>
        <div
          style={{
            borderTop: '1px solid rgba(255, 255, 255, 0.1)',
            marginTop: 'var(--s-6)',
            paddingTop: 'var(--s-4)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 'var(--s-3)',
          }}
        >
          <small style={{ margin: 0, color: 'var(--green-300)' }}>
            © {new Date().getFullYear()} Barakah Suite. All rights reserved.
          </small>
          <small style={{ margin: 0, color: 'var(--green-300)' }}>
            Built for Nigerian small and medium businesses.
          </small>
          <small style={{ margin: 0, color: 'var(--green-300)' }}>
            Barakah Suite does not guarantee financing.
          </small>
        </div>
      </div>
    </footer>
  );
}
