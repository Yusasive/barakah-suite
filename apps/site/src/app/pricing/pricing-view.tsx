'use client';
import { buttonClass, formatNaira, Icon } from '@barakah/ui';
import { useState } from 'react';
import { APP_URL } from '@/lib/config';
import { planPoints, type PublicPlan } from '@/lib/plans';

const TIER: Record<string, { title: string; blurb: string }> = {
  free: { title: 'Free', blurb: 'Essential bookkeeping for a solo business getting started.' },
  starter: { title: 'Starter', blurb: 'For a small business getting its books in order.' },
  growth: { title: 'Growth', blurb: 'For a business with a team and more to keep track of.' },
  enterprise: { title: 'Enterprise', blurb: 'For a larger team with more users and needs.' },
  foundation: { title: 'Foundations', blurb: 'For zakah, waqf and charity bodies.' },
};

export function PricingView({ plans }: { plans: PublicPlan[] }) {
  const [period, setPeriod] = useState<'monthly' | 'yearly'>('monthly');
  /** Plans grouped by tier, in the order the API lists them, so ten plans read as a few clear choices. */
  const groups: Array<{ tier: string; plans: PublicPlan[] }> = [];
  for (const p of plans) {
    const g = groups.find((x) => x.tier === p.tier);
    if (g) g.plans.push(p);
    else groups.push({ tier: p.tier, plans: [p] });
  }
  return (
    <>
      <div className="segmented-row">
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
        <span className="segmented-hint">Pay yearly and save</span>
      </div>
      {groups.map((g) => (
        <div className="plan-group" key={g.tier}>
          <div className="plan-group-head">
            <h2>{TIER[g.tier]?.title ?? g.tier}</h2>
            {TIER[g.tier] && <p>{TIER[g.tier]!.blurb}</p>}
          </div>
          <div className="plans">
            {g.plans.map((p) => {
              const price = period === 'monthly' ? p.monthlyPrice : p.yearlyPrice;
              return (
                <article className="plan" key={p.key} aria-label={p.name}>
                  <h2>{p.name}</h2>
                  {p.description && <p className="plan-desc">{p.description}</p>}
                  <div className="price">
                    {BigInt(price) === 0n ? (
                      <>
                        Free <small>forever</small>
                      </>
                    ) : (
                      <>
                        {formatNaira(price)}{' '}
                        <small>{period === 'monthly' ? 'a month' : 'a year'}</small>
                      </>
                    )}
                    {period === 'yearly' && BigInt(p.yearlySavings) > 0n && (
                      <div>
                        <small className="plan-save">
                          You save {formatNaira(p.yearlySavings)} a year
                        </small>
                      </div>
                    )}
                  </div>
                  <ul className="plan-points">
                    {planPoints(p).map((x) => (
                      <li key={x}>
                        <Icon name="circle-check" size="sm" />
                        <span>{x}</span>
                      </li>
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
        </div>
      ))}
    </>
  );
}
