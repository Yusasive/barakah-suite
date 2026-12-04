import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

let P: Platform;

async function loginTenant(email: string): Promise<string> {
  const res = await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return res.body.accessToken as string;
}

describe('Comprehensive PRD — Global Search, Documents, Budgeting, QHSE & Full Procurement Suite', () => {
  beforeAll(async () => {
    P = await bootPlatform();
  });

  afterAll(async () => {
    await P.close();
  });

  it('enforces Documents repository versioning & RLS isolation, Global Search, Departmental Budgeting variance against posted journals, and QHSE incidents/audits', async () => {
    const bizA = await P.business(`Enterprise Alpha ${P.stamp}`, { confirm: true });
    const bizB = await P.business(`Enterprise Beta ${P.stamp}`, { confirm: true });
    const tokenA = await loginTenant(bizA.email);
    const tokenB = await loginTenant(bizB.email);

    // 1. Documents Repository + Version Control + Binary Download + Tenant Isolation
    const folder = await P.post(tokenA, '/documents/folders', {
      name: 'Policies & Compliance',
    }).expect(201);

    const v1Text = 'Barakah Compliance Charter v1';
    const doc = await P.post(tokenA, '/documents', {
      folderId: folder.body.id,
      title: `Compliance Charter ${P.stamp}`,
      fileName: 'charter.txt',
      mimeType: 'text/plain',
      contentBase64: Buffer.from(v1Text).toString('base64'),
      category: 'compliance',
      tags: ['iso', 'governance'],
    }).expect(201);
    expect(doc.body.version).toBe(1);

    const v2Text = 'Barakah Compliance Charter v2 — Updated';
    const docV2 = await P.post(tokenA, `/documents/${doc.body.id}/versions`, {
      fileName: 'charter-v2.txt',
      contentBase64: Buffer.from(v2Text).toString('base64'),
    }).expect(201);
    expect(docV2.body.version).toBe(2);

    const dl = await P.get(tokenA, `/documents/${doc.body.id}/download`).expect(200);
    expect(dl.text).toBe(v2Text);

    // Cross-tenant RLS isolation: Tenant B cannot list or download Tenant A's document
    const listB = await P.get(tokenB, '/documents').expect(200);
    expect(listB.body.documents).toHaveLength(0);
    await P.get(tokenB, `/documents/${doc.body.id}/download`).expect(404);

    // 2. Global Search (GET /dashboard/search?q=)
    const searchRes = await P.get(
      tokenA,
      `/dashboard/search?q=${encodeURIComponent(`Charter ${P.stamp}`)}`,
    ).expect(200);
    expect(
      (searchRes.body.results as Array<{ type: string; title: string }>).some(
        (r) => r.type === 'document' && r.title.includes(P.stamp),
      ),
    ).toBe(true);

    // 3. Departmental Budgeting + Ledger Journal Actuals + Variance + Revisions + Approval
    const dept = await P.post(tokenA, '/hr/departments', {
      code: 'OPS',
      name: 'Operations Department',
    }).expect(201);

    const accRes = await P.get(tokenA, '/accounting/accounts').expect(200);
    const accounts = (accRes.body.accounts ?? accRes.body) as Array<{
      id: string;
      code: string;
      type: string;
      subtype: string | null;
    }>;
    const expenseAcc = accounts.find((a) => a.type === 'expense' && a.subtype !== 'header')!;
    const cashOrAssetAcc = accounts.find((a) => a.type === 'asset' && a.subtype !== 'header')!;
    expect(expenseAcc).toBeTruthy();
    expect(cashOrAssetAcc).toBeTruthy();

    const year = new Date().getUTCFullYear();
    const bPeriod = await P.post(tokenA, '/budgeting/periods', {
      name: `FY ${year} Operating`,
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
      status: 'open',
    }).expect(201);

    const budget = await P.post(tokenA, '/budgeting/budgets', {
      periodId: bPeriod.body.id,
      departmentId: dept.body.id,
      accountId: expenseAcc.id,
      categoryLabel: 'Operations Overhead',
      budgetAmountKobo: '10000000', // N100,000
    }).expect(201);

    // Post a balanced manual journal debiting expenseAcc by 2,500,000 kobo (N25,000)
    const today = new Date().toISOString().slice(0, 10);
    await P.put(tokenA, '/workflow/settings/journal', { separationOfDuties: false }).expect(204);
    const jDoc = await P.post(tokenA, '/accounting/journals', {
      date: today,
      memo: 'Operations utilities spend',
      lines: [
        { accountId: expenseAcc.id, debit: '2500000' },
        { accountId: cashOrAssetAcc.id, credit: '2500000' },
      ],
    }).expect(201);
    await P.post(tokenA, `/workflow/instances/${jDoc.body.workflowId}/submit`, {}).expect(200);
    await P.post(tokenA, `/workflow/instances/${jDoc.body.workflowId}/approve`, {}).expect(200);
    await P.post(tokenA, `/accounting/journals/${jDoc.body.id}/post`, {}).expect(200);

    const sum1 = await P.get(tokenA, `/budgeting/summary?periodId=${bPeriod.body.id}`).expect(200);
    expect(sum1.body.totals.budgetAmountKobo).toBe('10000000');
    expect(sum1.body.totals.actualAmountKobo).toBe('2500000');
    expect(sum1.body.totals.varianceKobo).toBe('7500000');
    expect(sum1.body.totals.utilizationPct).toBe(25);

    const rev = await P.post(tokenA, `/budgeting/budgets/${budget.body.id}/revise`, {
      newAmountKobo: '12500000',
      reason: 'Expanded logistics shift',
    }).expect(201);
    expect(rev.body.revision_no).toBe(2);

    const appB = await P.post(tokenA, `/budgeting/budgets/${budget.body.id}/approve`, {}).expect(
      201,
    );
    expect(appB.body.status).toBe('approved');

    // 4. QHSE Incidents + CAPA + Audits
    const inc = await P.post(tokenA, '/qhse/incidents', {
      title: 'Forklift aisle near-miss',
      incidentType: 'near_miss',
      severity: 'high',
      occurredAt: today,
      location: 'Main Warehouse Bay B',
      description: 'Pallet stacked near walkway clearance zone',
    }).expect(201);

    const incUpdated = await P.http
      .patch(`/qhse/incidents/${inc.body.id}`)
      .set({ Authorization: `Bearer ${tokenA}` })
      .send({
        status: 'closed',
        rootCause: 'Floor markings faded near bay B',
        correctiveAction: 'Repainted safety lines and briefed forklift crew',
        actionOwner: 'Safety Lead',
      })
      .expect(200);
    expect(incUpdated.body.status).toBe('closed');

    const aud = await P.post(tokenA, '/qhse/audits', {
      title: 'Q3 Fire & Warehouse Inspection',
      scope: 'Lagos Main Depot',
      criteria: 'ISO 45001',
      auditorName: 'Ibrahim Musa',
      auditDate: today,
    }).expect(201);

    const audDone = await P.http
      .patch(`/qhse/audits/${aud.body.id}`)
      .set({ Authorization: `Bearer ${tokenA}` })
      .send({ status: 'completed', nonConformitiesCount: 1, findings: '1 extinguisher tagged' })
      .expect(200);
    expect(audDone.body.status).toBe('completed');
  });

  it('executes Full Procurement Suite: RFQs + quotes, Purchase Orders, partial GRN + over-receipt 409 block + completion, contracts, evaluations & sealed bidding mask/open/award', async () => {
    const biz = await P.business(`Procurement Co ${P.stamp}`, { confirm: true });
    const token = await loginTenant(biz.email);
    const today = new Date().toISOString().slice(0, 10);

    const sup1 = await P.post(token, '/accounting/contacts', {
      name: `Northern Logistics Ltd ${P.stamp}`,
      isSupplier: true,
    }).expect(201);
    const sup2 = await P.post(token, '/accounting/contacts', {
      name: `Southern Supplies Ltd ${P.stamp}`,
      isSupplier: true,
    }).expect(201);

    const whRes = await P.get(token, '/inventory/warehouses').expect(200);
    const warehouses = (whRes.body.warehouses ?? whRes.body) as Array<{ id: string }>;
    const warehouseId = warehouses[0]!.id;

    // 1. RFQ & Quotes
    const rfq = await P.post(token, '/procurement/rfqs', {
      title: 'Thermal Label Printers Procurement',
      responseDeadline: '2026-12-31',
      items: [{ description: 'Thermal Printer ZT230', quantity: 10, unit: 'pcs' }],
      invitedVendors: [{ contactId: sup1.body.id, name: 'Northern Logistics Ltd' }],
    }).expect(201);

    await P.post(token, `/procurement/rfqs/${rfq.body.id}/quotes`, {
      contactId: sup1.body.id,
      quotedAmountKobo: '50000000',
      validUntil: '2026-12-31',
      notes: 'Includes 1 year onsite warranty',
    }).expect(201);

    const rfqList = await P.get(token, '/procurement/rfqs').expect(200);
    const foundRfq = (
      rfqList.body.rfqs as Array<{ id: string; status: string; quotes: unknown[] }>
    ).find((r) => r.id === rfq.body.id);
    expect(foundRfq?.status).toBe('responded');
    expect(foundRfq?.quotes).toHaveLength(1);

    // 2. Purchase Order (10 units) & Goods Receipts (partial 6 -> over-receipt 5 blocked -> remaining 4 -> completed)
    const po = await P.post(token, '/procurement/purchase-orders', {
      rfqId: rfq.body.id,
      contactId: sup1.body.id,
      orderDate: today,
      expectedDate: '2026-12-31',
      items: [{ description: 'Thermal Printer ZT230', orderedQty: 10, unitPriceKobo: '5000000' }],
    }).expect(201);
    expect(po.body.total_kobo).toBe('50000000');

    const grn1 = await P.post(token, '/procurement/goods-receipts', {
      poId: po.body.id,
      warehouseId,
      receivedDate: today,
      items: [{ lineIdx: 0, receivedQty: 6, acceptedQty: 6, rejectedQty: 0 }],
    }).expect(201);
    expect(grn1.body.po_status).toBe('partially_received');

    // Over-receipt must fail with 409 OVER_RECEIPT (6 + 5 > 10)
    const overGrn = await P.post(token, '/procurement/goods-receipts', {
      poId: po.body.id,
      warehouseId,
      receivedDate: today,
      items: [{ lineIdx: 0, receivedQty: 5, acceptedQty: 5, rejectedQty: 0 }],
    }).expect(409);
    expect(overGrn.body.code).toBe('OVER_RECEIPT');

    const grn2 = await P.post(token, '/procurement/goods-receipts', {
      poId: po.body.id,
      warehouseId,
      receivedDate: today,
      items: [{ lineIdx: 0, receivedQty: 4, acceptedQty: 4, rejectedQty: 0 }],
    }).expect(201);
    expect(grn2.body.po_status).toBe('completed');

    // 3. Supplier Contract & Evaluation
    const pContract = await P.post(token, '/procurement/contracts', {
      contactId: sup1.body.id,
      title: 'Annual Hardware SLA',
      scope: 'Preventive maintenance and thermal supplies',
      valueKobo: '50000000',
      startDate: today,
      endDate: '2027-12-31',
      ownerName: 'Procurement Lead',
    }).expect(201);
    expect(pContract.body.status).toBe('active');

    const evaluation = await P.post(token, '/procurement/evaluations', {
      rfqId: rfq.body.id,
      contactId: sup1.body.id,
      evaluatorName: 'Supply Chain Manager',
      criteriaScores: [
        { criterion: 'Price', weightPct: 40, score: 90 },
        { criterion: 'Quality & SLA', weightPct: 60, score: 80 },
      ],
      recommendation: 'Retain as Tier-1 vendor',
      evaluatedAt: today,
    }).expect(201);
    expect(Number(evaluation.body.total_score)).toBe(84);

    // 4. Sealed Bidding Confidentiality & Opening -> Award
    const bid = await P.post(token, '/procurement/biddings', {
      title: 'National Cold-Chain Fleet Tender',
      description: 'Supply of 5 refrigerated vans',
      deadline: '2026-12-31T17:00:00Z',
    }).expect(201);

    await P.post(token, `/procurement/biddings/${bid.body.id}/submissions`, {
      contactId: sup1.body.id,
      amountKobo: '15000000000',
      proposal: 'Option A — 60-day delivery',
    }).expect(201);
    await P.post(token, `/procurement/biddings/${bid.body.id}/submissions`, {
      contactId: sup2.body.id,
      amountKobo: '14200000000',
      proposal: 'Option B — 45-day delivery',
    }).expect(201);

    // While status === 'open', bid amounts & proposals MUST be sealed/masked!
    const beforeOpen = await P.get(token, '/procurement/biddings').expect(200);
    const sealedBid = (
      beforeOpen.body.biddings as Array<{
        id: string;
        status: string;
        submissions: Array<{ sealed: boolean; amountKobo: string | null; proposal: string }>;
      }>
    ).find((b) => b.id === bid.body.id)!;
    expect(sealedBid.status).toBe('open');
    expect(sealedBid.submissions).toHaveLength(2);
    expect(sealedBid.submissions.every((s) => s.sealed && s.amountKobo === null)).toBe(true);
    expect(sealedBid.submissions[0]!.proposal).toBe('Sealed until bid opening');

    // Open bids -> reveal amounts & proposals
    await P.post(token, `/procurement/biddings/${bid.body.id}/open`, {}).expect(201);

    // Cannot submit after opening
    await P.post(token, `/procurement/biddings/${bid.body.id}/submissions`, {
      contactId: sup1.body.id,
      amountKobo: '13000000000',
      proposal: 'Late bid',
    }).expect(409);

    const afterOpen = await P.get(token, '/procurement/biddings').expect(200);
    const openedBid = (
      afterOpen.body.biddings as Array<{
        id: string;
        status: string;
        submissions: Array<{ sealed: boolean; amountKobo: string | null; proposal: string }>;
      }>
    ).find((b) => b.id === bid.body.id)!;
    expect(openedBid.status).toBe('opened');
    expect(openedBid.submissions.every((s) => !s.sealed && s.amountKobo !== null)).toBe(true);
    expect(openedBid.submissions[1]!.amountKobo).toBe('14200000000');

    // Award tender
    const awarded = await P.post(token, `/procurement/biddings/${bid.body.id}/award`, {
      contactId: sup2.body.id,
    }).expect(201);
    expect(awarded.body.status).toBe('awarded');
    expect(awarded.body.awarded_to_id).toBe(sup2.body.id);
  });
});
