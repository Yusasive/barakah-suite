import { randomUUID } from 'node:crypto';
import { KYC_CRITERIA } from '@barakah/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

let P: Platform;

async function loginTenant(email: string): Promise<string> {
  const res = await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return res.body.accessToken as string;
}

/**
 * Seeds a tenant with 12+ weeks of posted income & expenditure, full VA reconciliation,
 * all 6 approved KYC checks, and a 30-day qualifying streak so BAI = 100 and eligibleToApply = true.
 */
async function makeEligibleTenant(tenantId: string, userId: string): Promise<void> {
  const today = new Date();
  const iso = (daysAgo: number) => {
    const d = new Date(today.getTime() - daysAgo * 86_400_000);
    return d.toISOString().slice(0, 10);
  };

  await P.asBusiness(tenantId, async (tx) => {
    // 1. Seed a contact (both customer & supplier), VA asset account, bank account, and import batch
    const custId = randomUUID();
    await tx.query(
      `INSERT INTO contacts (id, tenant_id, name, is_customer, is_supplier)
       VALUES ($1, $2, 'Eligible Partner', true, true)`,
      [custId, tenantId],
    );

    const vaAcctId = randomUUID();
    await tx.query(
      `INSERT INTO accounts (id, tenant_id, code, name, type)
       VALUES ($1, $2, '1099', 'VA Seed Account', 'asset')`,
      [vaAcctId, tenantId],
    );

    const bankId = randomUUID();
    await tx.query(
      `INSERT INTO bank_accounts (id, tenant_id, name, ledger_account_id)
       VALUES ($1, $2, 'Main VA', $3)`,
      [bankId, tenantId, vaAcctId],
    );

    const importId = randomUUID();
    await tx.query(
      `INSERT INTO bank_statement_imports (
         id, tenant_id, bank_account_id, source, lines_in_file, lines_added, lines_skipped, imported_by
       ) VALUES ($1, $2, $3, 'rows', 2, 2, 0, $4)`,
      [importId, tenantId, bankId, userId],
    );

    // 2. 14 weeks of posted sales invoices + receipts + posted bills (covering > 90 days history & 12/12 weeks)
    for (let w = 0; w <= 13; w++) {
      const d = iso(w * 7 + 1);
      await tx.query(
        `INSERT INTO sales_invoices (
           id, tenant_id, number, contact_id, status, issue_date, due_date,
           gross_total, discount_total, net_total, vat_total, total, issued_at, issued_by, created_by
         ) VALUES ($1, $2, $3, $4, 'issued', $5::date, $5::date, 100000, 0, 100000, 0, 100000, now(), $6, $6)`,
        [randomUUID(), tenantId, `INV-ELIG-${w}`, custId, d, userId],
      );
      await tx.query(
        `INSERT INTO receipts (
           id, tenant_id, number, contact_id, received_date, method, amount, entry_id, created_by
         ) VALUES ($1, $2, $3, $4, $5::date, 'bank_transfer', 100000, $6, $7)`,
        [randomUUID(), tenantId, `RCP-ELIG-${w}`, custId, d, randomUUID(), userId],
      );
      await tx.query(
        `INSERT INTO bills (
           id, tenant_id, number, contact_id, status, bill_date, due_date,
           gross_total, discount_total, net_total, vat_total, total, posted_at, posted_by, created_by
         ) VALUES ($1, $2, $3, $4, 'posted', $5::date, $5::date, 50000, 0, 50000, 0, 50000, now(), $6, $6)`,
        [randomUUID(), tenantId, `BILL-ELIG-${w}`, custId, d, userId],
      );
    }

    // 3. Reconciled VA statement lines >= recorded inflows & outflows
    await tx.query(
      `INSERT INTO bank_statement_lines (
         id, tenant_id, bank_account_id, import_id, txn_date, description, amount, fingerprint, booked_entry_id
       ) VALUES
         ($1, $2, $3, $4, $5::date, 'VA Inflows', 2000000, $6, $7),
         ($8, $2, $3, $4, $5::date, 'VA Outflows', -1000000, $9, $10)`,
      [
        randomUUID(),
        tenantId,
        bankId,
        importId,
        iso(2),
        `fp-in-${tenantId}`,
        randomUUID(),
        randomUUID(),
        `fp-out-${tenantId}`,
        randomUUID(),
      ],
    );

    // 4. Yesterday's snapshot with 29-day streak so today hits 30/30
    await tx.query(
      `INSERT INTO amanah_index_snapshots (
         tenant_id, snapshot_date, records_score, va_score, kyc_score,
         base_score, compliance_deduction, effective_score, readiness_band,
         compliance_classification, qualifying_streak_days, active_history_days,
         mandatory_kyc_complete, eligible_to_apply, application_locked
       ) VALUES ($1, $2::date, 40, 30, 30, 100, 0, 100, 'advanced', 'first_time_applicant', 29, 95, true, true, false)`,
      [tenantId, iso(1)],
    );
  });

  // 5. Submit & approve all 6 KYC criteria via real API / platform staff
  const admin = await P.staff('super_admin', 'KYC Approver');
  for (const c of KYC_CRITERIA) {
    await P.asBusiness(tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO kyc_verifications (tenant_id, criterion, status, reference_no, submitted_by, submitted_at)
         VALUES ($1, $2, 'pending', 'REF-OK', $3, now())
         ON CONFLICT (tenant_id, criterion) DO UPDATE SET status = 'pending'`,
        [tenantId, c.key, userId],
      );
    });
    await P.post(admin.token, `/admin/kyc/${tenantId}/${c.key}/review`, {
      decision: 'approved',
    }).expect(200);
  }
}

beforeAll(async () => {
  P = await bootPlatform();
});

afterAll(async () => {
  await P.close();
});

describe('M5-S3: AFCR, Financing Applications, Facilities, Repayments, Disputes & Four-Eyes Overrides', () => {
  it('manages partner institutions and enforces eligibility lock for ineligible tenants', async () => {
    const admin = await P.staff('finance', 'Finance Reviewer');
    const biz = await P.business(`Ineligible ${P.stamp}`, { confirm: true });
    const tenantToken = await loginTenant(biz.email);

    // Seeded partners are visible to tenant
    const pRes = await P.get(tenantToken, '/funding/partners').expect(200);
    expect(pRes.body.partners.length).toBeGreaterThanOrEqual(3);

    // Finance staff can create and update a partner
    const code = `ALT${P.stamp.slice(-5)}`;
    const created = await P.post(admin.token, '/admin/funding/partners', {
      name: `Alternative Bank ${P.stamp}`,
      code,
      institutionType: 'non_interest_bank',
      supportedStructures: ['murabahah', 'qard_hasan'],
      minAmountKobo: '10000000',
      maxAmountKobo: '5000000000',
    }).expect(201);
    expect(created.body.id).toBeTruthy();

    await P.http
      .patch(`/admin/funding/partners/${created.body.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ status: 'inactive' })
      .expect(200);

    // Ineligible tenant can save a draft, but submission fails with APPLICATION_LOCKED (409)
    const draft = await P.post(tenantToken, '/funding/applications', {
      fundingNeed: 'working_capital',
      facilityStructure: 'murabahah',
      title: 'Draft working capital request',
      purpose: 'Need stock for Ramadan seasonal inventory expansion.',
      requestedAmountKobo: '50000000',
      preferredTenureMonths: 6,
      submit: false,
    }).expect(201);
    expect(draft.body.status).toBe('draft');

    const blocked = await P.post(tenantToken, `/funding/applications/${draft.body.id}/submit`, {
      noticeAcknowledged: true,
      consentGranted: true,
    }).expect(409);
    expect(blocked.body.code).toBe('APPLICATION_LOCKED');
  });

  it('supports eligible submission, non-punitive rejection, disbursement, arrears locking, recovery countdown, disputes, and four-eyes overrides', async () => {
    const financeStaff = await P.staff('finance', 'Funding Officer');
    const superAdmin1 = await P.staff('super_admin', 'Super Admin One');
    const superAdmin2 = await P.staff('super_admin', 'Super Admin Two');

    const biz = await P.business(`Eligible ${P.stamp}`, { confirm: true });
    const otherBiz = await P.business(`Other ${P.stamp}`, { confirm: true });
    await makeEligibleTenant(biz.id, biz.userId);

    const tenantToken = await loginTenant(biz.email);
    const otherToken = await loginTenant(otherBiz.email);

    // Confirm eligibleToApply = true and effectiveScore = 100
    const summaryBefore = await P.get(tenantToken, '/amanah/summary').expect(200);
    expect(summaryBefore.body.score.effectiveScore).toBe(100);
    expect(summaryBefore.body.score.eligibleToApply).toBe(true);

    const partners = (await P.get(tenantToken, '/funding/partners').expect(200)).body.partners;
    const jaizId = partners[0].id as string;

    // 1. Submit App #1 and reject it (non-punitive)
    const app1 = await P.post(tenantToken, '/funding/applications', {
      partnerId: jaizId,
      fundingNeed: 'inventory_stock',
      facilityStructure: 'murabahah',
      title: 'Initial trade stock application',
      purpose: 'Purchase wholesale grains for Q1 distribution.',
      requestedAmountKobo: '200000000',
      preferredTenureMonths: 6,
      submit: true,
      noticeAcknowledged: true,
      consentGranted: true,
    }).expect(201);
    expect(app1.body.status).toBe('submitted');

    await P.post(financeStaff.token, `/admin/funding/applications/${app1.body.id}/review`, {
      action: 'reject',
      rejectionCategory: 'sector_exposure',
      decisionNote: 'Partner sector cap reached for this quarter.',
    }).expect(200);

    // Verify rejection did NOT lower BAI or lock applications
    const summaryAfterReject = await P.get(tenantToken, '/amanah/summary').expect(200);
    expect(summaryAfterReject.body.score.effectiveScore).toBe(100);
    expect(summaryAfterReject.body.score.complianceDeduction).toBe(0);
    expect(summaryAfterReject.body.score.eligibleToApply).toBe(true);

    // 2. Submit App #2, approve & disburse into Qard Hasan facility (rejects markup > 0)
    const app2 = await P.post(tenantToken, '/funding/applications', {
      partnerId: jaizId,
      fundingNeed: 'working_capital',
      facilityStructure: 'qard_hasan',
      title: 'Concessionary Qard Hasan working capital',
      purpose: 'Bridge working capital for supplier settlement.',
      requestedAmountKobo: '300000000',
      preferredTenureMonths: 3,
      submit: true,
      noticeAcknowledged: true,
      consentGranted: true,
    }).expect(201);

    await P.post(financeStaff.token, `/admin/funding/applications/${app2.body.id}/review`, {
      action: 'start_review',
    }).expect(200);
    await P.post(financeStaff.token, `/admin/funding/applications/${app2.body.id}/review`, {
      action: 'approve',
      decisionNote: 'Approved for Qard Hasan disbursement.',
    }).expect(200);

    // Qard Hasan refuses markup > 0
    await P.post(financeStaff.token, `/admin/funding/applications/${app2.body.id}/disburse`, {
      facilityRef: `QH-${P.stamp}`,
      partnerId: jaizId,
      facilityStructure: 'qard_hasan',
      principalAmountKobo: '300000000',
      markupAmountKobo: '10000',
      tenureMonths: 3,
      disbursedAt: '2026-10-01',
      firstDueDate: '2026-11-01',
    }).expect(400);

    // Disburse with 0 markup and an overdue first instalment (due 10 days ago)
    const daysAgoIso = (n: number) =>
      new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const futureIso = (n: number) =>
      new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

    const fac1 = await P.post(
      financeStaff.token,
      `/admin/funding/applications/${app2.body.id}/disburse`,
      {
        facilityRef: `QH-${P.stamp}`,
        partnerId: jaizId,
        facilityStructure: 'qard_hasan',
        principalAmountKobo: '300000000',
        markupAmountKobo: '0',
        tenureMonths: 3,
        disbursedAt: daysAgoIso(40),
        firstDueDate: daysAgoIso(10), // 10 days overdue -> -10 deduction (effective 90 >= 75, STILL LOCKED!)
      },
    ).expect(200);
    expect(fac1.body.status).toBe('active');

    // Verify active arrears lock even though effective score = 90 >= 75
    const summaryOverdue = await P.get(tenantToken, '/amanah/summary').expect(200);
    expect(summaryOverdue.body.score.complianceDeduction).toBe(10);
    expect(summaryOverdue.body.score.effectiveScore).toBe(90);
    expect(summaryOverdue.body.score.complianceClassification).toBe('non_compliant');
    expect(summaryOverdue.body.score.applicationLocked).toBe(true);
    expect(summaryOverdue.body.score.eligibleToApply).toBe(false);

    // Multi-facility max-severity rule: add a 2nd facility with 20 days overdue -> max deduction 20 (NOT 30)
    await P.post(financeStaff.token, '/admin/funding/facilities', {
      tenantId: biz.id,
      facilityRef: `MRB-${P.stamp}`,
      partnerId: jaizId,
      facilityStructure: 'murabahah',
      principalAmountKobo: '100000000',
      markupAmountKobo: '10000000',
      tenureMonths: 1,
      disbursedAt: daysAgoIso(50),
      firstDueDate: daysAgoIso(20),
    }).expect(201);

    const summaryMulti = await P.get(tenantToken, '/amanah/summary').expect(200);
    expect(summaryMulti.body.score.complianceDeduction).toBe(20);
    expect(summaryMulti.body.score.effectiveScore).toBe(80);

    // Cross-tenant isolation: otherBiz sees 0 facilities and 0 applications
    const otherOverview = await P.get(otherToken, '/funding/overview').expect(200);
    expect(otherOverview.body.applications).toHaveLength(0);
    expect(otherOverview.body.facilities).toHaveLength(0);

    // Fetch biz overview to get instalment IDs
    const ov = await P.get(tenantToken, '/funding/overview').expect(200);
    const qhFacility = ov.body.facilities.find((f: { facilityRef: string }) =>
      f.facilityRef.startsWith('QH-'),
    );
    const mrbFacility = ov.body.facilities.find((f: { facilityRef: string }) =>
      f.facilityRef.startsWith('MRB-'),
    );
    expect(qhFacility.repayments[0].effectiveStatus).toBe('overdue');

    // Tenant raises a dispute and finance resolves it
    const disp = await P.post(tenantToken, '/funding/disputes', {
      facilityId: mrbFacility.id,
      repaymentId: mrbFacility.repayments[0].id,
      category: 'payment_not_reflected',
      description: 'Bank transfer cleared yesterday under ref NIP-2026-8812.',
      evidenceReference: 'NIP-2026-8812',
    }).expect(201);

    await P.post(financeStaff.token, `/admin/funding/disputes/${disp.body.id}/resolve`, {
      status: 'upheld',
      resolutionNote: 'Confirmed with Jaiz settlement desk; verifying payment now.',
    }).expect(200);

    // Verify overdue instalments on both facilities -> lifts deduction, enters recovery period
    const todayStr = new Date().toISOString().slice(0, 10);
    await P.post(
      financeStaff.token,
      `/admin/funding/repayments/${mrbFacility.repayments[0].id}/verify`,
      {
        amountPaidKobo: mrbFacility.repayments[0].amountDueKobo,
        paidDate: todayStr,
        paymentReference: 'NIP-2026-8812',
      },
    ).expect(200);

    await P.post(
      financeStaff.token,
      `/admin/funding/repayments/${qhFacility.repayments[0].id}/verify`,
      {
        amountPaidKobo: qhFacility.repayments[0].amountDueKobo,
        paidDate: todayStr,
        paymentReference: 'NIP-2026-8813',
      },
    ).expect(200);

    // Note: QH instalments #2 and #3 are future-dated? Wait: firstDueDate was daysAgoIso(10), so #2 is +~20 days.
    // Let's verify deduction is now 0, classification is under_recovery, and lock persists!
    const summaryRecovered = await P.get(tenantToken, '/amanah/summary').expect(200);
    expect(summaryRecovered.body.score.complianceDeduction).toBe(0);
    expect(summaryRecovered.body.score.complianceClassification).toBe('under_recovery');
    expect(summaryRecovered.body.score.applicationLocked).toBe(true);
    expect(summaryRecovered.body.complianceState.recoveryDaysRemaining).toBeGreaterThan(0);

    // 3. Four-eyes manual AFCR override: Super Admin 1 requests waiver; cannot self-approve; finance cannot approve; Super Admin 2 approves!
    const adjReq = await P.post(superAdmin1.token, '/admin/funding/adjustments', {
      tenantId: biz.id,
      adjustmentType: 'waive_recovery',
      reason: 'Partner confirmed bank settlement lag caused the reported delay.',
      evidenceReference: 'JAIZ-MEMO-2026-44',
      payload: { recoveryEndsAt: null },
    }).expect(201);

    // Self-approval blocked (403 SAME_PERSON)
    const selfTry = await P.post(
      superAdmin1.token,
      `/admin/funding/adjustments/${adjReq.body.id}/decide`,
      {
        decision: 'approved',
      },
    ).expect(403);
    expect(selfTry.body.code).toBe('SAME_PERSON');

    // Finance staff blocked (403 FORBIDDEN — requires funding:approve_override)
    await P.post(financeStaff.token, `/admin/funding/adjustments/${adjReq.body.id}/decide`, {
      decision: 'approved',
    }).expect(403);

    // Second super admin approves
    await P.post(superAdmin2.token, `/admin/funding/adjustments/${adjReq.body.id}/decide`, {
      decision: 'approved',
      decisionNote: 'Evidence verified against partner memo.',
    }).expect(200);

    // Verify recovery lock cleared!
    const summaryAfterWaiver = await P.get(tenantToken, '/amanah/summary').expect(200);
    expect(summaryAfterWaiver.body.complianceState.recoveryEndsAt).toBeNull();
    expect(summaryAfterWaiver.body.score.complianceClassification).toBe('compliant');

    // Verify audit trail recorded the four-eyes approval
    const auditRes = await P.get(superAdmin2.token, '/admin/audit?limit=20').expect(200);
    expect(
      auditRes.body.entries.some(
        (e: { action: string; entityId: string }) =>
          e.action === 'afcr_adjustment_approved' && e.entityId === adjReq.body.id,
      ),
    ).toBe(true);

    // 4. Clean on-time facility completion yields 'proven'
    const cleanFac = await P.post(financeStaff.token, '/admin/funding/facilities', {
      tenantId: biz.id,
      facilityRef: `CLEAN-${P.stamp}`,
      partnerId: jaizId,
      facilityStructure: 'murabahah',
      principalAmountKobo: '50000000',
      markupAmountKobo: '5000000',
      tenureMonths: 1,
      disbursedAt: daysAgoIso(15),
      firstDueDate: futureIso(15),
    }).expect(201);

    const ov2 = await P.get(tenantToken, '/funding/overview').expect(200);
    const cleanRow = ov2.body.facilities.find((f: { id: string }) => f.id === cleanFac.body.id);
    await P.post(
      financeStaff.token,
      `/admin/funding/repayments/${cleanRow.repayments[0].id}/verify`,
      {
        amountPaidKobo: cleanRow.repayments[0].amountDueKobo,
        paidDate: todayStr,
        paymentReference: 'CLEAN-PAY-1',
      },
    ).expect(200);

    const summaryProven = await P.get(tenantToken, '/amanah/summary').expect(200);
    expect(summaryProven.body.score.complianceClassification).toBe('proven');
  });
});
