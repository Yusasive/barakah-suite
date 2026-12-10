import { buttonClass, Icon } from '@barakah/ui';
import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { ContactArt, PricingArt } from '@/components/illustrations';
import { PageHero } from '@/components/page-hero';
import { loadPlans } from '@/lib/plans';
import { PricingView } from './pricing-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('pricing');
  return { title: t('metaTitle'), description: t('metaDescription') };
}

const INCLUDED = [
  { key: 'trial', icon: 'sparkles' },
  { key: 'noCard', icon: 'credit-card' },
  { key: 'data', icon: 'shield-check' },
  { key: 'help', icon: 'life-buoy' },
] as const;

const FAQS = ['card', 'change', 'trialEnd', 'yearly', 'guarantee'] as const;

export default async function Pricing() {
  const plans = await loadPlans();
  const t = await getTranslations('pricing');
  const askLink = (c: ReactNode) => (
    <Link className="link" href="/contact">
      {c}
    </Link>
  );
  return (
    <>
      <PageHero
        kicker={t('kicker')}
        title={t.rich('title', { em: (c) => <em>{c}</em> })}
        lead={t('lead')}
        art={<PricingArt />}
      />

      <section className="section">
        <div className="wrap">
          {plans === null ? (
            <div className="tile notice" role="status">
              <h2>{t('unavailableTitle')}</h2>
              <p>{t.rich('unavailableText', { link: askLink })}</p>
            </div>
          ) : plans.length === 0 ? (
            <div className="tile notice" role="status">
              <p>{t.rich('settingUp', { link: askLink })}</p>
            </div>
          ) : (
            <PricingView plans={plans} />
          )}
        </div>
      </section>

      <section className="section tint" aria-labelledby="included-heading">
        <div className="wrap">
          <div className="section-head">
            <span className="section-kicker">{t('includedKicker')}</span>
            <h2 id="included-heading">{t('includedTitle')}</h2>
          </div>
          <ul className="included-grid">
            {INCLUDED.map((x) => (
              <li className="included-item" key={x.key}>
                <span className="included-icon">
                  <Icon name={x.icon} />
                </span>
                <h3>{t(`included.${x.key}.title`)}</h3>
                <p>{t(`included.${x.key}.text`)}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section" aria-labelledby="faq-heading">
        <div className="wrap faq-wrap">
          <div className="section-head">
            <span className="section-kicker">{t('faqKicker')}</span>
            <h2 id="faq-heading">{t('faqTitle')}</h2>
          </div>
          <div className="faq-list">
            {FAQS.map((f) => (
              <details className="faq-item" key={f}>
                <summary>
                  <span>{t(`faqs.${f}.q`)}</span>
                  <Icon name="chevron-down" size="sm" />
                </summary>
                <p>{t(`faqs.${f}.a`)}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="section tint">
        <div className="wrap">
          <div className="pricing-custom-banner">
            <div className="banner-art" aria-hidden="true">
              <ContactArt />
            </div>
            <div className="pricing-custom-content">
              <span className="pricing-custom-badge">
                <Icon name="briefcase" size="sm" />
                <span>{t('customBadge')}</span>
              </span>
              <h2>{t('customTitle')}</h2>
              <p>{t('customText')}</p>
              <Link className={buttonClass('primary')} href="/contact">
                {t('customCta')}
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
