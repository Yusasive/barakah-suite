import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { AppLink } from '@/components/app-link';

const PRODUCT = [
  { href: '/features#accounting', key: 'accounting' },
  { href: '/features#banking', key: 'banking' },
  { href: '/features#operations', key: 'operations' },
  { href: '/features#islamic', key: 'islamic' },
  { href: '/pricing', key: 'pricing' },
] as const;

export function SiteFooter() {
  const t = useTranslations('footer');
  const tc = useTranslations('common');
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-grid">
          <div className="footer-brand">
            <Link className="footer-logo" href="/" aria-label={tc('homeLabel')}>
              <img src="/brand/logo-white.png" alt="" width={146} height={36} />
            </Link>
            <p>{t('about')}</p>
            <AppLink className="footer-cta" path="/signup">
              {tc('startYourTrial')}
            </AppLink>
          </div>

          <nav aria-labelledby="footer-product">
            <h2 id="footer-product">{t('product')}</h2>
            <ul className="footer-links">
              {PRODUCT.map((l) => (
                <li key={l.href}>
                  <Link href={l.href}>{t(`productLinks.${l.key}`)}</Link>
                </li>
              ))}
            </ul>
          </nav>

          <nav aria-labelledby="footer-company">
            <h2 id="footer-company">{t('company')}</h2>
            <ul className="footer-links">
              <li>
                <Link href="/features">{t('features')}</Link>
              </li>
              <li>
                <Link href="/contact">{t('contact')}</Link>
              </li>
              <li>
                <Link href="/developers">{t('developers')}</Link>
              </li>
              <li>
                <Link href="/funding-terms">{t('fundingTerms')}</Link>
              </li>
              <li>
                <AppLink path="/login">{tc('logIn')}</AppLink>
              </li>
              <li>
                <AppLink path="/signup">{tc('startTrial')}</AppLink>
              </li>
            </ul>
          </nav>

          <div>
            <h2>{t('getInTouch')}</h2>
            <ul className="footer-links footer-contact">
              <li>
                <span className="footer-label">{t('email')}</span>
                <a href="mailto:support@barakahsuite.com">support@barakahsuite.com</a>
              </li>
              <li>
                <span className="footer-label">{t('phone')}</span>
                <a href="tel:+2348063890629">+234 806 389 0629</a>
              </li>
              <li>
                <span className="footer-label">{t('office')}</span>
                <address>19A Guda Abdullahi Road, Farm Center, Kano, Nigeria</address>
              </li>
            </ul>
          </div>
        </div>

        <div className="footer-bottom">
          <small>{t('rights', { year: new Date().getFullYear() })}</small>
          <small>{t('builtFor')}</small>
          <small>{t('noGuarantee')}</small>
        </div>
      </div>
    </footer>
  );
}
