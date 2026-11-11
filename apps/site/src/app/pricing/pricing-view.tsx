'use client';
import { buttonClass, formatNaira } from '@barakah/ui';
import { useState } from 'react';
import { APP_URL } from '@/lib/config';
import { planPoints, type PublicPlan } from '@/lib/plans';

export function PricingView({ plans }: { plans: PublicPlan[] }) {
  const [period, setPeriod] = useState<'monthly' | 'yearly'>('monthly');
  return (
    <>
      <div className="segmented" role="group" aria-label="Billing period">
        <button
          type="button"
          aria-pressed={period === 'monthly'}
          onClick={() => setPeriod('monthly')}
        >
          Monthly
        </button>
        <button
          type="button"
          aria-pressed={period === 'yearly'}
          onClick={() => setPeriod('yearly')}
        >
          Yearly
        </button>
      </div>
      <div className="plans">
        {plans.map((p) => {
          const price = period === 'monthly' ? p.monthlyPrice : p.yearlyPrice;
          return (
            <article className="plan" key={p.key} aria-label={p.name}>
              <h2 style={{ margin: 0, fontSize: 'var(--text-lg)' }}>{p.name}</h2>
              {p.description && (
                <p className="muted" style={{ margin: 0 }}>
                  {p.description}
                </p>
              )}
              <div className="price">
                {formatNaira(price)} <small>{period === 'monthly' ? 'a month' : 'a year'}</small>
                {period === 'yearly' && BigInt(p.yearlySavings) > 0n && (
                  <div>
                    <small>You save {formatNaira(p.yearlySavings)} a year</small>
                  </div>
                )}
              </div>
              <ul>
                {planPoints(p).map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
              <a
                className={`${buttonClass('primary')} cta`}
                href={`${APP_URL}/signup?plan=${encodeURIComponent(p.key)}`}
              >
                Start free trial
              </a>
            </article>
          );
        })}
      </div>
    </>
  );
}
