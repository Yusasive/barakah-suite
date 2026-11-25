import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { lagosDate } from '../src/accounting/sales.service.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { DbService } from '../src/db/db.service.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let n = 0;
const PASSWORD = 'Harmattan-wind-2026';
const TODAY = lagosDate(new Date());
const CUR_YEAR = Number(TODAY.slice(0, 4));
const CUR_MONTH = Number(TODAY.slice(5, 7));

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .compile();
  app = mod.createNestApplication();
  await app.init();
  http = request(app.getHttpServer());
  db = app.get(DbService);
});

afterAll(async () => {
  await app.close();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
interface Co {
  tenantId: string;
  userId: string;
  token: string;
}

async function company(): Promise<Co> {
  const email = `fa${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Fixed Assets Co',
      ownerName: 'FA Owner',
      email,
      phone: '+234 803 000 0000',
      password: PASSWORD,
    })
    .expect(201);
  await http
    .post('/auth/verify-email')
    .send({ token: mail.last('verify_email', email)!.token })
    .expect(204);
  const l = await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { tenantId: r.body.tenantId, userId: r.body.userId, token: l.body.accessToken };
}

const get = (c: Co, path: string) => http.get(path).set(bearer(c.token));
const post = (c: Co, path: string, body: object) => http.post(path).set(bearer(c.token)).send(body);

describe('Fixed Assets module (M4-S5)', () => {
  it('capitalises assets, runs idempotent monthly depreciation, logs maintenance & transfer, disposes with gain/loss, and exports summary', async () => {
    const c = await company();

    // 1. Default categories seeded lazily
    const cats = (await get(c, '/assets/categories').expect(200)).body.categories;
    const itCat = cats.find((x: { code: string }) => x.code === 'IT');
    expect(itCat.usefulLifeMonths).toBe(36);

    // 2. Register asset with manual capitalisation (DR 1600 / CR 1110)
    const asset = (
      await post(c, '/assets', {
        code: 'FA-LAP-01',
        name: 'MacBook Pro 16',
        categoryId: itCat.id,
        purchaseDate: TODAY,
        purchaseCost: '36000000', // ₦360,000 -> ₦10,000/month straight line
        location: 'Lagos HQ',
        postCapitalisation: true,
      }).expect(201)
    ).body;
    expect(asset.capitalisationJournalId).toBeTruthy();
    expect(asset.netBookValue).toBe('36000000');

    // Duplicate asset code refused
    const dup = await post(c, '/assets', {
      code: 'fa-lap-01',
      name: 'Duplicate',
      categoryId: itCat.id,
      purchaseDate: '2025-01-01',
      purchaseCost: '10000000',
    }).expect(409);
    expect(dup.body.code).toBe('DUPLICATE_ASSET_CODE');

    // 3. Monthly depreciation run (idempotent per period)
    const run1 = (
      await post(c, '/assets/depreciation-runs', {
        periodYear: CUR_YEAR,
        periodMonth: CUR_MONTH,
      }).expect(200)
    ).body;
    expect(run1).toMatchObject({ assetCount: 1, totalAmount: '1000000', replayed: false });
    expect(run1.journalId).toBeTruthy();

    // Depreciation run breakdown endpoint returns per-asset lines
    const runDetail = (await get(c, `/assets/depreciation-runs/${run1.id}`).expect(200)).body;
    expect(runDetail.lines).toHaveLength(1);
    expect(runDetail.lines[0]).toMatchObject({ assetId: asset.id, amount: '1000000' });

    // Out-of-order earlier period is refused
    const prevYear = CUR_MONTH === 1 ? CUR_YEAR - 1 : CUR_YEAR;
    const prevMonth = CUR_MONTH === 1 ? 12 : CUR_MONTH - 1;
    const ooo = await post(c, '/assets/depreciation-runs', {
      periodYear: prevYear,
      periodMonth: prevMonth,
    }).expect(409);
    expect(ooo.body.code).toBe('OUT_OF_ORDER_PERIOD');

    // Date invariants: capitalisation < purchase, nextDue < maintenance, disposal < capitalisation
    const badCap = await post(c, '/assets', {
      code: 'FA-BAD-DATE',
      name: 'Bad Date Asset',
      categoryId: itCat.id,
      purchaseDate: '2026-05-10',
      capitalisationDate: '2026-05-01',
      purchaseCost: '1000000',
    }).expect(422);
    expect(badCap.body.code).toBe('INVALID_CAPITALISATION_DATE');

    const badMaint = await post(c, `/assets/${asset.id}/maintenance`, {
      maintenanceDate: TODAY,
      nextDueDate: '2020-01-01',
      description: 'Impossible schedule',
    }).expect(422);
    expect(badMaint.body.code).toBe('INVALID_NEXT_DUE_DATE');

    const badDisp = await post(c, `/assets/${asset.id}/dispose`, {
      disposalDate: '2020-01-01',
      mode: 'written_off',
      reason: 'Too early',
    }).expect(422);
    expect(badDisp.body.code).toBe('INVALID_DISPOSAL_DATE');

    // Renaming a category to an existing name returns 409 DUPLICATE_CATEGORY
    const vehCat = cats.find((x: { code: string }) => x.code === 'VEH');
    const dupCat = await http
      .patch(`/assets/categories/${vehCat.id}`)
      .set(bearer(c.token))
      .send({ name: itCat.name })
      .expect(409);
    expect(dupCat.body.code).toBe('DUPLICATE_CATEGORY');

    // Re-running the same period replays cleanly without double-posting
    const run1Replay = (
      await post(c, '/assets/depreciation-runs', {
        periodYear: CUR_YEAR,
        periodMonth: CUR_MONTH,
      }).expect(200)
    ).body;
    expect(run1Replay.replayed).toBe(true);
    expect(run1Replay.id).toBe(run1.id);

    // Asset NBV dropped from ₦360,000 to ₦350,000
    const afterDep = (await get(c, `/assets/${asset.id}`).expect(200)).body;
    expect(afterDep.accumulatedDepreciation).toBe('1000000');
    expect(afterDep.netBookValue).toBe('35000000');

    // 4. Transfer & Maintenance log
    const transferred = (
      await post(c, `/assets/${asset.id}/transfer`, {
        transferDate: TODAY,
        toLocation: 'Abuja Branch',
        reason: 'Relocated to regional office',
      }).expect(200)
    ).body;
    expect(transferred.location).toBe('Abuja Branch');
    expect(transferred.transfers).toHaveLength(1);

    const maintained = (
      await post(c, `/assets/${asset.id}/maintenance`, {
        maintenanceDate: TODAY,
        description: 'Battery replacement',
        cost: '500000',
        capitalise: false,
      }).expect(201)
    ).body;
    expect(maintained.maintenanceLogs).toHaveLength(1);
    expect(maintained.maintenanceLogs[0].journalId).toBeTruthy();

    // 5. Summary report & XLSX export
    const sum = (await get(c, '/assets/reports/summary').expect(200)).body;
    expect(sum.totals.netBookValue).toBe('35000000');
    const xlsx = await get(c, '/assets/reports/summary?format=xlsx').expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');

    // 6. Dispose with gain: NBV = 35,000,000; sell for 40,000,000 -> Gain = 5,000,000
    const disposed = (
      await post(c, `/assets/${asset.id}/dispose`, {
        disposalDate: TODAY,
        mode: 'disposed',
        proceeds: '40000000',
        reason: 'Upgraded hardware',
      }).expect(200)
    ).body;
    expect(disposed.status).toBe('disposed');
    expect(disposed.disposalGainLoss).toBe('5000000');
    expect(disposed.disposalJournalId).toBeTruthy();

    // Verify disposal journal balances (DR 40M + 1M = 41M == CR 36M + 5M)
    const jLines = await db.forTenant(c.tenantId, async (tx) =>
      tx.query(`SELECT debit, credit FROM journal_lines WHERE entry_id=$1`, [
        disposed.disposalJournalId,
      ]),
    );
    const sumDr = jLines.rows.reduce((s, r) => s + BigInt(r.debit), 0n);
    const sumCr = jLines.rows.reduce((s, r) => s + BigInt(r.credit), 0n);
    expect(sumDr).toBe(41_000_000n);
    expect(sumCr).toBe(41_000_000n);
  });

  it('enforces tenant isolation across fixed assets tables', async () => {
    const a = await company();
    const b = await company();
    const catsA = (await get(a, '/assets/categories').expect(200)).body.categories;
    const assetA = (
      await post(a, '/assets', {
        code: 'ISO-FA-1',
        name: 'Private Server',
        categoryId: catsA[0].id,
        purchaseDate: '2025-01-01',
        purchaseCost: '50000000',
      }).expect(201)
    ).body;

    await get(b, `/assets/${assetA.id}`).expect(404);
    expect((await get(b, '/assets').expect(200)).body.assets).toHaveLength(0);
  });
});
