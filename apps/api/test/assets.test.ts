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

  it('labels assets with unique tag codes: kept as written, searchable, scannable, and kept when the asset moves', async () => {
    const c = await company();
    const cats = (await get(c, '/assets/categories').expect(200)).body.categories;
    const itCat = cats.find((x: { code: string }) => x.code === 'IT');
    const base = { categoryId: itCat.id, purchaseDate: '2025-01-01', purchaseCost: '50000000' };

    // An existing physical label: stored exactly as printed (case, hyphen, leading zeros).
    const lap = (
      await post(c, '/assets', {
        ...base,
        code: 'FA-L1',
        name: 'Laptop 1',
        tagCode: 'LAP-0042',
      }).expect(201)
    ).body;
    expect(lap.tagCode).toBe('LAP-0042');
    const lower = (
      await post(c, '/assets', {
        ...base,
        code: 'FA-L2',
        name: 'Laptop 2',
        tagCode: 'lap-007',
      }).expect(201)
    ).body;
    expect(lower.tagCode).toBe('lap-007');

    // An unlabelled item can be registered without a tag and tagged later.
    const untagged = (
      await post(c, '/assets', { ...base, code: 'FA-L3', name: 'Laptop 3' }).expect(201)
    ).body;
    expect(untagged.tagCode).toBeNull();

    // Duplicate tag (any case) is refused, and the person is told which asset holds it.
    const dup = await post(c, '/assets', {
      ...base,
      code: 'FA-L4',
      name: 'Laptop 4',
      tagCode: 'lap-0042',
    }).expect(409);
    expect(dup.body.code).toBe('DUPLICATE_TAG_CODE');
    expect(dup.body.detail).toContain('FA-L1');
    expect(dup.body.errors[0].path).toBe('tagCode');

    // Invalid characters are refused.
    await post(c, '/assets', {
      ...base,
      code: 'FA-L5',
      name: 'Laptop 5',
      tagCode: '-LAP#1',
    }).expect(422);

    // Live check: taken, free, and its own tag is free when editing that asset.
    const check = (await get(c, '/assets/tags/check?code=LAP-0042').expect(200)).body;
    expect(check).toMatchObject({ available: false, holder: { id: lap.id, code: 'FA-L1' } });
    expect((await get(c, '/assets/tags/check?code=LAP-9999').expect(200)).body.available).toBe(
      true,
    );
    expect(
      (await get(c, `/assets/tags/check?code=LAP-0042&exceptId=${lap.id}`).expect(200)).body
        .available,
    ).toBe(true);

    // Tag an asset already in the register; a clash on edit is refused too.
    const tagged = (
      await http
        .patch(`/assets/${untagged.id}`)
        .set(bearer(c.token))
        .send({ tagCode: 'LAP-0043' })
        .expect(200)
    ).body;
    expect(tagged.tagCode).toBe('LAP-0043');
    const clash = await http
      .patch(`/assets/${untagged.id}`)
      .set(bearer(c.token))
      .send({ tagCode: 'LAP-0042' })
      .expect(409);
    expect(clash.body.code).toBe('DUPLICATE_TAG_CODE');

    // Generated codes continue after the highest number with that prefix, keeping the zero-padding.
    expect((await get(c, '/assets/tags/suggest?prefix=lap').expect(200)).body.tagCode).toBe(
      'LAP-0044',
    );
    expect(
      (await get(c, `/assets/tags/suggest?categoryId=${itCat.id}`).expect(200)).body.tagCode,
    ).toBe('IT-0001');

    // Searchable by tag, and a scanned label opens the record.
    const found = (await get(c, '/assets?search=0043').expect(200)).body.assets;
    expect(found.map((x: { id: string }) => x.id)).toEqual([untagged.id]);
    expect((await get(c, '/assets/by-tag?code=lap-0042').expect(200)).body.id).toBe(lap.id);
    await get(c, '/assets/by-tag?code=NOPE-1').expect(404);

    // Moving branch, custodian and location keeps the tag.
    const branches = (await get(c, '/org/branches').expect(200)).body.branches;
    const emp = (
      await post(c, '/hr/employees', {
        staffNo: 'TAG-001',
        fullName: 'Aisha Bello',
        email: 'aisha.tag@example.ng',
        phone: '08031112233',
        hireDate: '2025-01-01',
      }).expect(201)
    ).body;
    const moved = (
      await post(c, `/assets/${lap.id}/transfer`, {
        transferDate: TODAY,
        toBranchId: branches[0].id,
        toCustodianId: emp.id,
        toLocation: 'Kano office',
      }).expect(200)
    ).body;
    expect(moved.branchId).toBe(branches[0].id);
    expect(moved.custodianId).toBe(emp.id);
    expect(moved.tagCode).toBe('LAP-0042');

    // Editing other details never drops the tag.
    const renamed = (
      await http
        .patch(`/assets/${lap.id}`)
        .set(bearer(c.token))
        .send({ name: 'Laptop One' })
        .expect(200)
    ).body;
    expect(renamed.tagCode).toBe('LAP-0042');

    // Bulk import applies the same rules: clash with the register, clash within the file, bad characters.
    const csv = [
      'Asset Code,Name,Category,Purchase Date,Purchase Cost,Tag Code',
      'FA-I1,Imported 1,IT,2025-02-01,1500,LAP-0100',
      'FA-I2,Imported 2,IT & Computers,2025-02-01,1500,LAP-0042',
      'FA-I3,Imported 3,IT,2025-02-01,1500,lap-0100',
      'FA-I4,Imported 4,IT,2025-02-01,1500,BAD TAG!',
      'FA-L1,Already there,IT,2025-02-01,1500,',
      'FA-I5,Imported 5,IT,2025-02-01,1500,00017',
    ].join('\n');
    const preview = (await post(c, '/assets/import', { csv, commit: false }).expect(200)).body;
    const byLine = (n: number) => preview.rows.find((r: { line: number }) => r.line === n);
    expect(byLine(2).status).toBe('ok');
    expect(byLine(3)).toMatchObject({ status: 'invalid' });
    expect(byLine(3).reason).toContain('FA-L1');
    expect(byLine(4).reason).toContain('line 2');
    expect(byLine(5).status).toBe('invalid');
    expect(byLine(6).status).toBe('duplicate');
    expect(byLine(7).status).toBe('ok');
    expect(preview.summary).toMatchObject({ ok: 2, invalid: 3, duplicate: 1, created: 0 });

    const done = (await post(c, '/assets/import', { csv, commit: true }).expect(200)).body;
    expect(done.summary.created).toBe(2);
    // Leading zeros survive the import.
    expect((await get(c, '/assets/by-tag?code=00017').expect(200)).body.tagCode).toBe('00017');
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

  it('amortizes intangible assets straight-line to amortization accounts (6510 / 1630) and replays idempotently', async () => {
    const c = await company();
    const cats = (await get(c, '/assets/categories').expect(200)).body.categories;
    const intangCat = cats.find((x: { code: string }) => x.code === 'INTANG');
    expect(intangCat).toBeDefined();
    expect(intangCat.assetClass).toBe('intangible');
    expect(intangCat.depreciationMethod).toBe('straight_line');

    // Custom intangible category forces straight-line amortization even when reducing_balance is sent
    const customCat = (
      await post(c, '/assets/categories', {
        code: 'PATENT',
        name: 'Patents & Trademarks',
        assetClass: 'intangible',
        depreciationMethod: 'reducing_balance',
        usefulLifeMonths: 60,
        residualValueBps: 0,
      }).expect(201)
    ).body;
    const catsAfter = (await get(c, '/assets/categories').expect(200)).body.categories;
    const savedCustom = catsAfter.find((x: { id: string }) => x.id === customCat.id);
    expect(savedCustom).toMatchObject({
      assetClass: 'intangible',
      depreciationMethod: 'straight_line',
    });

    // Register a ₦360,000 software licence (36 months, 0 residual => ₦10,000 / 1,000,000 kobo per month)
    const licence = (
      await post(c, '/assets', {
        code: 'INT-001',
        name: 'ERP Annual Core Licence',
        categoryId: intangCat.id,
        purchaseDate: '2025-01-01',
        purchaseCost: '36000000',
        residualValue: '0',
        usefulLifeMonths: 36,
      }).expect(201)
    ).body;

    const run = (
      await post(c, '/assets/depreciation-runs', {
        periodYear: CUR_YEAR,
        periodMonth: CUR_MONTH,
      }).expect(200)
    ).body;
    expect(run.replayed).toBe(false);
    expect(run.totalDepreciation).toBe('1000000');
    expect(run.journalId).toBeTruthy();

    // Verify journal entry posted Dr 6510 (Amortization Expense) and Cr 1630 (Accumulated Amortization)
    const jLines = await db.forTenant(c.tenantId, (tx) =>
      tx.query(
        `SELECT a.code, jl.debit::text, jl.credit::text
           FROM journal_lines jl
           JOIN accounts a ON a.id = jl.account_id
          WHERE jl.entry_id = $1`,
        [run.journalId],
      ),
    );
    const drLine = jLines.rows.find((r) => BigInt(r.debit) > 0n);
    const crLine = jLines.rows.find((r) => BigInt(r.credit) > 0n);
    expect(drLine).toMatchObject({ code: '6510', debit: '1000000' });
    expect(crLine).toMatchObject({ code: '1630', credit: '1000000' });

    // Asset NBV drops from ₦360,000 to ₦350,000
    const after = (await get(c, `/assets/${licence.id}`).expect(200)).body;
    expect(after.accumulatedDepreciation).toBe('1000000');
    expect(after.netBookValue).toBe('35000000');

    // Re-running the same period replays cleanly without double-posting
    const replay = (
      await post(c, '/assets/depreciation-runs', {
        periodYear: CUR_YEAR,
        periodMonth: CUR_MONTH,
      }).expect(200)
    ).body;
    expect(replay.replayed).toBe(true);
    expect(replay.id).toBe(run.id);
  });
});
