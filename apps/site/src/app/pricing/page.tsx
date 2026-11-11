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
        <p className="lead">
          Every plan starts with a 14-day free trial. Prices are in naira and are shown as the
          product will bill them.
        </p>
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
          <PricingView plans={plans} />
        )}
      </div>
    </section>
  );
}
