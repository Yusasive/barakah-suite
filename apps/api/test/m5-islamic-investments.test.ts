import { randomUUID } from 'node:crypto';
import { KYC_CRITERIA } from '@barakah/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

let P: Platform;

async function loginTenant(email: string): Promise<string> {
  const res = await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return res.body.accessToken as string;
}

async function approveAllKyc(tenantId: string, userId: string) {
  const admin = await P.staff('super_admin', 'Islamic Test KYC Admin');
  for (const c of KYC_CRITERIA) {
    await P.asBusiness(tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO kyc_verifications (tenant_id, criterion, status, reference_no, submitted_by, submitted_at)
         VALUES ($1, $2, 'pending', 'INV-KYC-OK', $3, now())
         ON CONFLICT (tenant_id, criterion) DO UPDATE SET status = 'pending'`,
        [tenantId, c.key, userId],
      );
    });
    await P.post(admin.token, `/admin/kyc/${tenantId}/${c.key}/review`, {
      decision: 'approved',
    }).expect(200);
  }
}

describe('PRD Modules 13 & 14: Islamic Finance Layer & Investments', () => {
  beforeAll(async () => {
    P = await bootPlatform();
  });

  afterAll(async () => {
    await P.close();
  });

  it('runs end-to-end Zakah accrual & payment, Funds/Donors/Campaigns/Donations + PDF receipts, Separation-of-Duties Disbursements, Waqf capital preservation, 0% Qard Hasan, and Purification', async () => {
    const biz = await P.business(`Amanah Foundation ${P.stamp}`, { confirm: true });
    const user1Token = await loginTenant(biz.email);
    const today = new Date().toISOString().slice(0, 10);

    // 1. Invite & accept a second Owner/Approver for separation-of-duties verification
    const rolesRes = await P.get(user1Token, '/org/roles').expect(200);
    const ownerRole = (rolesRes.body.roles as Array<{ id: string; key: string }>).find(
      (r) => r.key === 'owner',
    )!;
    const approverEmail = `approver.${P.stamp}@dir.test`;
    await P.post(user1Token, '/org/invitations', {
      email: approverEmail,
      roleId: ownerRole.id,
    }).expect(201);
    const inviteToken = P.mail.last('invitation', approverEmail)!.token;
    await P.http
      .post('/org/invitations/accept')
      .send({ token: inviteToken, name: 'Second Approver', password: PASSWORD })
      .expect(201);
    const user2Token = await loginTenant(approverEmail);

    // 2. Zakah settings, manual assessment above Nisab, approve (accrual GL), payment (settlement GL), and PDF cert
    await P.http
      .patch('/islamic/zakah/settings')
      .set({ Authorization: `Bearer ${user1Token}` })
      .send({ nisabStandard: 'gold', accrualEnabled: true, rateBps: 250 })
      .expect(200);

    const assess = await P.post(user1Token, '/islamic/zakah/assessments', {
      mode: 'manual',
      assessmentDate: today,
      nisabStandard: 'gold',
      cashAndBankKobo: '1000000000', // 10,000,000 NGN -> 2.5% = 25,000,000 kobo
      receivablesKobo: '0',
      inventoryKobo: '0',
      shortTermInvestmentsKobo: '0',
      deductibleLiabilitiesKobo: '0',
      overrideReason: 'Annual audited Zakah position',
    }).expect(201);
    expect(assess.body.zakahDueKobo).toBe('25000000');

    const approvedZakah = await P.post(
      user1Token,
      `/islamic/zakah/assessments/${assess.body.id}/approve`,
      {},
    ).expect(201);
    expect(approvedZakah.body.accrualEntryId).toBeTruthy();

    const paidZakah = await P.post(
      user1Token,
      `/islamic/zakah/assessments/${assess.body.id}/payments`,
      {
        amountKobo: '25000000',
        paidDate: today,
        method: 'bank_transfer',
        recipientName: 'Local Zakah Distribution Board',
      },
    ).expect(201);
    expect(paidZakah.body.status).toBe('paid');

    const certPdf = await P.get(
      user1Token,
      `/islamic/zakah/assessments/${assess.body.id}/certificate.pdf`,
    ).expect(200);
    expect(certPdf.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(certPdf.body).toString('latin1')).toContain('%PDF');

    // The calculator's working, as a PDF and as a Word document, worked out again on the server
    const calc = (format: string, values: Record<string, string>) =>
      P.http
        .post('/islamic/zakah/calculator/export')
        .set({ Authorization: `Bearer ${user1Token}` })
        .send({ format, standard: 'gold', values })
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
    const calcPdf = await calc('pdf', { cash: '3000000000', payables: '0' }).expect(200);
    expect(calcPdf.headers['content-type']).toContain('application/pdf');
    expect(calcPdf.headers['content-disposition']).toMatch(/zakah-calculation-.*\.pdf/);
    expect((calcPdf.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const calcDoc = await calc('doc', { cash: '3000000000', wages: '1000000000' }).expect(200);
    expect(calcDoc.headers['content-type']).toContain('application/msword');
    const docText = (calcDoc.body as Buffer).toString('utf8');
    expect(docText).toContain('Zakah calculation');
    expect(docText).toContain('NGN 30,000,000.00'); // cash
    expect(docText).toContain('NGN 20,000,000.00'); // net after NGN 10m wages
    await P.http
      .post('/islamic/zakah/calculator/export')
      .set({ Authorization: `Bearer ${user1Token}` })
      .send({ format: 'pdf', values: { cash: '-5' } })
      .expect(400);

    // 3. Funds, Anonymous Donors, Campaigns, Donations + PDF Receipt + Report
    const fundRes = await P.post(user1Token, '/islamic/funds', {
      code: `SDQ${P.stamp.slice(-4)}`,
      name: 'Orphan Welfare Restricted Fund',
      fundType: 'sadaqah',
      purpose: 'Direct tuition & feeding support',
      restricted: true,
      openingBalanceKobo: '0',
    }).expect(201);
    const fundId = fundRes.body.id as string;

    const donorRes = await P.post(user1Token, '/islamic/donors', {
      donorType: 'individual',
      name: 'Hidden Generous Donor',
      email: 'donor@example.ng',
      anonymous: true,
    }).expect(201);

    const campRes = await P.post(user1Token, '/islamic/campaigns', {
      fundId,
      name: 'Back to School Appeal',
      targetAmountKobo: '5000000',
      startDate: today,
    }).expect(201);

    const donRes = await P.post(user1Token, '/islamic/donations', {
      donorId: donorRes.body.id,
      fundId,
      campaignId: campRes.body.id,
      amountKobo: '1000000',
      donationDate: today,
      method: 'bank_transfer',
    }).expect(201);
    expect(donRes.body.receiptNo).toBeTruthy();

    const receiptPdf = await P.get(
      user1Token,
      `/islamic/donations/${donRes.body.id}/receipt.pdf`,
    ).expect(200);
    expect(receiptPdf.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(receiptPdf.body).toString('latin1')).toContain('%PDF');

    const movementReport = await P.get(user1Token, '/islamic/funds/report').expect(200);
    const targetFundRow = (
      movementReport.body.funds as Array<{ id: string; closingBalanceKobo: string }>
    ).find((f) => f.id === fundId);
    expect(targetFundRow?.closingBalanceKobo).toBe('1000000');

    // 4. Beneficiaries & Disbursements: Balance Cap + Separation of Duties
    const benRes = await P.post(user1Token, '/islamic/beneficiaries', {
      name: 'Fatima Yusuf Household',
      category: 'miskin',
      householdSize: 4,
    }).expect(201);

    // Over-balance disbursement blocked
    await P.post(user1Token, '/islamic/disbursements', {
      fundId,
      beneficiaryId: benRes.body.id,
      amountKobo: '2000000',
      purpose: 'Overdrawn grant attempt',
      disbursementDate: today,
      method: 'bank_transfer',
    }).expect(409);

    // Valid disbursement requested by User 1
    const disbRes = await P.post(user1Token, '/islamic/disbursements', {
      fundId,
      beneficiaryId: benRes.body.id,
      amountKobo: '400000',
      purpose: 'School term fees',
      disbursementDate: today,
      method: 'bank_transfer',
    }).expect(201);

    // Requester cannot self-approve (separation of duties!)
    await P.post(user1Token, `/islamic/disbursements/${disbRes.body.id}/decide`, {
      decision: 'approved',
      note: 'Attempting self approval',
    }).expect(403);

    // Second user approves and pays
    await P.post(user2Token, `/islamic/disbursements/${disbRes.body.id}/decide`, {
      decision: 'approved',
      note: 'Verified household need',
    }).expect(201);
    const paidDisb = await P.post(
      user2Token,
      `/islamic/disbursements/${disbRes.body.id}/pay`,
      {},
    ).expect(201);
    expect(paidDisb.body.status).toBe('paid');

    // 5. Waqf Asset Register: capital preservation blocks distribution exceeding net income
    const waqfRes = await P.post(user1Token, '/islamic/waqf/assets', {
      assetCode: `WQF-${P.stamp.slice(-4)}`,
      name: 'Kano Endowment Shop Complex',
      assetType: 'building',
      capitalValueKobo: '50000000',
      purpose: 'Clean water boreholes',
      acquiredDate: today,
    }).expect(201);

    await P.post(user1Token, `/islamic/waqf/assets/${waqfRes.body.id}/transactions`, {
      txnType: 'income',
      amountKobo: '300000',
      txnDate: today,
      description: 'Annual shop rent',
    }).expect(201);

    // Cannot distribute 500,000 when distributable net income is only 300,000 (protects capital corpus)
    await P.post(user1Token, `/islamic/waqf/assets/${waqfRes.body.id}/transactions`, {
      txnType: 'distribution',
      amountKobo: '500000',
      txnDate: today,
      description: 'Excess corpus invasion attempt',
    }).expect(409);

    await P.post(user1Token, `/islamic/waqf/assets/${waqfRes.body.id}/transactions`, {
      txnType: 'distribution',
      amountKobo: '250000',
      txnDate: today,
      description: 'Borehole maintenance distribution',
    }).expect(201);

    // 6. Qard Hasan: strict zero-profit benevolent loan & repayment
    await P.post(user1Token, '/islamic/qard-hasan', {
      beneficiaryId: benRes.body.id,
      principalKobo: '600000',
      tenureMonths: 3,
      disbursedDate: today,
      firstDueDate: today,
      purpose: 'Micro-trade sewing machine',
      interestRate: 5, // disallowed by strict schema!
    }).expect(400);

    const qhRes = await P.post(user1Token, '/islamic/qard-hasan', {
      beneficiaryId: benRes.body.id,
      principalKobo: '600000',
      tenureMonths: 3,
      disbursedDate: today,
      firstDueDate: today,
      purpose: 'Micro-trade sewing machine',
    }).expect(201);

    const qhRepay = await P.post(user1Token, `/islamic/qard-hasan/${qhRes.body.id}/repayments`, {
      amountKobo: '200000',
      paidDate: today,
      method: 'cash',
    }).expect(201);
    expect(qhRepay.body.outstandingKobo).toBe('400000');

    // 7. Shariah Purification Account: cap disbursement at unpurified balance
    await P.post(user1Token, '/islamic/purification', {
      direction: 'inflow',
      amountKobo: '100000',
      entryDate: today,
      sourceOrRecipient: 'Accidental commercial interest credit',
      notes: 'Quarantined non-compliant bank interest',
      method: 'bank_transfer',
    }).expect(201);

    await P.post(user1Token, '/islamic/purification', {
      direction: 'disbursement',
      amountKobo: '150000',
      entryDate: today,
      sourceOrRecipient: 'Charity Hospital',
      notes: 'Exceeds quarantined balance',
      method: 'bank_transfer',
    }).expect(409);

    await P.post(user1Token, '/islamic/purification', {
      direction: 'disbursement',
      amountKobo: '100000',
      entryDate: today,
      sourceOrRecipient: 'Charity Hospital',
      notes: 'Full purification charity transfer',
      method: 'bank_transfer',
    }).expect(201);
  });

  it('enforces mandatory regulatory compliance sign-off, KYC eligibility gating, and oversubscription protection on Investments (INVST-001..007)', async () => {
    const admin = await P.staff('super_admin', 'Investment Admin');
    const biz = await P.business(`Sukuk Investor Co ${P.stamp}`, { confirm: true });
    const tenantToken = await loginTenant(biz.email);
    const today = new Date().toISOString().slice(0, 10);
    const end = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);

    // 1. Admin creates draft listing (unsigned)
    const createRes = await P.post(admin.token, '/admin/investments/listings', {
      title: `Halal Agro Sukuk Tranche ${P.stamp}`,
      description: 'Asset-backed Musharakah & Sukuk agricultural storage expansion.',
      listingType: 'sukuk',
      issuer: 'Lotus Capital Ethical SPV',
      sector: 'Agriculture',
      geography: 'Nigeria',
      minimumAmountKobo: '500000',
      targetAmountKobo: '2000000',
      allowOversubscription: false,
      expectedReturnBps: 1450,
      riskLevel: 'moderate',
      riskDisclosure: 'Capital is at risk; returns depend on actual commodity lease performance.',
      startDate: today,
      endDate: end,
      minAmanahScore: 0,
      requireKyc: true,
    }).expect(201);
    const listingId = createRes.body.id as string;

    // Publishing BEFORE regulatory compliance sign-off must be blocked (both service & CHECK constraint)
    await P.post(admin.token, `/admin/investments/listings/${listingId}/publish`, {}).expect(409);

    // 2. Sign off & publish
    await P.post(admin.token, `/admin/investments/listings/${listingId}/sign-off`, {
      regulatorySignoffRef: `SEC-FRACE-${P.stamp}`,
    }).expect(200);
    await P.post(admin.token, `/admin/investments/listings/${listingId}/publish`, {}).expect(200);

    // 3. Before KYC approval, tenant sees eligible: false and application is blocked
    const listBeforeKyc = await P.get(tenantToken, '/investments/listings').expect(200);
    const foundBefore = (
      listBeforeKyc.body.listings as Array<{ id: string; eligible: boolean }>
    ).find((l) => l.id === listingId);
    expect(foundBefore?.eligible).toBe(false);

    await P.post(tenantToken, '/investments/applications', {
      listingId,
      amountKobo: '1000000',
      riskDisclosureAcknowledged: true,
    }).expect(409);

    // 4. Approve tenant KYC -> now eligible!
    await approveAllKyc(biz.id, biz.userId);

    const listAfterKyc = await P.get(tenantToken, '/investments/listings').expect(200);
    const foundAfter = (
      listAfterKyc.body.listings as Array<{ id: string; eligible: boolean }>
    ).find((l) => l.id === listingId);
    expect(foundAfter?.eligible).toBe(true);

    // Valid application of 1,500,000 kobo succeeds and admin approves
    const app1 = await P.post(tenantToken, '/investments/applications', {
      listingId,
      amountKobo: '1500000',
      riskDisclosureAcknowledged: true,
    }).expect(201);
    await P.post(admin.token, `/admin/investments/applications/${app1.body.id}/review`, {
      status: 'approved',
      reviewerNote: 'KYC & tranche verified.',
    }).expect(200);

    // 5. Oversubscription attempt (remaining capacity = 500,000 kobo, requesting 600,000) is blocked!
    await P.post(tenantToken, '/investments/applications', {
      listingId,
      amountKobo: '600000',
      riskDisclosureAcknowledged: true,
    }).expect(409);

    // Clean check: second application for exact remaining 500,000 fills tranche to fully_subscribed
    const app2 = await P.post(tenantToken, '/investments/applications', {
      listingId,
      amountKobo: '500000',
      riskDisclosureAcknowledged: true,
    }).expect(201);
    await P.post(admin.token, `/admin/investments/applications/${app2.body.id}/review`, {
      status: 'approved',
    }).expect(200);

    const checkFinal = await P.pool.query<{ status: string; subscribed_amount_kobo: string }>(
      `SELECT status, subscribed_amount_kobo::text FROM investment_listings WHERE id = $1`,
      [listingId],
    );
    expect(checkFinal.rows[0]?.status).toBe('fully_subscribed');
    expect(checkFinal.rows[0]?.subscribed_amount_kobo).toBe('2000000');

    // Avoid unused import warning while ensuring randomUUID is available if needed
    expect(randomUUID()).toHaveLength(36);
  });

  it('lists ethical investment providers, and takes requests only where there is an agreement', async () => {
    const admin = await P.staff('super_admin', 'Provider Admin');
    const biz = await P.business(`Provider Seeker ${P.stamp}`, { confirm: true });
    const token = await loginTenant(biz.email);

    const listed = await P.post(admin.token, '/admin/investments/providers', {
      name: `Directory Only Fund ${P.stamp}`,
      kind: 'fund_manager',
      regulator: 'SEC Nigeria',
      website: 'https://example.org',
      products: [{ name: 'Halal Equity Fund', type: 'Mutual fund' }],
    }).expect(201);
    const takes = await P.post(admin.token, '/admin/investments/providers', {
      name: `Referral Partner ${P.stamp}`,
      kind: 'bank',
      integrationStatus: 'referral',
    }).expect(201);
    await P.post(admin.token, '/admin/investments/providers', {
      name: `Directory Only Fund ${P.stamp}`,
      kind: 'other',
    }).expect(409);

    const seen = (await P.get(token, '/investments/providers').expect(200)).body
      .providers as Array<{
      id: string;
      products: unknown[];
    }>;
    expect(seen.find((p) => p.id === listed.body.id)?.products).toHaveLength(1);

    // directory-only providers are reached through their own website
    await P.post(token, '/investments/referrals', {
      providerId: listed.body.id,
      contactName: 'Amina Bello',
    }).expect(409);
    await P.post(token, '/investments/referrals', {
      providerId: takes.body.id,
      contactName: 'Amina Bello',
      amountKobo: '50000000',
      message: 'Interested in a 12-month deposit',
    }).expect(201);
    const mine = (await P.get(token, '/investments/referrals').expect(200)).body.referrals;
    expect(mine).toHaveLength(1);
    expect(mine[0].status).toBe('sent');

    const queue = (await P.get(admin.token, '/admin/investments/referrals').expect(200)).body
      .referrals as Array<{ id: string; tenant_id: string }>;
    const ref = queue.find((r) => r.tenant_id === biz.id)!;
    await P.post(admin.token, `/admin/investments/referrals/${ref.id}`, {
      status: 'in_touch',
      staffNote: 'Their relationship manager will call this week',
    }).expect(200);
    const after = (await P.get(token, '/investments/referrals').expect(200)).body.referrals;
    expect(after[0]).toMatchObject({
      status: 'in_touch',
      staff_note: expect.stringMatching(/call/),
    });

    // hidden providers disappear for businesses
    await P.post(admin.token, `/admin/investments/providers/${listed.body.id}`, {
      isActive: false,
    }).expect(200);
    const again = (await P.get(token, '/investments/providers').expect(200)).body
      .providers as Array<{
      id: string;
    }>;
    expect(again.some((p) => p.id === listed.body.id)).toBe(false);
  });
});
