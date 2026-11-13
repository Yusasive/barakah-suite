import { buttonClass, Icon } from '@barakah/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { loadPlans } from '@/lib/plans';
import { PricingView } from './pricing-view';

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'Simple monthly and yearly plans. Every plan starts with a 14-day free trial.',
};

export default async function Pricing() {
  const plans = await loadPlans();
  return (
    <section className="section">
      <div className="wrap">
        <h1 style={{ fontSize: 'var(--text-3xl)', margin: '0 0 var(--s-2)' }}>Pricing</h1>
        
        {plans === null ? (
          <div className="tile" role="status">
            <h2 style={{ marginTop: 0 }}>Prices are not available right now</h2>
            <p>
              We could not load the current plans. Please try again in a moment, or{' '}
              <Link className="link" href="/contact">
                ask us
              </Link>{' '}
              and we will send them to you.
            </p>
          </div>
        ) : plans.length === 0 ? (
          <div className="tile" role="status">
            <p>
              Plans are being set up.{' '}
              <Link className="link" href="/contact">
                Ask us
              </Link>{' '}
              for current prices.
            </p>
          </div>
        ) : (
          <>
            <PricingView plans={plans} />
            <div className="pricing-custom-banner">
              <div className="pricing-custom-content">
                <span className="pricing-custom-badge">
                  <Icon name="briefcase" size="sm" />
                  <span>Multi-branch or High Volume?</span>
                </span>
                <h2>Need a tailored plan or enterprise onboarding?</h2>
                <p>
                  Tell us a little about your business scale and we will reply by email with custom
                  pricing, migration assistance, and team training options.
                </p>
              </div>
              <div className="pricing-custom-action">
                <Link className={buttonClass('primary')} href="/contact">
                  Talk to our team
                </Link>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
