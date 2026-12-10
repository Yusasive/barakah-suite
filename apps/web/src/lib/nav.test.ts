import { describe, expect, it } from 'vitest';
import { visibleNav, type NavItem } from './nav';

const labels = (entries: ReturnType<typeof visibleNav>) => entries.map((e) => e.label);
const items = (entries: ReturnType<typeof visibleNav>) =>
  entries.filter((e): e is NavItem => !('group' in e));

const GROWTH = new Set([
  'dashboard',
  'reports',
  'org',
  'billing',
  'accounting',
  'hr',
  'payroll',
  'inventory',
  'islamic',
  'crm',
  'assets',
  'projects',
  'documents',
  'funding',
]);
const ZAKAH_WAQF = new Set([
  'dashboard',
  'reports',
  'org',
  'billing',
  'accounting',
  'hr',
  'payroll',
  'islamic',
  'projects',
  'funding',
  'foundation',
]);
const everything = () => true;

describe('navigation by plan', () => {
  it('gives a business the business menu', () => {
    const nav = labels(visibleNav(everything, (m) => GROWTH.has(m)));
    expect(nav).toContain('Accounting');
    expect(nav).toContain('Inventory');
    expect(nav).not.toContain('Donors');
  });

  it('gives a charity on the Zakah & Waqf plan its own menu', () => {
    const nav = labels(visibleNav(everything, (m) => ZAKAH_WAQF.has(m)));
    for (const l of [
      'Donations received',
      'Donors',
      'Beneficiaries',
      'Disbursements',
      'Zakah fund',
      'Waqf fund',
      'Allocation and distribution',
      'Projects and programmes',
      'HR',
      'Payroll',
      'Halal Finance',
      'Reports',
      'Accreditation and listing',
      'Finance and accounts',
    ])
      expect(nav).toContain(l);
    for (const l of ['Inventory', 'CRM', 'Fixed assets', 'Procurement', 'QHSE'])
      expect(nav).not.toContain(l);
  });

  it('hides charity screens a role may not see, and the group labels left empty', () => {
    const can = (p: string) => !p.startsWith('islamic:donation');
    const nav = visibleNav(can, (m) => ZAKAH_WAQF.has(m));
    expect(labels(nav)).not.toContain('Donors');
    expect(labels(nav)).not.toContain('Giving');
    expect(items(nav).every((i) => i.permission === '' || can(i.permission))).toBe(true);
  });
});

describe('menu translations', () => {
  it('every menu label has a message in both languages', async () => {
    const { NAV, FOUNDATION_NAV, navKey } = await import('./nav');
    const en = (await import('@/i18n/messages/en.json')).default.nav as Record<string, string>;
    const ha = (await import('@/i18n/messages/ha.json')).default.nav as Record<string, string>;
    const labels = [...new Set([...NAV, ...FOUNDATION_NAV].map((e) => e.label))];
    expect(labels.filter((l) => en[navKey(l)] !== l)).toEqual([]);
    expect(labels.filter((l) => !ha[navKey(l)])).toEqual([]);
  });
});
