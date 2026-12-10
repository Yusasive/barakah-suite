import { buttonClass, Icon } from '@barakah/ui';
import { useMessages, useTranslations } from 'next-intl';
import Link from 'next/link';
import { DashboardMockup } from '@/components/dashboard-mockup';

import { AppLink } from '@/components/app-link';

const PILLARS = [
  { key: 'run', image: '/images/feature-accounting.jpg' },
  { key: 'credibility', image: '/images/feature-credibility.jpg' },
  { key: 'finance', image: '/images/feature-ethical-finance.jpg' },
] as const;

const STEPS = [
  { key: 'start', number: '01', icon: 'sparkles' },
  { key: 'record', number: '02', icon: 'receipt' },
  { key: 'control', number: '03', icon: 'shield-check' },
  { key: 'use', number: '04', icon: 'trending-up' },
] as const;

const METRICS = ['ethical', 'realtime', 'isolation', 'trial'] as const;
const PERKS = ['trial', 'noCard', 'setup'] as const;
const AUDIENCES = ['msme', 'lenders', 'agencies'] as const;

export default function Home() {
  const t = useTranslations('home');
  const tc = useTranslations('common');
  const audiences = useMessages().home.audiences;
  return (
    <>
      {}
      <section className="hero">
        <div className="wrap">
          <div className="hero-centered">
            <span className="hero-eyebrow">
              <span className="eyebrow-dot" aria-hidden="true" />
              {t('eyebrow')}
            </span>
            <h1>{t.rich('title', { em: (c) => <em>{c}</em> })}</h1>
            <p className="hero-lead">{t('lead')}</p>
            <div className="cta">
              <AppLink className={buttonClass('accent')} path="/signup">
                {tc('startYourTrial')}
              </AppLink>
              <Link className={buttonClass('light')} href="/contact">
                {tc('askDemo')}
              </Link>
            </div>
            <div className="hero-perks">
              {PERKS.map((p) => (
                <span className="hero-perk-item" key={p}>
                  <Icon name="check" size="sm" />
                  {t(`perks.${p}`)}
                </span>
              ))}
            </div>
          </div>

          {}
          {}
          <div className="hero-showcase" aria-hidden="true" inert>
            <DashboardMockup />
          </div>
        </div>
      </section>

      {}
      <section className="trust-bar" aria-label={t('highlights')}>
        <div className="wrap">
          <div className="trust-grid">
            {METRICS.map((m) => (
              <div className="trust-metric" key={m}>
                <span className="metric-val">{t(`metrics.${m}.value`)}</span>
                <span className="metric-lbl">{t(`metrics.${m}.label`)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {}
      <section className="section">
        <div className="wrap">
          <div style={{ textAlign: 'center', maxWidth: 720, margin: '0 auto var(--s-6)' }}>
            <h2>{t('pillarsTitle')}</h2>
          </div>
          <div className="grid">
            {PILLARS.map((p) => (
              <article className="pillar-card" key={p.key}>
                <div className="pillar-thumb">
                  <img
                    src={p.image}
                    alt={t(`pillars.${p.key}.imageAlt`)}
                    width={400}
                    height={220}
                    loading="lazy"
                  />
                </div>
                <div className="pillar-body">
                  <span className="pillar-category">{t(`pillars.${p.key}.category`)}</span>
                  <h3>{t(`pillars.${p.key}.title`)}</h3>
                  <p>{t(`pillars.${p.key}.text`)}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {}
      <section className="section tint">
        <div className="wrap">
          <div style={{ textAlign: 'center', maxWidth: 720, margin: '0 auto' }}>
            <span className="section-kicker">{t('stepsKicker')}</span>
            <h2>{t('stepsTitle')}</h2>
          </div>

          <div className="steps-container">
            <div className="steps-track" aria-hidden="true" />
            <ol className="steps-list">
              {STEPS.map((s) => (
                <li className="step-card" key={s.number}>
                  <div className="step-card-header">
                    <span className="step-number">{s.number}</span>
                    <span className="step-icon-badge">
                      <Icon name={s.icon} size="sm" />
                    </span>
                  </div>
                  <h3>{t(`steps.${s.key}.title`)}</h3>
                  <p>{t(`steps.${s.key}.text`)}</p>
                  <span className="step-footer-tag">
                    <Icon name="circle-check" size="sm" />
                    <span>{t(`steps.${s.key}.tag`)}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {}
      <section className="section">
        <div className="wrap">
          <h2>{t('audienceTitle')}</h2>
          <div className="audience-grid">
            {AUDIENCES.map((a) => (
              <div className="audience-card" key={a}>
                <span className="audience-badge">{t(`audiences.${a}.badge`)}</span>
                <h3>{t(`audiences.${a}.title`)}</h3>
                <p>{t(`audiences.${a}.text`)}</p>
                <ul className="audience-list">
                  {Object.values(audiences[a].points).map((pt) => (
                    <li key={pt}>
                      <Icon name="circle-check" size="sm" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {}
      <section className="section">
        <div className="wrap">
          <div className="cta-banner">
            <h2>{t('ctaTitle')}</h2>
            <p>{t('ctaText')}</p>
            <div className="cta-buttons">
              <AppLink className={buttonClass('accent')} path="/signup">
                {tc('startYourTrial')}
              </AppLink>
              <Link className={buttonClass('light')} href="/pricing">
                {tc('seePricing')}
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
