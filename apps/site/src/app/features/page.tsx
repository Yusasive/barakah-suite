import { buttonClass, Icon } from '@barakah/ui';
import type { Metadata } from 'next';
import { useMessages, useTranslations } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  AccountingArt,
  BankingArt,
  ControlArt,
  CustomersArt,
  PeopleArt,
  StockArt,
} from '@/components/illustrations';
import { PageHero } from '@/components/page-hero';
import { AppLink } from '@/components/app-link';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('features');
  return { title: t('metaTitle'), description: t('metaDescription') };
}

type AreaKey =
  | 'accounting'
  | 'banking'
  | 'operations'
  | 'people'
  | 'customers'
  | 'islamic'
  | 'control';

const AREAS: Array<{ id: AreaKey; icon: string; art: (alt: string) => ReactNode }> = [
  {
    id: 'accounting',
    icon: 'receipt',
    art: (alt) => (
      <img
        src="/images/feature-accounting.jpg"
        alt={alt}
        width={1024}
        height={1024}
        loading="lazy"
      />
    ),
  },
  { id: 'banking', icon: 'landmark', art: () => <BankingArt /> },
  { id: 'operations', icon: 'truck', art: () => <StockArt /> },
  { id: 'people', icon: 'users', art: () => <PeopleArt /> },
  { id: 'customers', icon: 'handshake', art: () => <CustomersArt /> },
  {
    id: 'islamic',
    icon: 'moon',
    art: (alt) => (
      <img
        src="/images/feature-ethical-finance.jpg"
        alt={alt}
        width={1024}
        height={1024}
        loading="lazy"
      />
    ),
  },
  { id: 'control', icon: 'lock', art: () => <ControlArt /> },
];

export default function Features() {
  const t = useTranslations('features');
  const tc = useTranslations('common');
  // the lists and the optional picture text are read from the messages, already in the reader's language
  const areas = useMessages().features.areas;
  const area = (id: AreaKey) => {
    const a = areas[id];
    return {
      label: t(`areas.${id}.label`),
      title: t(`areas.${id}.title`),
      text: t(`areas.${id}.text`),
      points: Object.values(a.points),
      alt: 'imageAlt' in a ? a.imageAlt : '',
    };
  };
  return (
    <>
      <PageHero
        kicker={t('kicker')}
        title={t.rich('title', { em: (c) => <em>{c}</em> })}
        lead={t('lead')}
        art={<AccountingArt />}
      >
        <div className="cta">
          <AppLink className={buttonClass('accent')} path="/signup">
            {tc('startYourTrial')}
          </AppLink>
          <Link className={buttonClass('light')} href="/contact">
            {tc('askDemo')}
          </Link>
        </div>
      </PageHero>

      <nav className="jump-nav" aria-label={tc('onThisPage')}>
        <div className="wrap">
          <ul>
            {AREAS.map((a) => (
              <li key={a.id}>
                <a href={`#${a.id}`}>
                  <Icon name={a.icon} size="sm" />
                  <span>{area(a.id).label}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </nav>

      <section className="section">
        <div className="wrap feature-rows">
          {AREAS.map((a, i) => {
            const c = area(a.id);
            return (
              <div className="feature-row" data-flip={i % 2 === 1} key={a.id} id={a.id}>
                <div className="feature-art">{a.art(c.alt)}</div>
                <div className="feature-copy">
                  <span className="feature-label">
                    <Icon name={a.icon} size="sm" />
                    <span>{c.label}</span>
                  </span>
                  <h2>{c.title}</h2>
                  <p>{c.text}</p>
                  <ul className="check-list">
                    {c.points.map((pt) => (
                      <li key={pt}>
                        <Icon name="circle-check" size="sm" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="section tint">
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
