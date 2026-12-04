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

const MODULE_LABEL: Record<string, string> = {
  accounting: 'Accounting',
  hr: 'HR',
  payroll: 'Payroll',
  inventory: 'Inventory',
  islamic: 'Zakah and halal finance',
  crm: 'CRM',
  assets: 'Fixed assets',
  projects: 'Projects',
  documents: 'Documents',
  funding: 'Readiness and funding',
  budgeting: 'Budgeting',
  qhse: 'QHSE',
};
/** On every plan, so not worth listing. */
const CORE = new Set(['dashboard', 'reports', 'org', 'billing']);

/** The bullet points on a plan card, from what the plan really includes. */
export function planPoints(p: Pick<PublicPlan, 'userLimit' | 'modules' | 'features'>): string[] {
  const mods = p.modules.filter((m) => !CORE.has(m)).map((m) => MODULE_LABEL[m] ?? m);
  const points = [
    p.userLimit === null
      ? 'Unlimited users'
      : `Up to ${p.userLimit} user${p.userLimit === 1 ? '' : 's'}`,
  ];
  if (mods.length)
    points.push(
      mods.length > 5
        ? `${mods.slice(0, 5).join(', ')} and ${mods.length - 5} more`
        : mods.join(', '),
    );
  if (p.features.multi_currency) points.push('Multi-currency');
  if (p.features.api_access) points.push('API access');
  if (p.features.priority_support) points.push('Priority support');
  if (p.features.custom_pricing) points.push('Custom organisation pricing available');
  return points;
}

/**
 * The live plans, straight from the same data the product bills from, so the page can never show a price the product does
 * not charge. Null when the API cannot be reached: the page then says so instead of showing nothing or a stale guess.
 */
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
