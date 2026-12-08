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
  const email = `inv${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Inventory Co',
      ownerName: 'Store Owner',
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
const patch = (c: Co, path: string, body: object) =>
  http.patch(path).set(bearer(c.token)).send(body);

async function accountByCode(c: Co, code: string): Promise<string> {
  const r = await db.forTenant(c.tenantId, (tx) =>
    tx.query(`SELECT id FROM accounts WHERE code=$1`, [code]),
  );
  return r.rows[0].id as string;
}

describe('inventory module (M4-S1)', () => {
  it('manages item groups, UoMs, conversions, warehouses, and unique SKUs', async () => {
    const c = await company();

    // Default warehouse is provisioned automatically
    const whs = (await get(c, '/inventory/warehouses').expect(200)).body.warehouses;
    expect(whs).toHaveLength(1);
    expect(whs[0]).toMatchObject({ code: 'MAIN', name: 'Main warehouse', isDefault: true });

    // Create a second warehouse
    const kano = (
      await post(c, '/inventory/warehouses', {
        code: 'KAN',
        name: 'Kano Depot',
        address: 'Sabon Gari, Kano',
      }).expect(201)
    ).body;
    expect(kano.code).toBe('KAN');
    await post(c, '/inventory/warehouses', { code: 'kan', name: 'Another' }).expect(409);

    // Item groups & UoMs + conversion (1 carton = 12 pieces)
    const grp = (
      await post(c, '/inventory/item-groups', {
        name: 'Grains',
        description: 'Bulk grains',
      }).expect(201)
    ).body;
    const pcs = (await post(c, '/inventory/uoms', { name: 'Piece', symbol: 'pcs' }).expect(201))
      .body;
    const ctn = (await post(c, '/inventory/uoms', { name: 'Carton', symbol: 'ctn' }).expect(201))
      .body;
    await post(c, '/inventory/uom-conversions', {
      fromUomId: ctn.id,
      toUomId: pcs.id,
      factor: '12',
    }).expect(201);

    // Create stock item with unique SKU
    const item = (
      await post(c, '/inventory/items', {
        name: 'Indomie Chicken',
        sku: 'IND-CHK',
        itemType: 'stock',
        itemGroupId: grp.id,
        uomId: pcs.id,
        unitPrice: '50000',
        costPrice: '35000',
        reorderLevel: '10',
      }).expect(201)
    ).body;
    expect(item).toMatchObject({
      name: 'Indomie Chicken',
      sku: 'IND-CHK',
      itemType: 'stock',
      groupName: 'Grains',
      uomSymbol: 'pcs',
      reorderLevelMilli: '10000',
    });

    // Duplicate SKU is refused
    const dupSku = await post(c, '/inventory/items', {
      name: 'Other Noodles',
      sku: 'ind-chk',
      unitPrice: '50000',
    }).expect(409);
    expect(dupSku.body.code).toBe('DUPLICATE_SKU');

    // Receive 2 cartons (should convert to 24 pieces) at 35,000 kobo/piece
    const equityId = await accountByCode(c, '3100');
    const se = (
      await post(c, '/inventory/stock-entries', {
        kind: 'opening',
        entryDate: TODAY,
        contraAccountId: equityId,
        lines: [{ itemId: item.id, uomId: ctn.id, quantity: '2', unitCost: '35000' }],
      }).expect(201)
    ).body;
    expect(se.number).toMatch(/^SE-/);
    expect(se.lines[0].baseQuantityMilli).toBe('24000');
    expect(se.lines[0].value).toBe('840000');

    // Stock balance agrees with Inventory control account (1400)
    const bal = (await get(c, '/inventory/reports/stock-balance').expect(200)).body;
    expect(bal.totalValue).toBe('840000');
    expect(bal.ledgerInventoryBalance).toBe('840000');
    expect(bal.variance).toBe('0');
  });

  it('computes weighted average cost, conserves value on transfer, blocks negative stock, and emits low-stock alerts', async () => {
    const c = await company();
    const equityId = await accountByCode(c, '3100');
    const expenseId = await accountByCode(c, '6400');

    const whs = (await get(c, '/inventory/warehouses').expect(200)).body.warehouses;
    const mainWh = whs[0].id as string;
    const lagosWh = (
      await post(c, '/inventory/warehouses', { code: 'LOS', name: 'Lagos Store' }).expect(201)
    ).body.id as string;

    const rice = (
      await post(c, '/inventory/items', {
        name: 'Rice 50kg',
        sku: 'RICE-50',
        itemType: 'stock',
        unit: 'bag',
        unitPrice: '9000000',
        costPrice: '7000000',
        reorderLevel: '5',
      }).expect(201)
    ).body;

    // 1. Opening 10 bags @ 70,000 NGN (7,000,000 kobo) => value 70,000,000
    await post(c, '/inventory/stock-entries', {
      kind: 'opening',
      entryDate: TODAY,
      warehouseId: mainWh,
      contraAccountId: equityId,
      lines: [{ itemId: rice.id, quantity: '10', unitCost: '7000000' }],
    }).expect(201);

    // 2. Receipt 10 bags @ 80,000 NGN (8,000,000 kobo) => qty 20, value 150,000,000, avg 7,500,000
    await post(c, '/inventory/stock-entries', {
      kind: 'receipt',
      entryDate: TODAY,
      warehouseId: mainWh,
      contraAccountId: equityId,
      lines: [{ itemId: rice.id, quantity: '10', unitCost: '8000000' }],
    }).expect(201);

    // 3. Transfer 6 bags from Main to Lagos => total value remains 150,000,000
    await post(c, '/inventory/stock-entries', {
      kind: 'transfer',
      entryDate: TODAY,
      warehouseId: mainWh,
      toWarehouseId: lagosWh,
      lines: [{ itemId: rice.id, quantity: '6' }],
    }).expect(201);

    const detail = (await get(c, `/inventory/items/${rice.id}`).expect(200)).body;
    expect(detail.stockMilli).toBe('20000');
    expect(detail.totalValue).toBe('150000000');
    expect(detail.warehouses).toHaveLength(2);

    // Cannot deactivate Lagos warehouse while it holds stock
    const deact = await patch(c, `/inventory/warehouses/${lagosWh}`, { isActive: false }).expect(
      409,
    );
    expect(deact.body.code).toBe('WAREHOUSE_HAS_STOCK');

    // 4. Attempting to issue 20 from Main (only 14 there) is blocked by negative stock policy
    const over = await post(c, '/inventory/stock-entries', {
      kind: 'issue',
      entryDate: TODAY,
      warehouseId: mainWh,
      contraAccountId: expenseId,
      lines: [{ itemId: rice.id, quantity: '20' }],
    }).expect(409);
    expect(over.body.code).toBe('INSUFFICIENT_STOCK');

    // 5. Issue 12 from Main and 5 from Lagos => total on hand drops to 3 (<= reorder level 5)
    await post(c, '/inventory/stock-entries', {
      kind: 'issue',
      entryDate: TODAY,
      warehouseId: mainWh,
      contraAccountId: expenseId,
      lines: [{ itemId: rice.id, quantity: '12' }],
    }).expect(201);
    await post(c, '/inventory/stock-entries', {
      kind: 'issue',
      entryDate: TODAY,
      warehouseId: lagosWh,
      contraAccountId: expenseId,
      lines: [{ itemId: rice.id, quantity: '5' }],
    }).expect(201);

    // Low stock report shows Rice 50kg (3 on hand vs 5 reorder)
    const low = (await get(c, '/inventory/reports/low-stock').expect(200)).body;
    expect(low.items).toHaveLength(1);
    expect(low.items[0]).toMatchObject({
      itemId: rice.id,
      onHandMilli: '3000',
      reorderLevelMilli: '5000',
      shortfallMilli: '2000',
    });

    // Outbox event inventory.low_stock was emitted
    const outbox = await db.forTenant(c.tenantId, (tx) =>
      tx.query(
        `SELECT event_type, payload FROM outbox_events WHERE event_type='inventory.low_stock'`,
      ),
    );
    expect(outbox.rowCount).toBeGreaterThanOrEqual(1);

    // Stock ledger balances (opening + in - out = closing)
    const ledger = (await get(c, `/inventory/reports/stock-ledger?itemId=${rice.id}`).expect(200))
      .body;
    expect(
      BigInt(ledger.openingQtyMilli) + BigInt(ledger.totalInMilli) - BigInt(ledger.totalOutMilli),
    ).toBe(BigInt(ledger.closingQtyMilli));
    expect(ledger.closingQtyMilli).toBe('3000');

    // Balance report still reconciles to 1400 Inventory with zero variance
    const bal = (await get(c, '/inventory/reports/stock-balance').expect(200)).body;
    expect(bal.variance).toBe('0');

    // PDF and XLSX exports work
    const xlsx = await get(c, '/inventory/reports/stock-balance?format=xlsx').expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    const pdf = await get(c, '/inventory/reports/stock-ledger?format=pdf').expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('prevents concurrent overselling under block policy', async () => {
    const c = await company();
    const equityId = await accountByCode(c, '3100');
    const expenseId = await accountByCode(c, '6400');

    const item = (
      await post(c, '/inventory/items', {
        name: 'Limited Widget',
        itemType: 'stock',
        unitPrice: '10000',
        costPrice: '5000',
      }).expect(201)
    ).body;

    await post(c, '/inventory/stock-entries', {
      kind: 'opening',
      entryDate: TODAY,
      contraAccountId: equityId,
      lines: [{ itemId: item.id, quantity: '5', unitCost: '5000' }],
    }).expect(201);

    // Fire 3 concurrent issues of 3 units each (only 1 can succeed when 5 are on hand)
    const results = await Promise.all([
      post(c, '/inventory/stock-entries', {
        kind: 'issue',
        entryDate: TODAY,
        contraAccountId: expenseId,
        lines: [{ itemId: item.id, quantity: '3' }],
      }),
      post(c, '/inventory/stock-entries', {
        kind: 'issue',
        entryDate: TODAY,
        contraAccountId: expenseId,
        lines: [{ itemId: item.id, quantity: '3' }],
      }),
      post(c, '/inventory/stock-entries', {
        kind: 'issue',
        entryDate: TODAY,
        contraAccountId: expenseId,
        lines: [{ itemId: item.id, quantity: '3' }],
      }),
    ]);

    const ok = results.filter((r) => r.status === 201);
    const blocked = results.filter((r) => r.status === 409 && r.body.code === 'INSUFFICIENT_STOCK');
    expect(ok).toHaveLength(1);
    expect(blocked).toHaveLength(2);

    const detail = (await get(c, `/inventory/items/${item.id}`).expect(200)).body;
    expect(detail.stockMilli).toBe('2000');
  });

  it('imports items and opening stock from CSV with preview and error reporting', async () => {
    const c = await company();
    const csv = [
      'Name,SKU,Type,Group,Unit,Sales Price,Cost Price,Reorder Level,Opening Stock',
      'Sugar 50kg,SUG-50,stock,Groceries,bag,65000,52000,5,10',
      'Delivery Fee,DEL-01,service,Services,trip,5000,,0,0',
      'Bad Item,BAD-1,stock,Groceries,bag,not-a-price,1000,0,5',
      'Sugar 50kg,SUG-50,stock,Groceries,bag,65000,52000,5,5',
    ].join('\n');

    // Dry run preview
    const preview = (await post(c, '/inventory/items/import', { csv, commit: false }).expect(200))
      .body;
    expect(preview.committed).toBe(false);
    expect(preview.summary).toMatchObject({ total: 4, valid: 2, duplicates: 1, invalid: 1 });

    // Commit valid rows
    const committed = (
      await post(c, '/inventory/items/import', { csv, commit: true, openingDate: TODAY }).expect(
        200,
      )
    ).body;
    expect(committed.committed).toBe(true);
    expect(committed.imported).toBe(2);
    expect(committed.openingEntryNumber).toMatch(/^SE-/);

    const bal = (await get(c, '/inventory/reports/stock-balance').expect(200)).body;
    expect(bal.totalValue).toBe('52000000'); // 10 bags * 52,000 NGN = 520,000 NGN = 52,000,000 kobo
    expect(bal.variance).toBe('0');
  });

  it('enforces tenant isolation on all inventory resources', async () => {
    const a = await company();
    const b = await company();

    const whA = (
      await post(a, '/inventory/warehouses', { code: 'ABJ', name: 'Abuja Store' }).expect(201)
    ).body;
    const itemA = (
      await post(a, '/inventory/items', {
        name: 'Secret Stock',
        sku: 'SEC-1',
        unitPrice: '10000',
      }).expect(201)
    ).body;

    // Tenant B cannot see or edit Tenant A's warehouse or item
    await get(b, `/inventory/items/${itemA.id}`).expect(404);
    await patch(b, `/inventory/warehouses/${whA.id}`, { name: 'Hacked' }).expect(404);
    const listB = (await get(b, '/inventory/items').expect(200)).body.items;
    expect(listB.map((x: { id: string }) => x.id)).not.toContain(itemA.id);
  });
});

describe('stock costing methods and batches', () => {
  async function setup(method: 'fifo' | 'lifo' | 'fefo' | 'weighted_average') {
    const c = await company();
    await patch(c, '/org/settings', { costingMethod: method }).expect(204);
    const equityId = await accountByCode(c, '3100');
    const expenseId = await accountByCode(c, '6400');
    const wh = (await get(c, '/inventory/warehouses').expect(200)).body.warehouses[0].id as string;
    const item = (
      await post(c, '/inventory/items', {
        name: `Milk ${method}`,
        itemType: 'stock',
        unit: 'tin',
        unitPrice: '200000',
        costPrice: '100000',
      }).expect(201)
    ).body;
    // two batches: 10 tins at 1,000 expiring later, then 10 tins at 1,500 expiring sooner
    await post(c, '/inventory/stock-entries', {
      kind: 'receipt',
      entryDate: TODAY,
      warehouseId: wh,
      contraAccountId: equityId,
      lines: [{ itemId: item.id, quantity: '10', unitCost: '100000', expiryDate: '2099-12-31' }],
    }).expect(201);
    await post(c, '/inventory/stock-entries', {
      kind: 'receipt',
      entryDate: TODAY,
      warehouseId: wh,
      contraAccountId: equityId,
      lines: [{ itemId: item.id, quantity: '10', unitCost: '150000', expiryDate: '2099-06-30' }],
    }).expect(201);
    const issue = async () =>
      (
        await post(c, '/inventory/stock-entries', {
          kind: 'issue',
          entryDate: TODAY,
          warehouseId: wh,
          contraAccountId: expenseId,
          lines: [{ itemId: item.id, quantity: '4' }],
        }).expect(201)
      ).body.lines[0].value as string;
    return { c, item, issue };
  }

  it('FIFO takes the oldest batch, LIFO the newest, FEFO the soonest to expire, average the mean', async () => {
    expect(await (await setup('fifo')).issue()).toBe('-400000'); // 4 × 1,000
    expect(await (await setup('lifo')).issue()).toBe('-600000'); // 4 × 1,500
    expect(await (await setup('fefo')).issue()).toBe('-600000'); // the June batch first
    expect(await (await setup('weighted_average')).issue()).toBe('-500000'); // 4 × 1,250
  });

  it('a FIFO issue that spans two batches costs each part at its own price, and the books agree', async () => {
    const { c, issue } = await setup('fifo');
    await issue(); // 4 of the first 10
    const second = (
      await post(c, '/inventory/stock-entries', {
        kind: 'issue',
        entryDate: TODAY,
        warehouseId: (await get(c, '/inventory/warehouses').expect(200)).body.warehouses[0].id,
        contraAccountId: await accountByCode(c, '6400'),
        lines: [
          {
            itemId: (await get(c, '/inventory/items').expect(200)).body.items[0].id,
            quantity: '8',
          },
        ],
      }).expect(201)
    ).body.lines[0].value;
    expect(second).toBe('-900000'); // 6 × 1,000 + 2 × 1,500
    const bal = (await get(c, '/inventory/reports/stock-balance').expect(200)).body;
    expect(bal.totalValue).toBe('1200000'); // 8 tins left at 1,500
    expect(bal.variance).toBe('0');
  });
});
