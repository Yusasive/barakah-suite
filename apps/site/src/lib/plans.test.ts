import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/messages/en.json';
import ha from '@/i18n/messages/ha.json';
import { loadPlans, planPoints, type PricingT } from './plans';

const tEn = createTranslator({
  locale: 'en-NG',
  messages: en,
  namespace: 'pricing',
}) as unknown as PricingT;
const tHa = createTranslator({
  locale: 'ha-NG',
  messages: ha,
  namespace: 'pricing',
}) as unknown as PricingT;

describe('plan bullet points', () => {
  it('say what the plan really includes', () => {
    expect(
      planPoints({ userLimit: 1, modules: ['dashboard', 'accounting', 'hr'], features: {} }, tEn),
    ).toEqual(['Up to 1 user', 'Accounting, HR']);
    expect(
      planPoints(
        {
          userLimit: null,
          modules: ['accounting'],
          features: { multi_currency: true, api_access: true },
        },
        tEn,
      ),
    ).toEqual(['Unlimited users', 'Accounting', 'Multi-currency', 'API access']);
  });
  it('shorten a long module list', () => {
    const modules = ['accounting', 'hr', 'payroll', 'inventory', 'islamic', 'crm', 'assets'];
    expect(planPoints({ userLimit: 5, modules, features: {} }, tEn)[1]).toBe(
      'Accounting, HR, Payroll, Inventory, Zakah and halal finance and 2 more',
    );
  });
  it('speak Hausa, and keep a module the page has no name for', () => {
    expect(
      planPoints({ userLimit: 3, modules: ['accounting', 'new_thing'], features: {} }, tHa),
    ).toEqual(['Har zuwa masu amfani 3', 'Lissafin kuɗi, new_thing']);
  });
});

describe('loading the live plans', () => {
  it('gives null, not a guess, when the API cannot be reached', async () => {
    process.env.API_URL = 'http://127.0.0.1:1';
    expect(await loadPlans()).toBeNull();
    delete process.env.API_URL;
  });
});
