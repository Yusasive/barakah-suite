import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

let P: Platform;

async function loginTenant(email: string, password = PASSWORD): Promise<string> {
  const res = await P.http.post('/auth/login').send({ email, password }).expect(200);
  return res.body.accessToken as string;
}

describe('Comprehensive PRD — Admin Parity, Zakah Remittances, Takaful, Halal Contracts & Accounting Extensions', () => {
  beforeAll(async () => {
    P = await bootPlatform();
  });

  afterAll(async () => {
    await P.close();
  });

  it('supports dynamic platform roles, admin profile/password rotation, admin company creation, overview KPIs, linked bank revocation, customer export, and tenant invoices', async () => {
    const su = await P.staff('super_admin', 'Parity Super');
    const ops = await P.staff('implementation_officer', 'Ops Mgr');

    // 1. Dynamic 11+ platform roles & custom role lifecycle
    const rolesRes = await P.get(su.token, '/admin/roles').expect(200);
    const roles = rolesRes.body.roles as Array<{ key: string; is_system: boolean }>;
    expect(roles.length).toBeGreaterThanOrEqual(11);
    expect(roles.some((r) => r.key === 'implementation_officer')).toBe(true);
    expect(roles.some((r) => r.key === 'marketing_manager')).toBe(true);
    expect(roles.some((r) => r.key === 'affiliate_manager')).toBe(true);

    // Locked super_admin permissions cannot be restricted
    await P.http
      .patch('/admin/roles/super_admin')
      .set({ Authorization: `Bearer ${su.token}` })
      .send({ permissions: ['companies:read'] })
      .expect(409);

    const customKey = `auditor_${P.stamp.slice(-5)}`;
    await P.post(su.token, '/admin/roles', {
      key: customKey,
      name: 'Compliance Auditor',
      description: 'Read-only auditor',
      permissions: ['companies:read', 'audit:read'],
    }).expect(201);

    await P.http
      .patch(`/admin/roles/${customKey}`)
      .set({ Authorization: `Bearer ${su.token}` })
      .send({ name: 'Senior Compliance Auditor', permissions: ['companies:read', 'finance:read'] })
      .expect(200);

    await P.del(su.token, `/admin/roles/${customKey}`).expect(200);

    // 2. Staff profile update & self password change (rotates/revokes sessions)
    await P.http
      .patch('/admin/auth/profile')
      .set({ Authorization: `Bearer ${ops.token}` })
      .send({ name: 'Operations Lead', email: ops.s.email })
      .expect(200);

    const nextStaffPwd = 'New-Harmattan-Wind-2027!';
    await P.post(ops.token, '/admin/auth/change-password', {
      currentPassword: ops.s.password,
      newPassword: nextStaffPwd,
    }).expect(200);

    // Old password rejected, new password works
    await P.http
      .post('/admin/auth/login')
      .send({ email: ops.s.email, password: ops.s.password })
      .expect(401);
    await P.http
      .post('/admin/auth/login')
      .send({ email: ops.s.email, password: nextStaffPwd })
      .expect(200);

    // 3. Admin creates a new company via POST /admin/companies
    const onboardEmail = `admin.onboard.${P.stamp}@dir.test`;
    const createdBiz = await P.post(su.token, '/admin/companies', {
      businessName: `Admin Created Ltd ${P.stamp}`,
      ownerName: 'Amina Bello',
      email: onboardEmail,
      phone: '+2348011112233',
      password: PASSWORD,
    }).expect(201);
    expect(createdBiz.body.tenantId).toBeTruthy();

    // Also confirm a normal test business for tenant endpoints
    const biz = await P.business(`Parity Biz ${P.stamp}`, { confirm: true });
    const tToken = await loginTenant(biz.email);

    // 4. Overview +4 platform totals KPIs
    const ov = await P.get(su.token, '/admin/overview').expect(200);
    expect(ov.body.totals).toEqual(
      expect.objectContaining({
        employees: expect.any(Number),
        inventoryItems: expect.any(Number),
        documents: expect.any(Number),
        assets: expect.any(Number),
      }),
    );

    // 5. Linked bank accounts: tenant adds account -> admin sees masked -> revokes with reason
    const bankAcc = await P.post(tToken, '/accounting/bank-accounts', {
      name: 'Main Settlement Bank',
      bankName: 'Jaiz Bank',
      accountNumber: '0012345678',
    }).expect(201);

    const linkedRes = await P.get(su.token, `/admin/linked-accounts?tenantId=${biz.id}`).expect(
      200,
    );
    const linked = (
      linkedRes.body.accounts as Array<{
        id: string;
        accountNumberMasked: string;
        isActive: boolean;
      }>
    ).find((a) => a.id === bankAcc.body.id);
    expect(linked?.accountNumberMasked).toBe('******5678');
    expect(linked?.isActive).toBe(true);

    await P.post(su.token, `/admin/linked-accounts/${bankAcc.body.id}/revoke`, {
      reason: 'Mandate refresh required',
    }).expect(200);

    // 6. Cross-tenant Customers & CSV Export
    await P.post(tToken, '/accounting/contacts', {
      name: `Zara Traders ${P.stamp}`,
      email: `zara.${P.stamp}@cust.test`,
      isCustomer: true,
    }).expect(201);

    const custRes = await P.get(
      su.token,
      `/admin/customers?search=${encodeURIComponent(P.stamp)}`,
    ).expect(200);
    expect(
      (custRes.body.customers as Array<{ name: string }>).some((c) =>
        c.name.includes(`Zara Traders ${P.stamp}`),
      ),
    ).toBe(true);

    const csvRes = await P.get(su.token, `/admin/customers/export.csv?tenantId=${biz.id}`).expect(
      200,
    );
    expect(csvRes.text).toContain('Customer ID,Company,Name');
    expect(csvRes.text).toContain(`Zara Traders ${P.stamp}`);

    // 7. Tenant Operational Invoices (Sales & Purchases read-only across tenants)
    const invRes = await P.get(
      su.token,
      `/admin/finance/tenant-invoices?tenantId=${biz.id}&interval=all`,
    ).expect(200);
    expect(invRes.body.readOnly).toBe(true);
    expect(Array.isArray(invRes.body.salesInvoices)).toBe(true);
    expect(Array.isArray(invRes.body.purchaseInvoices)).toBe(true);
  });

  it('handles Zakah foundations & remittances, Takaful providers & policies, Halal contracts, and Accounting Extras (suppliers bank, fiscal years, tax rates)', async () => {
    const su = await P.staff('super_admin', 'Halal Admin');
    const biz = await P.business(`Halal & Acc Co ${P.stamp}`, { confirm: true });
    const token = await loginTenant(biz.email);

    // 1. Zakah Foundations & Remittances
    const fRes = await P.get(token, '/islamic/zakah/foundations').expect(200);
    const foundations = fRes.body.foundations as Array<{ id: string; name: string }>;
    expect(foundations.length).toBeGreaterThanOrEqual(2);

    // Non-cash remittance without evidence cannot be approved
    const remNoEvidence = await P.post(token, '/islamic/zakah/remittances', {
      assessmentNo: `ZAK-${P.stamp.slice(-4)}`,
      foundationId: foundations[0]!.id,
      amountKobo: '2500000',
      zakahDueKobo: '2500000',
      method: 'bank_transfer',
      paymentDate: '2026-06-01',
      hijriYear: 1447,
    }).expect(201);

    await P.post(su.token, `/admin/zakah-remittances/${remNoEvidence.body.id}/decide`, {
      decision: 'approved',
    }).expect(409);

    const remWithEvidence = await P.post(token, '/islamic/zakah/remittances', {
      assessmentNo: `ZAK-${P.stamp.slice(-4)}-OK`,
      foundationId: foundations[0]!.id,
      amountKobo: '5000000',
      zakahDueKobo: '5000000',
      method: 'bank_transfer',
      paymentDate: '2026-06-02',
      hijriYear: 1447,
      evidenceReference: 'NIP-REF-992288',
    }).expect(201);

    const adminDecide = await P.post(
      su.token,
      `/admin/zakah-remittances/${remWithEvidence.body.id}/decide`,
      { decision: 'approved', decisionNote: 'Verified against foundation statement' },
    ).expect(200);
    expect(adminDecide.body.status).toBe('approved');

    // 2. Takaful Providers & Policies + Admin management
    await P.post(su.token, '/admin/takaful-providers', {
      name: `Al-Barakah Takaful ${P.stamp}`,
      licenseNo: `NAICOM-${P.stamp.slice(-5)}`,
    }).expect(201);

    const takList = await P.get(token, '/islamic/takaful').expect(200);
    const providers = takList.body.providers as Array<{ id: string }>;
    expect(providers.length).toBeGreaterThanOrEqual(3);

    const pol = await P.post(token, '/islamic/takaful/policies', {
      providerId: providers[0]!.id,
      programmeName: 'Warehouse Fire & Stock Takaful',
      coverageType: 'fire',
      contributionKobo: '12000000',
      coverageAmountKobo: '500000000',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    }).expect(201);
    expect(pol.body.status).toBe('active');

    await P.http
      .patch(`/islamic/takaful/policies/${pol.body.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ status: 'cancelled' })
      .expect(200);

    // 3. Halal Contracts
    const contract = await P.post(token, '/islamic/contracts', {
      title: 'Murabahah Inventory Supply',
      contractType: 'murabahah',
      counterpartyName: 'Crescent Distributors Ltd',
      amountKobo: '300000000',
      startDate: '2026-03-01',
      termsSummary: 'Cost-plus 8% disclosed markup payable in 90 days',
    }).expect(201);

    const contractUpdated = await P.http
      .patch(`/islamic/contracts/${contract.body.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ shariahReviewed: true, status: 'approved' })
      .expect(200);
    expect(contractUpdated.body.shariah_reviewed).toBe(true);
    expect(contractUpdated.body.status).toBe('approved');

    // 4. Accounting Extras: Suppliers Bank Accounts (masked on list)
    const supplier = await P.post(token, '/accounting/contacts', {
      name: `Arewa Fabrics Ltd ${P.stamp}`,
      isSupplier: true,
    }).expect(201);

    const sba = await P.post(token, '/accounting/suppliers-bank', {
      contactId: supplier.body.id,
      bankName: 'Taj Bank',
      accountName: 'Arewa Fabrics Ltd',
      accountNumber: '0099887766',
      isPreferred: true,
    }).expect(201);
    expect(sba.body.maskedAccountNumber).toBe('******7766');

    const sbaList = await P.get(token, '/accounting/suppliers-bank').expect(200);
    expect(sbaList.body.accounts[0].maskedAccountNumber).toBe('******7766');

    await P.http
      .patch(`/accounting/suppliers-bank/${sba.body.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ isVerified: true })
      .expect(200);

    // 5. Fiscal Years (open, overlap 409 guard, close, reopen)
    const fy = await P.post(token, '/accounting/fiscal-years', {
      name: 'FY 2029',
      startDate: '2029-01-01',
      endDate: '2029-12-31',
    }).expect(201);

    await P.post(token, '/accounting/fiscal-years', {
      name: 'FY 2029 H2 Overlap',
      startDate: '2029-07-01',
      endDate: '2029-12-31',
    }).expect(409);

    const closed = await P.post(token, `/accounting/fiscal-years/${fy.body.id}/close`, {}).expect(
      201,
    );
    expect(closed.body.status).toBe('closed');

    const reopened = await P.post(
      token,
      `/accounting/fiscal-years/${fy.body.id}/reopen`,
      {},
    ).expect(201);
    expect(reopened.body.status).toBe('open');

    // 6. Tax Rates (auto-seeds Nigerian defaults + CRUD)
    const taxList = await P.get(token, '/accounting/tax-rates').expect(200);
    const rates = taxList.body.taxRates as Array<{ code: string; rate_bps: number }>;
    expect(rates.some((r) => r.code === 'VAT-NG-75' && r.rate_bps === 750)).toBe(true);

    const customTax = await P.post(token, '/accounting/tax-rates', {
      code: 'WHT-NG-02',
      name: 'WHT Construction 2%',
      taxType: 'wht',
      rateBps: 200,
    }).expect(201);
    expect(customTax.body.rate_bps).toBe(200);
  });
});
