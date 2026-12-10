'use client';
import { buttonClass, formatNaira, Icon } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AppLink } from '@/components/app-link';
import { planPoints, type PricingT, type PublicPlan } from '@/lib/plans';

const TIERS = ['free', 'starter', 'growth', 'enterprise', 'foundation'] as const;
type Tier = (typeof TIERS)[number];
const isTier = (v: string): v is Tier => (TIERS as readonly string[]).includes(v);

export function PricingView({ plans }: { plans: PublicPlan[] }) {
  const t = useTranslations('pricing');
  const tc = useTranslations('common');
  const [period, setPeriod] = useState<'monthly' | 'yearly'>('monthly');

  const groups: Array<{ tier: string; plans: PublicPlan[] }> = [];
  for (const p of plans) {
    const g = groups.find((x) => x.tier === p.tier);
    if (g) g.plans.push(p);
    else groups.push({ tier: p.tier, plans: [p] });
  }
  return (
    <>
      <div className="segmented-row">
        <div className="segmented" role="group" aria-label={t('period')}>
          <button
            type="button"
            aria-pressed={period === 'monthly'}
            onClick={() => setPeriod('monthly')}
          >
            {t('monthly')}
          </button>
          <button
            type="button"
            aria-pressed={period === 'yearly'}
            onClick={() => setPeriod('yearly')}
          >
            {t('yearly')}
          </button>
        </div>
        <span className="segmented-hint">{t('saveHint')}</span>
      </div>
      {groups.map((g) => (
        <div className="plan-group" key={g.tier}>
          <div className="plan-group-head">
            <h2>{isTier(g.tier) ? t(`tiers.${g.tier}.title`) : g.tier}</h2>
            {isTier(g.tier) && <p>{t(`tiers.${g.tier}.blurb`)}</p>}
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
                      t.rich('free', { small: (c) => <small>{c}</small> })
                    ) : (
                      <>
                        {formatNaira(price)}{' '}
                        <small>{period === 'monthly' ? t('perMonth') : t('perYear')}</small>
                      </>
                    )}
                    {period === 'yearly' && BigInt(p.yearlySavings) > 0n && (
                      <div>
                        <small className="plan-save">
                          {t('youSave', { amount: formatNaira(p.yearlySavings) })}
                        </small>
                      </div>
                    )}
                  </div>
                  <ul className="plan-points">
                    {planPoints(p, t as unknown as PricingT).map((x) => (
                      <li key={x}>
                        <Icon name="circle-check" size="sm" />
                        <span>{x}</span>
                      </li>
                    ))}
                  </ul>
                  <AppLink
                    className={`${buttonClass('primary')} cta`}
                    path={`/signup?plan=${encodeURIComponent(p.key)}`}
                  >
                    {tc('startTrial')}
                  </AppLink>
                </article>
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}
