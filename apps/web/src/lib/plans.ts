import type { Plan } from './types';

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
/** Always present on every plan, so not worth listing. */
const CORE = new Set(['dashboard', 'reports', 'org', 'billing']);

/** The bullet points on a plan card, from what the plan really includes. */
export function planPoints(p: Pick<Plan, 'userLimit' | 'modules' | 'features'>): string[] {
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

export type Direction = 'current' | 'upgrade' | 'downgrade' | 'period' | 'choose';

/** What choosing this plan means for the person's subscription. Mirrors how the API decides, so the button says the right thing. */
export function directionFor(
  current: {
    key: string;
    period: 'monthly' | 'yearly';
    paying: boolean;
    monthlyPrice: bigint;
  } | null,
  target: Pick<Plan, 'key' | 'monthlyPrice'>,
  period: 'monthly' | 'yearly',
): Direction {
  if (!current || !current.paying) return 'choose';
  if (current.key === target.key) return current.period === period ? 'current' : 'period';
  const t = BigInt(target.monthlyPrice);
  return t > current.monthlyPrice ? 'upgrade' : t < current.monthlyPrice ? 'downgrade' : 'period';
}
export const directionLabel: Record<Direction, string> = {
  current: 'Current plan',
  upgrade: 'Upgrade',
  downgrade: 'Downgrade at renewal',
  period: 'Switch billing period',
  choose: 'Choose plan',
};
