import { API_URL } from './config';

export interface PublicPlan {
  key: string;
  name: string;
  tier: string;
  description: string | null;
  userLimit: number | null;
  modules: string[];
  features: {
    multi_currency?: boolean;
    api_access?: boolean;
    priority_support?: boolean;
    custom_pricing?: boolean;
  };
  monthlyPrice: string;
  yearlyPrice: string;
  yearlySavings: string;
}

const CORE = new Set(['dashboard', 'reports', 'org', 'billing']);

/**
 * the 'pricing' translator (useTranslations('pricing')), loosened: module keys come from the API at run time,
 * so they cannot be checked at compile time; t.has guards them instead
 */
export interface PricingT {
  (key: string, values?: Record<string, string | number>): string;
  has(key: string): boolean;
}

export function planPoints(
  p: Pick<PublicPlan, 'userLimit' | 'modules' | 'features'>,
  t: PricingT,
): string[] {
  const mods = p.modules
    .filter((m) => !CORE.has(m))
    .map((m) => (t.has(`modules.${m}`) ? t(`modules.${m}`) : m));
  const points = [
    p.userLimit === null
      ? t('points.unlimitedUsers')
      : t('points.upToUsers', { count: p.userLimit }),
  ];
  if (mods.length)
    points.push(
      mods.length > 5
        ? t('points.andMore', { list: mods.slice(0, 5).join(', '), count: mods.length - 5 })
        : mods.join(', '),
    );
  if (p.features.multi_currency) points.push(t('points.multiCurrency'));
  if (p.features.api_access) points.push(t('points.api'));
  if (p.features.priority_support) points.push(t('points.prioritySupport'));
  if (p.features.custom_pricing) points.push(t('points.customPricing'));
  return points;
}

export async function loadPlans(): Promise<PublicPlan[] | null> {
  try {
    const res = await fetch(`${process.env.API_URL ?? API_URL}/billing/plans`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { plans: PublicPlan[] };
    return Array.isArray(body.plans) ? body.plans : null;
  } catch {
    return null;
  }
}
