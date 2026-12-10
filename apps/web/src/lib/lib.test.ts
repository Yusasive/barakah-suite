import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import {
  blankLine,
  bpToPercent,
  checkLine,
  lagosToday,
  percentToBp,
  previewTotals,
  showDate,
} from './invoice-form';
import { messageFor, passwordProblems, referenceFor } from './messages';
import { isCurrent, type NavItem, visibleNav } from './nav';
import { setDisplayLocale } from './display-locale';
import { safeNext } from './safe-next';

describe('safeNext: where login may send you afterwards', () => {
  it('allows paths inside the app and refuses everything else', () => {
    expect(safeNext('/accounting/invoices?status=paid')).toBe('/accounting/invoices?status=paid');
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      'accounting',
      '',
      null,
      undefined,
      '/a\r\nSet-Cookie: x=1',
    ])
      expect(safeNext(bad), String(bad)).toBe('/dashboard');
  });
});

describe('the sidebar shows only what a person may use', () => {
  // a business with every module; 'foundation' is the charity workspace, tested in nav.test.ts
  const business = (m: string) => m !== 'foundation';
  const full = visibleNav(() => true, business).filter((e): e is NavItem => !('group' in e));
  it('shows everything to someone who has everything', () => {
    expect(full.map((e) => e.label)).toEqual([
      'Dashboard',
      'Accounting',
      'Banking',
      'Inventory',
      'HR',
      'Payroll',
      'CRM',
      'Fixed assets',
      'Projects',
      'Approvals',
      'Halal Finance',
      'Procurement',
      'Budgeting',
      'Documents',
      'QHSE',
      'Reports Hub',
      'Support',
      'Organization',
      'Plan and billing',
    ]);
  });
  it('hides a module the plan does not include, even from the owner', () => {
    const items = visibleNav(
      () => true,
      (m) => business(m) && m !== 'accounting',
    ).filter((e): e is NavItem => !('group' in e));
    expect(items.map((e) => e.label)).toEqual([
      'Dashboard',
      'Inventory',
      'HR',
      'Payroll',
      'CRM',
      'Fixed assets',
      'Projects',
      'Approvals',
      'Halal Finance',
      'Procurement',
      'Budgeting',
      'Documents',
      'QHSE',
      'Reports Hub',
      'Support',
      'Organization',
      'Plan and billing',
    ]);
  });
  it('hides a screen the person has no permission for', () => {
    const items = visibleNav((p) => p !== 'accounting:invoice:read', business).filter(
      (e): e is NavItem => !('group' in e),
    );
    // Banking is its own module now, so someone who cannot see invoices may still see the bank accounts
    expect(items.map((e) => e.label)).toEqual([
      'Dashboard',
      'Banking',
      'Inventory',
      'HR',
      'Payroll',
      'CRM',
      'Fixed assets',
      'Projects',
      'Approvals',
      'Halal Finance',
      'Procurement',
      'Budgeting',
      'Documents',
      'QHSE',
      'Reports Hub',
      'Support',
      'Organization',
      'Plan and billing',
    ]); // the rest are still allowed
  });
  it('marks the current section from the path', () => {
    const acc = full.find((e) => e.label === 'Accounting')!;
    expect(isCurrent(acc, '/accounting/invoices/new')).toBe(true);
    expect(isCurrent(acc, '/accounting')).toBe(true);
    expect(isCurrent(acc, '/accountingx')).toBe(false);
    expect(isCurrent(acc, '/dashboard')).toBe(false);
    const halal = full.find((e) => e.label === 'Halal Finance')!;
    expect(isCurrent(halal, '/halal-finance/funding')).toBe(true);
    expect(isCurrent(halal, '/halal-finance')).toBe(true);
    expect(isCurrent(halal, '/dashboard')).toBe(false);
  });
});

