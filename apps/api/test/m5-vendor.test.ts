import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KYC_CRITERIA } from '@barakah/contracts';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

let P: Platform;

async function loginTenant(email: string): Promise<string> {
  const res = await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return res.body.accessToken as string;
}

async function approveVendorKyc(tenantId: string, userId: string) {
  const admin = await P.staff('super_admin', 'Vendor KYC Admin');
  for (const c of KYC_CRITERIA) {
    await P.asBusiness(tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO kyc_verifications (tenant_id, criterion, status, reference_no, submitted_by, submitted_at)
         VALUES ($1, $2, 'pending', 'V-REF-OK', $3, now())
         ON CONFLICT (tenant_id, criterion) DO UPDATE SET status = 'pending'`,
        [tenantId, c.key, userId],
      );
    });
    await P.post(admin.token, `/admin/kyc/${tenantId}/${c.key}/review`, {
      decision: 'approved',
    }).expect(200);
  }
}

async function accountByCode(tenantId: string, code: string): Promise<string> {
  const res = await P.asBusiness(tenantId, (tx) =>
    tx.query<{ id: string }>(`SELECT id FROM accounts WHERE code = $1`, [code]),
  );
  return res.rows[0]!.id;
}

describe('M5-S4 & M5-S5: Vendor Network Subscriptions, Inventory Sync, Quotations, Reviews, Complaints & Upgrade', () => {
  beforeAll(async () => {
    P = await bootPlatform();
  });

  afterAll(async () => {
    await P.close();
  });

  it('supports independent vendor billing with 20% ERP loyalty discount, inventory stock auto-sync without exposing cost margins, formal quotations, verified cross-tenant reviews, complaints, and ERP upgrade', async () => {
    const staff = await P.staff('super_admin', 'Vendor Ops Staff');
    const seller = await P.business(`Al-Noor Wholesale ${P.stamp}`, { confirm: true });
    const buyer = await P.business(`Hilal Retail ${P.stamp}`, { confirm: true });

    const sellerToken = await loginTenant(seller.email);
    const buyerToken = await loginTenant(buyer.email);
    const today = new Date().toISOString().slice(0, 10);

    // 1. Onboard vendor-only merchant and verify KYC
    const onboardRes = await P.post(sellerToken, '/vendor/onboard', {
      tradingName: 'Al-Noor Grain Distributors',
      category: 'Food & Commodities',
      state: 'Kano',
      tier: 'standard',
      vendorOnly: true,
    }).expect(201);
    const vendorId = onboardRes.body.id as string;
    expect(vendorId).toBeTruthy();

    await approveVendorKyc(seller.id, seller.userId);
    await P.post(staff.token, `/admin/vendors/${vendorId}/review`, { action: 'approve' }).expect(
      200,
    );

    // 2. Activate Vendor subscription (trialing/active ERP sub -> gets 20% loyalty discount)
    const subRes = await P.post(sellerToken, '/vendor/subscription/activate', {
      tier: 'standard',
      paymentRef: `VPAY-${P.stamp}`,
    }).expect(201);
    expect(subRes.body.discount_bps).toBe(2000);
    // Standard 700,000 kobo - 20% = 560,000 kobo
    expect(subRes.body.net_price_kobo).toBe('560000');

    // 3. Create an ERP Inventory item with sensitive costPrice & receive 10 bags opening stock
    const whs = (await P.get(sellerToken, '/inventory/warehouses').expect(200)).body
      .warehouses as Array<{
      id: string;
    }>;
    const mainWh = whs[0]!.id;
    const equityId = await accountByCode(seller.id, '3100');
    const expenseId = await accountByCode(seller.id, '6400');

    const itemRes = await P.post(sellerToken, '/inventory/items', {
      sku: `GRAIN-${P.stamp}`,
      name: '50kg Parboiled Rice',
      itemType: 'stock',
      unit: 'bag',
      costPrice: '4500000', // private purchase cost - MUST NEVER appear on Vendor Directory
      unitPrice: '5200000', // public selling price
    }).expect(201);
    const itemId = itemRes.body.id as string;

    await P.post(sellerToken, '/inventory/stock-entries', {
      kind: 'opening',
      entryDate: today,
      warehouseId: mainWh,
      contraAccountId: equityId,
      lines: [{ itemId, quantity: '10', unitCost: '4500000' }],
    }).expect(201);

    // Enable publishToVendorNetwork -> auto-creates published vendor product with qty=10
    const syncOn = await P.post(sellerToken, '/vendor/inventory-sync', {
      itemId,
      publishToVendorNetwork: true,
    }).expect(201);
    expect(syncOn.body.status).toBe('published');
    expect(syncOn.body.availableQty).toBe(10);

    // Buyer searches directory: sees vendor & product, and ZERO private cost fields
    const dir1 = await P.get(buyerToken, '/vendor/directory?sort=newest').expect(200);
    const listedVendor = (dir1.body.vendors as Array<Record<string, unknown>>).find(
      (v) => v.id === vendorId,
    );
    expect(listedVendor).toBeDefined();
    expect(JSON.stringify(dir1.body)).not.toContain('4500000');
    expect(JSON.stringify(dir1.body)).not.toContain('cost_price');

    // Issue all 10 bags -> stock hits 0 -> vendor product auto-hides & vendor vanishes from buyer search
    await P.post(sellerToken, '/inventory/stock-entries', {
      kind: 'issue',
      entryDate: today,
      warehouseId: mainWh,
      contraAccountId: expenseId,
      lines: [{ itemId, quantity: '10' }],
    }).expect(201);

    const dirZero = await P.get(buyerToken, '/vendor/directory').expect(200);
    expect(
      (dirZero.body.vendors as Array<{ id: string }>).find((v) => v.id === vendorId),
    ).toBeUndefined();

    // Restock +5 bags -> automatically restores vendor visibility in directory!
    await P.post(sellerToken, '/inventory/stock-entries', {
      kind: 'receipt',
      entryDate: today,
      warehouseId: mainWh,
      contraAccountId: equityId,
      lines: [{ itemId, quantity: '5', unitCost: '4500000' }],
    }).expect(201);

    const dirRestored = await P.get(buyerToken, '/vendor/directory').expect(200);
    expect(
      (dirRestored.body.vendors as Array<{ id: string }>).find((v) => v.id === vendorId),
    ).toBeDefined();

    // 4. Add to suppliers (verifies contacts.is_supplier fix)
    const addSup = await P.post(
      buyerToken,
      `/vendor/directory/${vendorId}/add-supplier`,
      {},
    ).expect(201);
    expect(addSup.body.contactId).toBeTruthy();

    // 5. Formal quotation lifecycle: New -> Viewed -> Responded -> Accepted -> Closed
    const enqRes = await P.post(buyerToken, `/vendor/directory/${vendorId}/enquiries`, {
      quantity: 20,
      deliveryLocation: 'Abuja Wuse II',
      message: 'Please quote for 20 bags delivered this week.',
    }).expect(201);
    const enquiryId = enqRes.body.id as string;
    expect(enqRes.body.status).toBe('new');

    await P.http
      .patch(`/vendor/enquiries/${enquiryId}`)
      .set({ Authorization: `Bearer ${sellerToken}` })
      .send({ status: 'viewed' })
      .expect(200);

    await P.http
      .patch(`/vendor/enquiries/${enquiryId}`)
      .set({ Authorization: `Bearer ${sellerToken}` })
      .send({ status: 'responded', quotedAmountKobo: '102000000', reply: 'NGN 51,000 per bag.' })
      .expect(200);

    // Both sides were told when the quote was asked for and when it was sent
    const titles = async (tenantId: string, userId: string) =>
      (
        await P.asBusiness(tenantId, (tx) =>
          tx.query<{ title: string; link: string }>(
            `SELECT title, link FROM notifications WHERE user_id = $1 AND data->>'enquiryId' = $2 ORDER BY created_at`,
            [userId, enquiryId],
          ),
        )
      ).rows;
    expect(await titles(seller.id, seller.userId)).toEqual([
      expect.objectContaining({
        title: expect.stringContaining('New quotation request from Hilal Retail'),
        link: '/vendor?tab=enquiries',
      }),
      expect.objectContaining({
        title: expect.stringMatching(/^Quotation sent to Hilal Retail .* for ₦1,020,000\.00$/),
      }),
    ]);
    expect(await titles(buyer.id, buyer.userId)).toEqual([
      expect.objectContaining({
        title: 'Quotation request sent to Al-Noor Grain Distributors',
        link: '/accounting/vendors?tab=quotations',
      }),
      expect.objectContaining({
        title: 'Al-Noor Grain Distributors sent you a quotation for ₦1,020,000.00',
      }),
    ]);

    // Buyer accepts quotation
    await P.http
      .patch(`/vendor/enquiries/${enquiryId}`)
      .set({ Authorization: `Bearer ${buyerToken}` })
      .send({ status: 'accepted' })
      .expect(200);

    await P.post(sellerToken, `/vendor/directory/${vendorId}/reviews`, {
      sourceType: 'quotation',
      sourceId: enquiryId,
      productQuality: 5,
      deliveryTimeliness: 5,
      pricingFairness: 5,
      communication: 5,
      orderAccuracy: 5,
      comment: 'Attempted self review should fail.',
    }).expect(403);

    // Valid buyer review after accepted quotation succeeds & updates seller rating_avg across tenant RLS!
    const revRes = await P.post(buyerToken, `/vendor/directory/${vendorId}/reviews`, {
      sourceType: 'quotation',
      sourceId: enquiryId,
      productQuality: 5,
      deliveryTimeliness: 4,
      pricingFairness: 5,
      communication: 5,
      orderAccuracy: 5,
      comment: 'Prompt delivery and accurate weight.',
    }).expect(201);
    expect(revRes.body.overallRating).toBe(4.8);

    // Duplicate review for same source blocked
    await P.post(buyerToken, `/vendor/directory/${vendorId}/reviews`, {
      sourceType: 'quotation',
      sourceId: enquiryId,
      productQuality: 4,
      deliveryTimeliness: 4,
      pricingFairness: 4,
      communication: 4,
      orderAccuracy: 4,
      comment: 'Duplicate review attempt.',
    }).expect(409);

    // Check seller vendor profile actually got rating_avg=4.80 & review_count=1 despite forced RLS!
    const sellerMe = await P.get(sellerToken, '/vendor/me').expect(200);
    expect(Number(sellerMe.body.profile.rating_avg)).toBe(4.8);
    expect(sellerMe.body.profile.review_count).toBe(1);

    // Close enquiry to confirm final transition works cleanly
    await P.http
      .patch(`/vendor/enquiries/${enquiryId}`)
      .set({ Authorization: `Bearer ${buyerToken}` })
      .send({ status: 'closed' })
      .expect(200);

    // 7. Admin complaint investigation, review moderation, ranking weights & analytics
    const compRes = await P.post(buyerToken, `/vendor/directory/${vendorId}/complaints`, {
      category: 'pricing_dispute',
      description: 'Minor dispute over offloading fee.',
      evidenceReference: 'WAYBILL-991',
    }).expect(201);
    await P.post(staff.token, `/admin/vendors/complaints/${compRes.body.id}/resolve`, {
      status: 'resolved',
      actionTaken: 'warning',
      resolutionNote: 'Resolved amicably after clarification.',
    }).expect(200);

    await P.post(staff.token, `/admin/vendors/reviews/${revRes.body.id}/moderate`, {
      status: 'published',
      reason: 'Verified genuine transaction review',
    }).expect(200);

    const cfgPatch = await P.http
      .patch('/admin/vendors/ranking-config')
      .set({ Authorization: `Bearer ${staff.token}` })
      .send({
        relevanceWeight: 35,
        ratingWeight: 30,
        responseWeight: 15,
        reliabilityWeight: 10,
        tierWeight: 10,
        erpLoyaltyDiscountBps: 2000,
        gracePeriodDays: 7,
      })
      .expect(200);
    expect(cfgPatch.body.ok).toBe(true);
    const cfgGet = await P.get(staff.token, '/admin/vendors/ranking-config').expect(200);
    expect(cfgGet.body.config.rating_weight).toBe(30);

    // Feature vendor (distinct from earned badges) & verify vendor/admin analytics + ERP upgrade
    await P.post(staff.token, `/admin/vendors/${vendorId}/review`, { action: 'feature' }).expect(
      200,
    );

    const vendorAnalytics = await P.get(sellerToken, '/vendor/analytics').expect(200);
    expect(vendorAnalytics.body.reviewCount).toBe(1);
    expect(vendorAnalytics.body.enquiryTotal).toBeGreaterThanOrEqual(1);

    const adminAnalytics = await P.get(staff.token, '/admin/vendors/analytics').expect(200);
    expect(adminAnalytics.body.analytics.featured_vendors).toBeGreaterThanOrEqual(1);

    const upg = await P.post(sellerToken, '/vendor/upgrade-to-erp', {}).expect(201);
    expect(upg.body.vendorOnly).toBe(false);
    expect(upg.body.preservedVendorId).toBe(vendorId);
  });

  it('finds vendors by name, counts them for the summary, and shows one in full for review', async () => {
    const staff = await P.staff('super_admin', 'Vendor Desk');
    const seller = await P.business(`Desk Seller ${P.stamp}`, { confirm: true });
    const token = await loginTenant(seller.email);
    const trading = `Zainab Fabrics ${P.stamp}`;
    const vendorId = (
      await P.post(token, '/vendor/onboard', {
        tradingName: trading,
        category: 'Textiles',
        state: 'Lagos',
        tier: 'standard',
        vendorOnly: true,
      }).expect(201)
    ).body.id as string;

    const found = (
      await P.get(
        staff.token,
        `/admin/vendors?search=${encodeURIComponent('zainab fabrics')}`,
      ).expect(200)
    ).body.vendors as Array<{ id: string }>;
    expect(found.map((v) => v.id)).toContain(vendorId);
    const none = (await P.get(staff.token, '/admin/vendors?search=no-such-vendor-xyz').expect(200))
      .body;
    expect(none.total).toBe(0);

    const an = (await P.get(staff.token, '/admin/vendors/analytics').expect(200)).body.analytics;
    expect(an.pending_vendors).toBeGreaterThanOrEqual(1);
    expect(an.suspended_vendors).toBeGreaterThanOrEqual(0);

    const detail = (await P.get(staff.token, `/admin/vendors/${vendorId}`).expect(200)).body;
    expect(detail.vendor).toMatchObject({ id: vendorId, trading_name: trading, state: 'Lagos' });
    expect(Array.isArray(detail.products)).toBe(true);
    expect(Array.isArray(detail.reviews)).toBe(true);
    expect(Array.isArray(detail.complaints)).toBe(true);
    await P.get(staff.token, '/admin/vendors/00000000-0000-4000-8000-000000000000').expect(404);
    // the fixed paths still win over /vendors/:vendorId
    await P.get(staff.token, '/admin/vendors/complaints').expect(200);

    // bulk feature then suspend run per vendor through the review endpoint
    await P.post(staff.token, `/admin/vendors/${vendorId}/review`, { action: 'feature' }).expect(
      200,
    );
    await P.post(staff.token, `/admin/vendors/${vendorId}/review`, {
      action: 'suspend',
      reason: 'Under investigation',
    }).expect(200);
    const after = (await P.get(staff.token, `/admin/vendors/${vendorId}`).expect(200)).body.vendor;
    expect(after).toMatchObject({ featured: true, compliance_restricted: true });
  });
});
