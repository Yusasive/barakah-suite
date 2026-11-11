import Link from 'next/link';
import { APP_URL } from '@/lib/config';

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="cols">
          <div>
            <h2>Barakah Suite</h2>
            <p>Run your business. Build financial credibility. Access ethical finance.</p>
          </div>
          <div>
            <h2>Explore</h2>
            <ul>
              <li>
                <Link href="/features">What it does</Link>
              </li>
              <li>
                <Link href="/pricing">Pricing</Link>
              </li>
              <li>
                <Link href="/contact">Contact and demo</Link>
              </li>
            </ul>
          </div>
          <div>
            <h2>Your account</h2>
            <ul>
              <li>
                <a href={`${APP_URL}/login`}>Log in</a>
              </li>
              <li>
                <a href={`${APP_URL}/signup`}>Start your free trial</a>
              </li>
            </ul>
          </div>
        </div>
        <small>© {new Date().getFullYear()} MTECH Noble Hub International Ltd.</small>
      </div>
    </footer>
  );
}
