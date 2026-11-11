import { describe, expect, it } from 'vitest';
import { loadPlans, planPoints } from './plans';

describe('plan bullet points', () => {
  it('say what the plan really includes', () => {
    expect(
      planPoints({ userLimit: 1, modules: ['dashboard', 'accounting', 'hr'], features: {} }),
    ).toEqual(['Up to 1 user', 'Accounting, HR']);
    expect(
      planPoints({
        userLimit: null,
        modules: ['accounting'],
        features: { multi_currency: true, api_access: true },
      }),
    ).toEqual(['Unlimited users', 'Accounting', 'Multi-currency', 'API access']);
  });
  it('shorten a long module list', () => {
    const modules = ['accounting', 'hr', 'payroll', 'inventory', 'islamic', 'crm', 'assets'];
    expect(planPoints({ userLimit: 5, modules, features: {} })[1]).toBe(
      'Accounting, HR, Payroll, Inventory, Zakah and halal finance and 2 more',
    );
  });
});

describe('loading the live plans', () => {
  it('gives null, not a guess, when the API cannot be reached', async () => {
    process.env.API_URL = 'http://127.0.0.1:1';
    expect(await loadPlans()).toBeNull();
    delete process.env.API_URL;
  });
});
