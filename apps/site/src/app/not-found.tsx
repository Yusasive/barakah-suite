import { buttonClass } from '@barakah/ui';
import Link from 'next/link';

export default function NotFound() {
  return (
    <section className="section">
      <div className="wrap">
        <h1>That page was not found</h1>
        <p className="lead">It may have moved. Try the home page.</p>
        <Link className={buttonClass('primary')} href="/">
          Go to the home page
        </Link>
      </div>
    </section>
  );
}
