import { buttonClass } from '@barakah/ui';
import Link from 'next/link';
import { NotFoundArt } from '@/components/illustrations';

export default function NotFound() {
  return (
    <section className="section not-found">
      <div className="wrap not-found-grid">
        <div className="not-found-art">
          <NotFoundArt />
        </div>
        <div>
          <span className="section-kicker">Error 404</span>
          <h1>That page was not found</h1>
          <p className="lead">
            It may have moved, or the link may be mistyped. These are good places to start again.
          </p>
          <div className="cta-row">
            <Link className={buttonClass('primary')} href="/">
              Go to the home page
            </Link>
            <Link className={buttonClass('secondary')} href="/features">
              See what it does
            </Link>
            <Link className={buttonClass('secondary')} href="/contact">
              Contact us
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
