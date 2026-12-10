import { Icon } from '@barakah/ui';
import type { Metadata } from 'next';
import { useTranslations } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { ContactArt } from '@/components/illustrations';
import { PageHero } from '@/components/page-hero';
import { EnquiryForm } from './enquiry-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('contact');
  return { title: t('metaTitle'), description: t('metaDescription') };
}

const CHIPS = [
  { key: 'reply', icon: 'clock' },
  { key: 'hours', icon: 'calendar' },
  { key: 'private', icon: 'lock' },
] as const;
const STEPS = ['review', 'response', 'explore'] as const;

export default function Contact() {
  const t = useTranslations('contact');
  return (
    <>
      <PageHero
        kicker={t('kicker')}
        title={t.rich('title', { em: (c) => <em>{c}</em> })}
        lead={t('lead')}
        art={<ContactArt />}
      >
        <ul className="hero-chips">
          {CHIPS.map((c) => (
            <li key={c.key}>
              <Icon name={c.icon} size="sm" />
              <span>{t(`chips.${c.key}`)}</span>
            </li>
          ))}
        </ul>
      </PageHero>
      <section className="section">
        <div className="wrap">
          <div className="contact-grid">
            <div>
              {}
              <div className="contact-prompt-banner">
                <div className="prompt-header">
                  <span className="prompt-icon-badge" aria-hidden="true">
                    <Icon name="sparkles" size="lg" />
                  </span>
                  <div>
                    <h2 className="prompt-title">{t('promptTitle')}</h2>
                    <p className="prompt-subtitle">{t('promptText')}</p>
                  </div>
                </div>
              </div>

              <div className="contact-form-card">
                <EnquiryForm />
              </div>
            </div>

            <aside className="contact-aside-card" aria-labelledby="what-next">
              <div className="aside-badge">
                <Icon name="check-check" size="sm" />
                <span>{t('nextBadge')}</span>
              </div>
              <h2 id="what-next" className="aside-title">
                {t('nextTitle')}
              </h2>
              <p className="aside-intro">{t('nextIntro')}</p>

              <div className="contact-steps">
                {STEPS.map((k, i) => (
                  <div className="contact-step-item" key={k}>
                    <div className="contact-step-number" aria-hidden="true">
                      {i + 1}
                    </div>
                    <div>
                      <h3 className="contact-step-heading">{t(`steps.${k}.title`)}</h3>
                      <p className="contact-step-text">{t(`steps.${k}.text`)}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="contact-trust-card">
                <div className="contact-trust-header">
                  <Icon name="lock" size="sm" />
                  <span>{t('trustTitle')}</span>
                </div>
                <p>{t('trustText')}</p>
              </div>

              <div className="contact-channels">
                <div className="channel-item">
                  <span className="channel-label">{t('directEmail')}</span>
                  <span className="channel-val">support@barakahsuite.com</span>
                </div>
                <div className="channel-item">
                  <span className="channel-label">{t('headquarters')}</span>
                  <span className="channel-val">{t('headquartersValue')}</span>
                </div>
                <div className="channel-item">
                  <span className="channel-label">{t('workingHours')}</span>
                  <span className="channel-val">{t('workingHoursValue')}</span>
                </div>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}
