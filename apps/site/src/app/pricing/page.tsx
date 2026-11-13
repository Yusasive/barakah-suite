import { buttonClass, Icon } from '@barakah/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ContactArt, PricingArt } from '@/components/illustrations';
import { PageHero } from '@/components/page-hero';
import { loadPlans } from '@/lib/plans';
import { PricingView } from './pricing-view';

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'Simple monthly and yearly plans. Every plan starts with a 14-day free trial.',
};

const INCLUDED = [
  { icon: 'sparkles', title: '14-day free trial', text: 'Try everything before you pay.' },
  {
    icon: 'credit-card',
    title: 'No card to start',
    text: 'Add payment details only when you decide to stay.',
  },
  {
    icon: 'shield-check',
    title: 'Your data stays yours',
    text: 'Each business is kept apart from every other.',
  },
  {
    icon: 'life-buoy',
    title: 'Real people to help',
    text: 'Email support from a team in Nigeria.',
  },
];

const FAQS = [
  {
    q: 'Do I need a card to start the trial?',
    a: 'No. Create your business and use it for 14 days without giving any payment details.',
  },
  {
    q: 'Can I change plan later?',
    a: 'Yes. You can move up or down as your business changes, and your records stay exactly as they are.',
  },
  {
    q: 'What happens when the trial ends?',
    a: 'Choose a plan to carry on. If you do not, your records are kept so you can come back to them.',
  },
  {
    q: 'Is there a discount for paying yearly?',
    a: 'Yes. Switch the toggle above to Yearly to see what each plan saves you over twelve months.',
  },
  {
    q: 'Does Barakah Suite guarantee financing?',
    a: 'No. It helps you keep records that a finance provider can trust, but approval is always the provider’s decision.',
  },
];

export default async function Pricing() {
  const plans = await loadPlans();
  return (
    <>
      <PageHero
        kicker="Simple, honest pricing"
        title={
          <>
            Pricing that grows <em>with your business</em>
          </>
        }
        lead="Pick a plan, pay monthly or yearly, and start with 14 days free. Prices are in naira and come straight from the same plans the product bills from."
        art={<PricingArt />}
      />

      <section className="section">
        <div className="wrap">
          {plans === null ? (
            <div className="tile notice" role="status">
              <h2>Prices are not available right now</h2>
              <p>
                We could not load the current plans. Please try again in a moment, or{' '}
                <Link className="link" href="/contact">
                  ask us
                </Link>{' '}
                and we will send them to you.
              </p>
            </div>
          ) : plans.length === 0 ? (
            <div className="tile notice" role="status">
              <p>
                Plans are being set up.{' '}
                <Link className="link" href="/contact">
                  Ask us
                </Link>{' '}
                for current prices.
              </p>
            </div>
          ) : (
            <PricingView plans={plans} />
          )}
        </div>
      </section>

      <section className="section tint" aria-labelledby="included-heading">
        <div className="wrap">
          <div className="section-head">
            <span className="section-kicker">On every plan</span>
            <h2 id="included-heading">What you get, whichever you choose</h2>
          </div>
          <ul className="included-grid">
            {INCLUDED.map((x) => (
              <li className="included-item" key={x.title}>
                <span className="included-icon">
                  <Icon name={x.icon} />
                </span>
                <h3>{x.title}</h3>
                <p>{x.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section" aria-labelledby="faq-heading">
        <div className="wrap faq-wrap">
          <div className="section-head">
            <span className="section-kicker">Questions</span>
            <h2 id="faq-heading">Before you start</h2>
          </div>
          <div className="faq-list">
            {FAQS.map((f) => (
              <details className="faq-item" key={f.q}>
                <summary>
                  <span>{f.q}</span>
                  <Icon name="chevron-down" size="sm" />
                </summary>
                <p>{f.a}</p>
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
                <span>Multi-branch or high volume?</span>
              </span>
              <h2>Need a tailored plan or help getting started?</h2>
              <p>
                Tell us a little about your business and we will reply by email with custom pricing,
                migration help and team training options.
              </p>
              <Link className={buttonClass('primary')} href="/contact">
                Talk to our team
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
