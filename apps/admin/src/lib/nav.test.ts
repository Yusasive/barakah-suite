import { describe, expect, it } from 'vitest';
import { SECTIONS, sectionOf, showUpcoming, visibleSections } from './nav';

describe('the console sections', () => {
  it('has the sections the design shows, each once, and says which are built', () => {
    const keys = SECTIONS.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual([
      'overview',
      'companies',
      'requests',
      'professional-services',
      'plans',
      'finance',
      'analytics',
      'approvals',
      'kyc',
      'vendors',
      'funding',
      'zakah-remittances',
      'funding-terms',
      'partners',
      'referrals',
      'support',
      'broadcasts',
      'linked-accounts',
      'customers',
      'permissions',
      'monitoring',
      'staff-performance',
      'audit',
      'settings',
    ]);
    expect(SECTIONS.filter((s) => s.built).map((s) => s.key)).toEqual([
      'overview',
      'companies',
      'requests',
      'professional-services',
      'plans',
      'finance',
      'analytics',
      'approvals',
      'kyc',
      'vendors',
      'funding',
      'zakah-remittances',
      'funding-terms',
      'partners',
      'referrals',
      'support',
      'broadcasts',
      'linked-accounts',
      'customers',
      'permissions',
      'monitoring',
      'staff-performance',
      'audit',
      'settings',
    ]);
  });

  it('groups the sidebar as designed: the first five ungrouped, then Review, Partners and Operations', () => {
    expect(SECTIONS.slice(0, 5).every((s) => !s.group)).toBe(true);
    const groups = [...new Set(SECTIONS.map((s) => s.group).filter(Boolean))];
    expect(groups).toEqual(['Review', 'Partners', 'Operations']);
    // a group's sections sit together, so each heading appears once
    const seen = SECTIONS.map((s) => s.group ?? '');
    for (const g of groups) {
      const first = seen.indexOf(g!);
      const last = seen.lastIndexOf(g!);
      expect(seen.slice(first, last + 1).every((x) => x === g)).toBe(true);
    }
  });

  it('says in words what each section will do, so a placeholder is never an empty page', () => {
    for (const s of SECTIONS.filter((x) => !x.built)) {
      expect(s.summary.length, s.key).toBeGreaterThan(5);
      expect(s.will.length, s.key).toBeGreaterThan(0);
    }
  });

  it('finds a section by its key, and nothing for an unknown one', () => {
    expect(sectionOf('companies')?.label).toBe('Companies');
    expect(sectionOf('nope')).toBeUndefined();
  });

  it('hides sections that are not built in production, and shows them elsewhere unless told otherwise', () => {
    expect(showUpcoming(undefined, 'production')).toBe(false);
    expect(showUpcoming(undefined, 'development')).toBe(true);
    expect(showUpcoming('true', 'production')).toBe(true);
    expect(showUpcoming('false', 'development')).toBe(false);
    expect(visibleSections(false).every((s) => s.built)).toBe(true);
    expect(visibleSections(true)).toHaveLength(SECTIONS.length);
  });

  it('shows each staff member only the sections their role can open [SEC-08]', () => {
    const keys = visibleSections(true, ['kyc:review', 'vendors:manage']).map((s) => s.key);
    expect(keys).toEqual(['overview', 'kyc', 'vendors']);
    expect(visibleSections(true, undefined)).toHaveLength(SECTIONS.length);
    expect(SECTIONS.filter((s) => s.key !== 'overview').every((s) => s.permission)).toBe(true);
  });
});
