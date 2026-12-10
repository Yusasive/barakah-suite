import { buttonClass } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { NotFoundArt } from '@/components/illustrations';

export default function NotFound() {
  const t = useTranslations('notFound');
  return (
    <section className="section not-found">
      <div className="wrap not-found-grid">
        <div className="not-found-art">
          <NotFoundArt />
        </div>
        <div>
          <span className="section-kicker">{t('kicker')}</span>
          <h1>{t('title')}</h1>
          <p className="lead">{t('lead')}</p>
          <div className="cta-row">
            <Link className={buttonClass('primary')} href="/">
              {t('home')}
            </Link>
            <Link className={buttonClass('secondary')} href="/features">
              {t('features')}
            </Link>
            <Link className={buttonClass('secondary')} href="/contact">
              {t('contact')}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
