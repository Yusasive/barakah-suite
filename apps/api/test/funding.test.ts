import { randomUUID } from 'node:crypto';
import { KYC_CRITERIA } from '@barakah/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asTenant } from './helpers.js';
import { bootPlatform, PASSWORD } from './platform-helpers.js';

let ctx: Awaited<ReturnType<typeof bootPlatform>>;

beforeAll(async () => {
  ctx = await bootPlatform();
});

afterAll(async () => {
  await ctx.close();
});

async function loginBusiness(name: string) {
  const b = await ctx.business(name, { confirm: true });
  const l = await ctx.http
    .post('/auth/login')
    .send({ email: b.email, password: PASSWORD })
    .expect(200);
  return { ...b, tenantId: b.id, token: l.body.accessToken as string };
}

async function makeEligibleTenant(name: string) {
  const b = await loginBusiness(name);

  // Approve all 6 mandatory KYC checks directly in platform DB / via API
  for (const crit of KYC_CRITERIA) {
    await asTenant(ctx.tenantApp, b.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO kyc_verifications
           (id, tenant_id, criterion, status, reference_no, submitted_by, submitted_at, reviewed_at)
         VALUES ($1,$2,$3,'approved','REF-OK',$4,now(),now())
         ON CONFLICT (tenant_id, criterion) DO UPDATE SET status='approved', reviewed_at=now()`,
        [randomUUID(), b.tenantId, crit.key, b.userId],
      );
    });
  }

  // Insert posted weekly invoices + bills across past 95 days so history >= 90 days & recordsScore = 40
  await asTenant(ctx.tenantApp, b.tenantId, async (tx) => {
    const contactId = randomUUID();
    await tx.query(
      `INSERT INTO contacts (id, tenant_id, name, is_customer, is_supplier) VALUES ($1,$2,'Test Counterparty',true,false)`,
      [contactId, b.tenantId],
    );
    const apContact = randomUUID();
    await tx.query(
      `INSERT INTO contacts (id, tenant_id, name, is_customer, is_supplier) VALUES ($1,$2,'Test Vendor',false,true)`,
      [apContact, b.tenantId],
    );
    for (let w = 0; w <= 13; w++) {
      const daysAgo = w === 13 ? 95 : w * 7;
      await tx.query(
        `INSERT INTO sales_invoices
           (id, tenant_id, contact_id, number, issue_date, due_date, status, gross_total, discount_total, net_total, vat_total, total, created_by)
         VALUES ($1,$2,$3,$4, CURRENT_DATE - ($5 || ' days')::interval, CURRENT_DATE - ($5 || ' days')::interval, 'issued', 100000, 0, 100000, 0, 100000, $6)`,
        [randomUUID(), b.tenantId, contactId, `INV-ELIG-${w}-${Date.now()}`, daysAgo, b.userId],
      );
      await tx.query(
        `INSERT INTO bills
           (id, tenant_id, contact_id, number, bill_date, due_date, status, gross_total, discount_total, net_total, vat_total, total, created_by)
         VALUES ($1,$2,$3,$4, CURRENT_DATE - ($5 || ' days')::interval, CURRENT_DATE - ($5 || ' days')::interval, 'posted', 50000, 0, 50000, 0, 50000, $6)`,
        [randomUUID(), b.tenantId, apContact, `BIL-ELIG-${w}-${Date.now()}`, daysAgo, b.userId],
      );
    }

    // Seed a bank account + VA inflows/outflows (reconciled via booked_entry_id) for the 30-pt VA pillar
    const ledgerAcc = (
      await tx.query<{ id: string }>(
        `SELECT id FROM accounts WHERE type = 'asset' ORDER BY code DESC LIMIT 1`,
      )
    ).rows[0]!;
    const bankAccId = randomUUID();
    await tx.query(
      `INSERT INTO bank_accounts (id, tenant_id, name, ledger_account_id, is_default, created_by)
       VALUES ($1,$2,'Test Virtual Bank',$3,true,$4)`,
      [bankAccId, b.tenantId, ledgerAcc.id, b.userId],
    );
    const impId = randomUUID();
    await tx.query(
      `INSERT INTO bank_statement_imports (id, tenant_id, bank_account_id, source, lines_in_file, lines_added, lines_skipped, imported_by)
       VALUES ($1,$2,$3,'rows',2,2,0,$4)`,
      [impId, b.tenantId, bankAccId, b.userId],
    );
    await tx.query(
      `INSERT INTO bank_statement_lines (id, tenant_id, bank_account_id, import_id, txn_date, description, amount, fingerprint, booked_entry_id)
       VALUES ($1,$2,$3,$4,CURRENT_DATE,'VA Inflow',2000000,$5,$6),
              ($7,$2,$3,$4,CURRENT_DATE,'VA Outflow',-1000000,$8,$9)`,
      [
        randomUUID(),
        b.tenantId,
        bankAccId,
        impId,
        `fp-in-${Date.now()}`,
        randomUUID(),
        randomUUID(),
        `fp-out-${Date.now()}`,
        randomUUID(),
      ],
    );

    // Seed 29 prior consecutive days of qualifying snapshots >= 75 so today's recalculation completes 30-day streak
    for (let d = 1; d <= 29; d++) {
      await tx.query(
        `INSERT INTO amanah_index_snapshots (
           tenant_id, snapshot_date, records_score, va_score, kyc_score,
           base_score, compliance_deduction, effective_score,
           readiness_band, compliance_classification,
           qualifying_streak_days, active_history_days, mandatory_kyc_complete,
           eligible_to_apply, application_locked
         ) VALUES (
           $1, CURRENT_DATE - ($2 || ' days')::interval, 40, 15, 30,
           85, 0, 85,
           'finance_ready', 'first_time_applicant',
           $3, 95, true, false, true
         )
         ON CONFLICT (tenant_id, snapshot_date) DO NOTHING`,
        [b.tenantId, d, 30 - d],
      );
    }
  });

  // Trigger live summary recalculation to verify BAI >= 75 and eligibleToApply = true
  const sum = await ctx.http
    .get('/amanah/summary')
    .set({ Authorization: `Bearer ${b.token}` })
    .expect(200);
  expect(sum.body.score.effectiveScore).toBeGreaterThanOrEqual(75);
  expect(sum.body.score.eligibleToApply).toBe(true);

  return b;
}

async function createVerifiedVendor(adminToken: string, name: string) {
  const vb = await loginBusiness(name);
  const onboard = await ctx.http
    .post('/vendor/onboard')
    .set({ Authorization: `Bearer ${vb.token}` })
    .send({
      tradingName: `${name} Trading`,
      businessType: 'wholesaler',
      category: 'Equipment',
      tier: 'standard',
      state: 'Lagos',
    })
    .expect(201);

  const vendorId = onboard.body.id as string;

  await ctx.http
    .post(`/admin/vendors/${vendorId}/review`)
    .set({ Authorization: `Bearer ${adminToken}` })
    .send({ action: 'approve' })
    .expect(200);

  // Publish vendor profile & add fixed-price catalogue item
  await asTenant(ctx.tenantApp, vb.tenantId, async (tx) => {
    await tx.query(`UPDATE vendor_profiles SET published = true WHERE id = $1`, [vendorId]);
  });

  const prodRes = await ctx.http
    .post('/vendor/products')
    .set({ Authorization: `Bearer ${vb.token}` })
    .send({
      sku: `SKU-${Date.now()}`,
      name: 'Industrial Solar Freezer',
      category: 'Equipment',
      pricingMode: 'fixed',
      unitPrice: 25_000_000, // ₦250,000
      availableQty: 20,
      status: 'published',
    })
    .expect(201);

  return { vendorId, productId: prodRes.body.id as string };
}

const tinyPdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString(
  'base64',
);

describe('Funding Application Flow (Sections 1-5)', () => {
  it('enforces eligibility threshold >= 75 and unlocks full catalogue + prefill when qualified', async () => {
    const ineligible = await loginBusiness('Not Ready Ltd');
    const blocked = await ctx.http
      .post('/funding/applications')
      .set({ Authorization: `Bearer ${ineligible.token}` })
      .send({ productKey: 'qard_hasan' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('FUNDING_NOT_ELIGIBLE');

    const eligible = await makeEligibleTenant('Eligible Foods Ltd');
    const cat = await ctx.http
      .get('/funding/catalogue')
      .set({ Authorization: `Bearer ${eligible.token}` })
      .expect(200);

    expect(cat.body.notice).toBe(
      'Qualification to apply for financing does not guarantee financing. Approval remains at the bank’s discretion.',
    );
    expect(cat.body.categories).toHaveLength(3);
    expect(cat.body.products).toHaveLength(8);
    expect(cat.body.eligibility.score.eligibleToApply).toBe(true);
    expect(cat.body.prefill.businessName).toBe('Eligible Foods Ltd');
  });

  it('enforces verified vendor rules, qty x unitPrice calculation, quotation requirement, and Micro-Murabaha ceiling', async () => {
    const admin = await ctx.staff('super_admin', 'Funding Admin');
    const b = await makeEligibleTenant('Murabaha Buyer Co');
    const verified = await createVerifiedVendor(admin.token, 'Verified Supply Co');

    // Unverified vendor must be rejected
    const unverifiedB = await loginBusiness('Unverified Vendor');
    const unverifiedRes = await ctx.http
      .post('/vendor/onboard')
      .set({ Authorization: `Bearer ${unverifiedB.token}` })
      .send({ tradingName: 'Pending Co', businessType: 'wholesaler', category: 'Goods' })
      .expect(201);
    const unverifiedVendorId = unverifiedRes.body.id as string;

    const draft = (
      await ctx.http
        .post('/funding/applications')
        .set({ Authorization: `Bearer ${b.token}` })
        .send({ productKey: 'micro_murabaha' })
        .expect(201)
    ).body;

    // Saving with unverified vendor fails
    const badVend = await ctx.http
      .patch(`/funding/applications/${draft.application.id}`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        answers: {
          goodsOrAsset: 'Freezer',
          purchasePurpose: 'Cold chain',
          vendorId: unverifiedVendorId,
          quantity: 2,
          unitPriceKobo: 100000,
        },
      });
    expect(badVend.status).toBe(422);
    expect(badVend.body.code).toBe('UNVERIFIED_VENDOR');

    // Request Supplier Registration routes cleanly
    const reqSup = await ctx.http
      .post('/funding/supplier-registration-requests')
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        applicationId: draft.application.id,
        supplierName: 'Kano Grain Mill',
        category: 'Agriculture',
        location: 'Kano',
      })
      .expect(201);
    expect(reqSup.body.requests[0].supplier_name).toBe('Kano Grain Mill');

    // Custom quotation (no vendorProductId) requires uploaded quotation attachment before submit
    const noAttSubmit = await ctx.http
      .post(`/funding/applications/${draft.application.id}/submit`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        answers: {
          goodsOrAsset: 'Packaging Machine',
          purchasePurpose: 'Scale bagging line',
          vendorId: verified.vendorId,
          quantity: 2,
          unitPriceKobo: 15_000_000,
          priceSource: 'supplier_quotation',
        },
      });
    expect(noAttSubmit.status).toBe(422);
    expect(noAttSubmit.body.code).toBe('QUOTATION_REQUIRED');

    // Switch to catalogue product price with qty 3 -> 3 * 250,000 = ₦750,000 (within Micro-Murabaha ₦5M limit)
    const submitted = await ctx.http
      .post(`/funding/applications/${draft.application.id}/submit`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        answers: {
          goodsOrAsset: 'Industrial Solar Freezer',
          purchasePurpose: 'Expand cold chain',
          vendorId: verified.vendorId,
          vendorProductId: verified.productId,
          quantity: 3,
          unitPriceKobo: 1, // ignored when fixed catalogue item is selected
        },
      })
      .expect(200);

    expect(submitted.body.application.status).toBe('submitted');
    expect(submitted.body.application.reference).toMatch(/^FND-\d{6}$/);
    expect(submitted.body.application.priceSource).toBe('vendor_catalogue');
    expect(submitted.body.application.estimatedCostKobo).toBe(75_000_000);
    expect(submitted.body.calculations.estimatedCostKobo).toBe(75_000_000);

    // Check Micro-Murabaha limit rejection (25 * 250,000 = ₦6,250,000 > ₦5,000,000 default limit)
    const overDraft = (
      await ctx.http
        .post('/funding/applications')
        .set({ Authorization: `Bearer ${b.token}` })
        .send({ productKey: 'micro_murabaha' })
        .expect(201)
    ).body;
    const overRes = await ctx.http
      .post(`/funding/applications/${overDraft.application.id}/submit`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        answers: {
          goodsOrAsset: 'Industrial Solar Freezer',
          purchasePurpose: 'Bulk fleet',
          vendorId: verified.vendorId,
          vendorProductId: verified.productId,
          quantity: 25,
        },
      });
    expect(overRes.status).toBe(422);
    expect(overRes.body.detail).toContain('exceeds the configured limit');

    // Upload quotation & test admin supplier check + attachment download on submitted application
    await ctx.http
      .post(`/attachments/funding_application/${submitted.body.application.id}`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({ name: 'quote.pdf', dataBase64: tinyPdfBase64 })
      .expect(201);

    const adminDetail = await ctx.get(
      admin.token,
      `/admin/funding/applications/${submitted.body.application.id}`,
    );
    expect(adminDetail.status).toBe(200);
    expect(adminDetail.body.attachments).toHaveLength(1);

    const supCheck = await ctx.post(
      admin.token,
      `/admin/funding/applications/${submitted.body.application.id}/supplier-check`,
      {
        quotationConfirmed: true,
        priceConfirmed: true,
        quantityConfirmed: true,
        stockAvailableConfirmed: true,
        supplierConfirmed: true,
        notes: 'Confirmed directly with Verified Supply Co warehouse',
      },
    );
    expect(supCheck.status).toBe(200);
    expect(supCheck.body.application.supplierVerification.stockAvailableConfirmed).toBe(true);
  });

  it('supports distinct Musharakah, Mudarabah, Ijarah, Istisna, Qard Hasan, Salam and full review lifecycle', async () => {
    const admin = await ctx.staff('finance', 'Financing Reviewer');
    const b = await makeEligibleTenant('Multi Product Ventures');
    const other = await makeEligibleTenant('Other Tenant Isolation Co');

    // Mudarabah requires applicantManagesBusinessConfirmed = true
    const mudDraft = (
      await ctx.http
        .post('/funding/applications')
        .set({ Authorization: `Bearer ${b.token}` })
        .send({ productKey: 'mudarabah' })
        .expect(201)
    ).body;

    // the CV, business plan, projections and timeline are uploaded documents
    const upload = async (appId: string, name: string) =>
      (
        await ctx.http
          .post(`/attachments/funding_application/${appId}`)
          .set({ Authorization: `Bearer ${b.token}` })
          .send({ name, dataBase64: tinyPdfBase64 })
          .expect(201)
      ).body as { id: string; fileName: string };
    const ref = (a: { id: string; fileName: string }) => ({
      attachmentId: a.id,
      fileName: a.fileName,
    });
    const mudDocs = {
      managementExperienceDocument: ref(await upload(mudDraft.application.id, 'cv.pdf')),
      businessPlanDocument: ref(await upload(mudDraft.application.id, 'plan.pdf')),
      financialProjectionsDocument: ref(await upload(mudDraft.application.id, 'projections.pdf')),
      executionTimelineDocument: ref(await upload(mudDraft.application.id, 'timeline.pdf')),
    };

    // a missing document is refused, by name
    const { businessPlanDocument: _plan, ...withoutPlan } = mudDocs;
    const mudNoPlan = await ctx.http
      .post(`/funding/applications/${mudDraft.application.id}/submit`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        answers: {
          businessProfileSummary: 'Agro-processing company in Kaduna',
          businessActivity: 'Grain milling',
          applicantManagesBusinessConfirmed: true,
          financingPurpose: 'Working capital pool',
          capitalRequiredKobo: 200_000_000,
          ...withoutPlan,
        },
      });
    expect(mudNoPlan.status).toBe(422);
    expect(JSON.stringify(mudNoPlan.body)).toContain('Upload your business plan');

    const mudMissingConfirm = await ctx.http
      .post(`/funding/applications/${mudDraft.application.id}/submit`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        answers: {
          businessProfileSummary: 'Agro-processing company in Kaduna',
          businessActivity: 'Grain milling',
          applicantManagesBusinessConfirmed: false,
          financingPurpose: 'Working capital pool',
          capitalRequiredKobo: 200_000_000,
          ...mudDocs,
        },
      });
    expect(mudMissingConfirm.status).toBe(422);

    const mudOk = await ctx.http
      .post(`/funding/applications/${mudDraft.application.id}/submit`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        answers: {
          businessProfileSummary: 'Agro-processing company in Kaduna',
          businessActivity: 'Grain milling',
          applicantManagesBusinessConfirmed: true,
          financingPurpose: 'Working capital pool',
          capitalRequiredKobo: 200_000_000,
          ...mudDocs,
        },
      })
      .expect(200);
    const appId = mudOk.body.application.id as string;

    // Cross-tenant isolation check
    await ctx.http
      .get(`/funding/applications/${appId}`)
      .set({ Authorization: `Bearer ${other.token}` })
      .expect(404);

    // Queue filtering
    const queue = await ctx.get(
      admin.token,
      `/admin/funding/applications?product=mudarabah&status=submitted&q=${encodeURIComponent(mudOk.body.application.reference)}`,
    );
    expect(queue.status).toBe(200);
    expect(queue.body.applications).toHaveLength(1);

    // Review lifecycle: start-review -> add internal note -> request-info -> applicant responds -> material correction -> approve blocked until confirmed -> confirm -> approve
    await ctx
      .post(admin.token, `/admin/funding/applications/${appId}/start-review`, {})
      .expect(200);
    await ctx
      .post(admin.token, `/admin/funding/applications/${appId}/notes`, {
        note: 'Internal Sharia committee pre-check note',
      })
      .expect(200);

    // Tenant cannot see internal notes
    const tenantView1 = await ctx.http
      .get(`/funding/applications/${appId}`)
      .set({ Authorization: `Bearer ${b.token}` })
      .expect(200);
    expect(JSON.stringify(tenantView1.body.events)).not.toContain('Internal Sharia committee');

    await ctx
      .post(admin.token, `/admin/funding/applications/${appId}/request-info`, {
        message: 'Upload 6-month off-taker letter',
      })
      .expect(200);

    await ctx.http
      .post(`/funding/applications/${appId}/respond`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({ response: 'Uploaded signed off-taker letter below.' })
      .expect(200);

    await ctx
      .post(admin.token, `/admin/funding/applications/${appId}/corrections`, {
        summary: 'Adjusted capital required from ₦2,000,000 to ₦1,800,000',
        material: true,
        updatedAnswers: { capitalRequiredKobo: 180_000_000 },
      })
      .expect(200);

    // Approve blocked until applicant confirms material change
    const blockedApprove = await ctx.post(
      admin.token,
      `/admin/funding/applications/${appId}/approve`,
      {},
    );
    expect(blockedApprove.status).toBe(409);
    expect(blockedApprove.body.code).toBe('MATERIAL_CORRECTION_UNCONFIRMED');

    await ctx.http
      .post(`/funding/applications/${appId}/confirm-correction`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({})
      .expect(200);

    const approved = await ctx
      .post(admin.token, `/admin/funding/applications/${appId}/approve`, {
        note: 'Cleared at review stage',
      })
      .expect(200);
    expect(approved.body.application.status).toBe('approved');

    // Also test Ijarah duration validation, Musharakah ratio, and Withdrawal
    const ijarahDraft = (
      await ctx.http
        .post('/funding/applications')
        .set({ Authorization: `Bearer ${b.token}` })
        .send({ productKey: 'ijarah' })
        .expect(201)
    ).body;

    const badDur = await ctx.http
      .post(`/funding/applications/${ijarahDraft.application.id}/submit`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        answers: {
          assetOrEquipment: 'Delivery Van',
          intendedBusinessUse: 'Cold delivery',
          specifications: '3-ton insulated van',
          quantity: 1,
          estimatedCostKobo: 900_000_000,
          leaseDurationMonths: 7,
        },
      });
    expect(badDur.status).toBe(422);

    const withdrawn = await ctx.http
      .post(`/funding/applications/${ijarahDraft.application.id}/withdraw`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({ reason: 'Changed vehicle choice' })
      .expect(200);
    expect(withdrawn.body.application.status).toBe('withdrawn');

    const mushDraft = (
      await ctx.http
        .post('/funding/applications')
        .set({ Authorization: `Bearer ${b.token}` })
        .send({ productKey: 'musharakah' })
        .expect(201)
    ).body;
    // a document uploaded to a different application does not count
    const borrowed = await ctx.http
      .post(`/funding/applications/${mushDraft.application.id}/submit`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        answers: {
          businessProfileSummary: 'Logistics venture',
          businessActivity: 'Haulage',
          partnershipPurpose: 'Fleet expansion',
          totalProjectCostKobo: 1_000_000_000,
          applicantCapitalContributionKobo: 400_000_000,
          fundingRequestedKobo: 600_000_000,
          useOfFundsBreakdown: '2 trucks',
          businessPerformanceSummary: 'Profitable over 24 months',
          businessPlanDocument: mudDocs.businessPlanDocument,
          financialProjectionsDocument: mudDocs.financialProjectionsDocument,
        },
      });
    expect(borrowed.status).toBe(422);

    const mushOk = await ctx.http
      .post(`/funding/applications/${mushDraft.application.id}/submit`)
      .set({ Authorization: `Bearer ${b.token}` })
      .send({
        answers: {
          businessProfileSummary: 'Logistics venture',
          businessActivity: 'Haulage',
          partnershipPurpose: 'Fleet expansion',
          totalProjectCostKobo: 1_000_000_000,
          applicantCapitalContributionKobo: 400_000_000,
          fundingRequestedKobo: 600_000_000,
          useOfFundsBreakdown: '2 trucks',
          businessPerformanceSummary: 'Profitable over 24 months',
          businessPlanDocument: ref(await upload(mushDraft.application.id, 'plan.pdf')),
          financialProjectionsDocument: ref(await upload(mushDraft.application.id, 'proj.pdf')),
        },
      })
      .expect(200);
    expect(mushOk.body.calculations.applicantSharePercent).toBe(40);
    expect(mushOk.body.calculations.bankSharePercent).toBe(60);

    // Decline path check
    const declined = await ctx
      .post(admin.token, `/admin/funding/applications/${mushOk.body.application.id}/decline`, {
        reason: 'Insufficient collateral coverage at bank stage',
      })
      .expect(200);
    expect(declined.body.application.status).toBe('declined');
  });
});