describe('percentages', () => {
  it('turn into basis points exactly', () => {
    expect([
      percentToBp('7.5'),
      percentToBp('0'),
      percentToBp('100'),
      percentToBp('12.25'),
      percentToBp('7.5%'),
    ]).toEqual([750, 0, 10_000, 1225, 750]);
    for (const bad of ['', '101', '-1', '1.234', 'abc', '7,5'])
      expect(percentToBp(bad), bad).toBeNull();
  });
  it('and come back as text people recognise', () => {
    expect([750, 0, 10_000, 1225, 50, 1].map(bpToPercent)).toEqual([
      '7.5',
      '0',
      '100',
      '12.25',
      '0.5',
      '0.01',
    ]);
  });
  it('property: reading what was written gives the same basis points', () => {
    for (let bp = 0; bp <= 10_000; bp += 7) expect(percentToBp(bpToPercent(bp))).toBe(bp);
  });
});

describe('the invoice form arithmetic is the ledger’s', () => {
  const line = (over: object = {}) => ({
    ...blankLine(),
    description: 'Work',
    quantity: '2',
    unitPrice: '10,000.00',
    ...over,
  });
  it('previews the same totals the API computed in its own tests', () => {
    // 2 x N10,000.00 with 7.5% VAT, the figures asserted in the API's sales tests
    const { totals, allValid } = previewTotals([line()]);
    expect(allValid).toBe(true);
    expect(totals).toEqual({
      gross: 2_000_000n,
      discount: 0n,
      net: 2_000_000n,
      vat: 150_000n,
      total: 2_150_000n,
    });
    // discount before tax, as the API does it: 1,000.00 less 10% then 7.5%
    expect(
      previewTotals([line({ quantity: '1', unitPrice: '1000', discountPercent: '10' })]).totals,
    ).toMatchObject({ discount: 10_000n, net: 90_000n, vat: 6_750n, total: 96_750n });
  });
  it('explains what is wrong with a line, in words', () => {
    expect(checkLine(line({ description: ' ' })).problem).toMatch(/what this line is for/);
    expect(checkLine(line({ quantity: '0' })).problem).toMatch(/Quantity/);
    expect(checkLine(line({ unitPrice: '12.345' })).problem).toMatch(/price/i);
    expect(checkLine(line({ discountPercent: '150' })).problem).toMatch(/Discount/);
    expect(checkLine(line({ vatPercent: 'x' })).problem).toMatch(/VAT/);
    expect(previewTotals([line(), line({ unitPrice: '' })]).allValid).toBe(false);
    expect(previewTotals([]).allValid).toBe(false);
  });
  it('builds the payload the API expects: kobo as text, rates in basis points', () => {
    expect(checkLine(line({ discountPercent: '5', vatPercent: '7.5' })).payload).toEqual({
      description: 'Work',
      quantity: '2',
      unitPrice: '1000000',
      discountBp: 500,
      taxRateBp: 750,
    });
  });
});

describe('dates', () => {
  it('writes ISO dates the way the designs do', () => {
    expect([
      showDate('2026-11-07'),
      showDate('2026-01-05'),
      showDate(null),
      showDate('2026-11-07T10:00:00Z'),
    ]).toEqual(['7 Nov 2026', '5 Jan 2026', '—', '7 Nov 2026']);
  });
  it('names the month in Hausa when the page is in Hausa', () => {
    setDisplayLocale('ha-NG');
    try {
      expect([showDate('2026-11-07'), showDate('2026-02-05')]).toEqual([
        '7 Nuw 2026',
        '5 Fab 2026',
      ]);
    } finally {
      setDisplayLocale('en-NG');
    }
  });
  it('uses the date in Lagos (UTC+1), so a late evening in UTC is already tomorrow there', () => {
    expect(lagosToday(new Date('2026-11-07T23:30:00Z'))).toBe('2026-11-08'); // 00:30 in Lagos
    expect(lagosToday(new Date('2026-11-07T12:00:00Z'))).toBe('2026-11-07');
  });
});

