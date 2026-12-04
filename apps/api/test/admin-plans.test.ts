import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform } from './platform-helpers.js';

let ctx: Awaited<ReturnType<typeof bootPlatform>>;

beforeAll(async () => {
  ctx = await bootPlatform();
});

afterAll(async () => {
  await ctx.close();
});

describe('Admin Plans & Pricing management', () => {
  it('lists all revised plans, blocks unauthorised roles, and versions price edits cleanly', async () => {
    const support = await ctx.staff('support', 'Support User');
    await ctx.get(support.token, '/admin/plans').expect(403);

    const finance = await ctx.staff('finance', 'Finance Admin');
    const listRes = await ctx.get(finance.token, '/admin/plans').expect(200);
    expect(listRes.body.plans.length).toBeGreaterThanOrEqual(11);

    const starterBasic = listRes.body.plans.find((p: any) => p.key === 'starter-basic');
    expect(starterBasic).toBeDefined();
    expect(starterBasic.currentVersion.monthlyPrice).toBe('764400');
    expect(starterBasic.currentVersion.yearlyPrice).toBe('8255520');

    const prevVersion = starterBasic.currentVersion.version as number;

    // Edit Starter Basic price via Admin Console PATCH /admin/plans/:id
    const patchRes = await ctx.http
      .patch(`/admin/plans/${starterBasic.id}`)
      .set({ Authorization: `Bearer ${finance.token}` })
      .send({
        monthlyPrice: '800000',
        yearlyPrice: '8640000',
      })
      .expect(200);

    expect(patchRes.body.currentVersion.version).toBe(prevVersion + 1);
    expect(patchRes.body.currentVersion.monthlyPrice).toBe('800000');
    expect(patchRes.body.versions.length).toBe(prevVersion + 1);

    // Public pricing endpoint reflects updated pricing
    const pub = await ctx.http.get('/billing/plans').expect(200);
    const pubStarter = pub.body.plans.find((p: any) => p.key === 'starter-basic');
    expect(pubStarter.monthlyPrice).toBe('800000');
    expect(pubStarter.yearlyPrice).toBe('8640000');

    // Restore original revised price so subsequent tests see seeded commercial numbers
    await ctx.http
      .patch(`/admin/plans/${starterBasic.id}`)
      .set({ Authorization: `Bearer ${finance.token}` })
      .send({
        monthlyPrice: '764400',
        yearlyPrice: '8255520',
      })
      .expect(200);
  });

  it('creates a new custom plan package from Admin Console', async () => {
    const admin = await ctx.staff('super_admin', 'Super Admin');
    const uniqueKey = `custom-test-${Date.now()}`;
    const created = await ctx.post(admin.token, '/admin/plans', {
      key: uniqueKey,
      name: 'Custom Cooperative Plan',
      tier: 'foundation',
      description: 'Special cooperative package',
      userLimit: 15,
      modules: ['accounting', 'islamic'],
      features: { multi_currency: false, api_access: true },
      monthlyPrice: '1500000',
      yearlyPrice: '16200000',
      sortOrder: 99,
    });
    expect(created.status).toBe(201);
    expect(created.body.key).toBe(uniqueKey);
    expect(created.body.currentVersion.monthlyPrice).toBe('1500000');
    // Core modules are always included
    expect(created.body.modules).toContain('dashboard');
    expect(created.body.modules).toContain('accounting');

    // Archive it so it doesn't clutter other tests' /billing/plans count
    await ctx.http
      .patch(`/admin/plans/${created.body.id}`)
      .set({ Authorization: `Bearer ${admin.token}` })
      .send({ isActive: false })
      .expect(200);
  });
});