describe('messages', () => {
  it('uses the API’s own words, with better ones for the cases people meet', () => {
    expect(messageFor(new ApiError(401, 'INVALID_CREDENTIALS', 'x'))).toContain(
      'E-mail or password is not correct',
    );
    expect(messageFor(new ApiError(402, 'SUBSCRIPTION_READ_ONLY', 'x'))).toContain('Choose a plan');
    expect(messageFor(new ApiError(409, 'ALREADY_ISSUED', 'This invoice is already issued'))).toBe(
      'This invoice is already issued',
    );
    expect(messageFor(new TypeError('Failed to fetch'))).toContain('could not reach the server');
    expect(messageFor(new Error('boom'))).toContain('Nothing was lost');
  });
  it('explains password rules by code, and gives a reference only for our own failures', () => {
    const weak = new ApiError(422, 'WEAK_PASSWORD', 'x', [
      { path: 'password', message: 'TOO_SHORT', code: 'TOO_SHORT' },
      { path: 'password', message: 'NEEDS_LETTER_AND_DIGIT', code: 'NEEDS_LETTER_AND_DIGIT' },
    ]);
    expect(passwordProblems(weak)).toEqual([
      'Use at least 10 characters.',
      'Include at least one letter and one number.',
    ]);
    expect(passwordProblems(new Error('x'))).toEqual([]);
    expect(referenceFor(new ApiError(500, 'X', 'x', [], 'req-1'))).toBe('req-1');
    expect(referenceFor(new ApiError(404, 'X', 'x', [], 'req-2'))).toBeUndefined();
  });
});

import { directionFor, directionLabel, planPoints } from './plans';

describe('plan cards', () => {
  const cur = (over: object = {}) => ({
    key: 'growth-standard',
    period: 'monthly' as const,
    paying: true,
    monthlyPrice: 2_500_000n,
    ...over,
  });
  const target = (key: string, monthlyPrice: string) => ({ key, monthlyPrice });
  it('says what choosing a plan means, as the API will treat it', () => {
    expect(directionFor(cur(), target('growth-standard', '2500000'), 'monthly')).toBe('current');
    expect(directionFor(cur(), target('growth-standard', '2500000'), 'yearly')).toBe('period');
    expect(directionFor(cur(), target('growth-premium', '4000000'), 'monthly')).toBe('upgrade');
    expect(directionFor(cur(), target('growth-basic', '1500000'), 'monthly')).toBe('downgrade');
    // another plan at the same price: the API applies it at once, so it is not a billing-period change
    expect(directionFor(cur(), target('zakah-waqf-foundation', '2500000'), 'monthly')).toBe(
      'switch',
    );
    expect(
      directionFor(cur({ paying: false }), target('growth-standard', '2500000'), 'monthly'),
    ).toBe('choose'); // a trial has nothing to compare with
    expect(directionFor(null, target('growth-basic', '1500000'), 'yearly')).toBe('choose');
    expect(directionLabel.downgrade).toMatch(/renewal/);
  });
  it('lists what a plan really includes, leaving out what every plan has', () => {
    expect(
      planPoints({
        userLimit: 1,
        modules: ['dashboard', 'reports', 'org', 'billing', 'accounting', 'hr'],
        features: {},
      }),
    ).toEqual(['Up to 1 user', 'Accounting, HR']);
    expect(
      planPoints({
        userLimit: null,
        modules: ['accounting'],
        features: { multi_currency: true, api_access: true },
      }),
    ).toEqual(['Unlimited users', 'Accounting', 'Multi-currency', 'API access']);
    const many = planPoints({
      userLimit: 10,
      modules: ['accounting', 'hr', 'payroll', 'inventory', 'islamic', 'crm', 'assets'],
      features: {},
    });
    expect(many[1]).toBe('Accounting, HR, Payroll, Inventory, Zakah and halal finance and 2 more');
  });
});
