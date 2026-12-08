import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import {
  toMilli,
  type inventoryImportSchema,
  type inventoryItemSchema,
  type itemGroupSchema,
  type stockEntrySchema,
  type uomConversionSchema,
  type uomSchema,
  type updateInventoryItemSchema,
  type updateItemGroupSchema,
  type updateUomSchema,
  type updateWarehouseSchema,
  type warehouseSchema,
} from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService, type Tx } from '../db/db.service.js';
import { fail, lagosDate, likePattern, nextNumber } from '../accounting/shared.js';
import { fmt } from '../accounting/stock.service.js';
import { syncInventoryItemToVendor } from '../vendor/vendor-inventory-sync.js';
import { addLayer, costingMethod, issueFromLayers, takeLayers } from './cost-layers.js';
import {
  applyReceipt,
  convertUomQuantity,
  divHalfUp,
  type StockBalanceState,
} from './inventory.logic.js';
import { readInventoryCsv } from './inventory.import.js';
import { readTable } from '../accounting/imports.logic.js';
import {
  bad as badCsv,
  empty as emptyResult,
  finish as finishResult,
  type ImportResult,
} from '../accounting/imports.logic.js';

export interface InventoryActor {
  tenantId: string;
  userId: string;
  branchScope?: 'all' | string[];
}

const isUnique = (e: unknown, constraint: string) =>
  (e as { code?: string; constraint?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === constraint;

const ZERO_BAL: StockBalanceState = { quantityMilli: 0n, avgCost: 0n, value: 0n };

@Injectable()
export class InventoryService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  private today() {
    return lagosDate(this.clock.now());
  }

  // ---------------------------------------------------------------- warehouses

  async ensureDefaultWarehouse(tx: Tx, tenantId: string): Promise<string> {
    const existing = await tx.query(
      `SELECT id FROM warehouses WHERE is_default AND is_active ORDER BY created_at LIMIT 1`,
    );
    if (existing.rows[0]) return existing.rows[0].id as string;

    const anyActive = await tx.query(
      `SELECT id FROM warehouses WHERE is_active ORDER BY created_at LIMIT 1`,
    );
    if (anyActive.rows[0]) {
      await tx.query(`UPDATE warehouses SET is_default = true WHERE id = $1`, [
        anyActive.rows[0].id,
      ]);
      return anyActive.rows[0].id as string;
    }

    const branch = await tx.query(
      `SELECT id FROM branches WHERE is_default ORDER BY created_at LIMIT 1`,
    );
    const id = randomUUID();
    await tx.query(
      `INSERT INTO warehouses (id, tenant_id, branch_id, code, name, is_default, is_active)
       VALUES ($1,$2,$3,'MAIN','Main warehouse',true,true)
       ON CONFLICT DO NOTHING`,
      [id, tenantId, (branch.rows[0]?.id as string | undefined) ?? null],
    );
    const again = await tx.query(
      `SELECT id FROM warehouses WHERE is_default AND is_active ORDER BY created_at LIMIT 1`,
    );
    return (again.rows[0]?.id as string) ?? id;
  }

  async resolveWarehouse(tx: Tx, tenantId: string, warehouseId?: string): Promise<string> {
    if (!warehouseId) return this.ensureDefaultWarehouse(tx, tenantId);
    const r = await tx.query(`SELECT id, is_active FROM warehouses WHERE id=$1`, [warehouseId]);
    if (!r.rows[0]) throw fail('WAREHOUSE_NOT_FOUND', 404, 'Warehouse not found');
    if (!r.rows[0].is_active) throw fail('WAREHOUSE_INACTIVE', 409, 'This warehouse is inactive');
    return r.rows[0].id as string;
  }

  async listWarehouses(tenantId: string, activeOnly = true, branchScope: 'all' | string[] = 'all') {
    const branchFilter = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      await this.ensureDefaultWarehouse(tx, tenantId);
      const r = await tx.query(
        `SELECT w.id, w.code, w.name, w.address, w.branch_id, b.name AS branch_name,
                w.is_default, w.is_active,
                COALESCE(SUM(sb.value), 0) AS total_value,
                COUNT(sb.item_id) FILTER (WHERE sb.quantity_milli <> 0)::int AS item_count
           FROM warehouses w
           LEFT JOIN branches b ON b.id = w.branch_id
           LEFT JOIN stock_balances sb ON sb.warehouse_id = w.id AND sb.tenant_id = w.tenant_id
          WHERE ($1::boolean = false OR w.is_active = true)
            AND ($2::uuid[] IS NULL OR w.branch_id IS NULL OR w.branch_id = ANY($2::uuid[]))
          GROUP BY w.id, b.name
          ORDER BY w.is_default DESC, lower(w.name)`,
        [activeOnly, branchFilter],
      );
      return {
        warehouses: r.rows.map((x) => ({
          id: x.id as string,
          code: x.code as string,
          name: x.name as string,
          address: (x.address as string | null) ?? null,
          branchId: (x.branch_id as string | null) ?? null,
          branchName: (x.branch_name as string | null) ?? null,
          isDefault: x.is_default as boolean,
          isActive: x.is_active as boolean,
          totalValue: String(x.total_value),
          itemCount: x.item_count as number,
        })),
      };
    });
  }

  /** Warehouses from a file: code, name, address and branch. Codes already in use are skipped. */
  async importWarehouses(a: InventoryActor, csv: string, commit: boolean): Promise<ImportResult> {
    let t;
    try {
      t = readTable(
        csv,
        {
          code: ['Code', 'Warehouse code'],
          name: ['Name', 'Warehouse', 'Warehouse name'],
          address: ['Address', 'Location'],
          branch: ['Branch', 'Branch name', 'Branch code'],
        },
        ['code', 'name'],
      );
    } catch (e) {
      throw badCsv(e);
    }
    const look = await this.db.forTenant(a.tenantId, async (tx) => ({
      codes: new Set(
        (await tx.query(`SELECT upper(btrim(code)) AS c FROM warehouses WHERE is_active`)).rows.map(
          (r) => r.c as string,
        ),
      ),
      branches: (await tx.query(`SELECT id, lower(name) AS n, lower(code) AS c FROM branches`))
        .rows,
    }));
    const out = emptyResult();
    out.ignoredColumns = t.ignored;
    const seen = new Set<string>();
    const ready: Array<{ ref: string; input: z.infer<typeof warehouseSchema> }> = [];
    for (const r of t.rows) {
      const problems: string[] = [];
      const code = r.get('code').trim().toUpperCase();
      const name = r.get('name').trim();
      if (!code) problems.push('Code is required');
      else if (code.length > 30) problems.push('Code is longer than 30 characters');
      if (name.length < 2) problems.push('Name is required');
      if (code && seen.has(code)) problems.push('This code appears twice in the file');
      seen.add(code);
      let branchId: string | null = null;
      if (r.get('branch')) {
        const key = r.get('branch').trim().toLowerCase();
        const b = look.branches.find((x) => x.n === key || x.c === key);
        if (!b) problems.push(`No branch is called "${r.get('branch')}"`);
        else branchId = b.id as string;
      }
      const dup = Boolean(code) && look.codes.has(code);
      const status = problems.length ? 'invalid' : dup ? 'duplicate' : 'ok';
      out.rows.push({
        line: r.line,
        label: `${code || '(no code)'} · ${name}`,
        status,
        reason: problems.length
          ? problems.join('; ')
          : dup
            ? 'A warehouse already has this code'
            : null,
      });
      if (status === 'ok')
        ready.push({
          ref: code,
          input: { code, name, branchId, address: r.get('address').trim() || undefined },
        });
    }
    if (commit) {
      for (const d of ready) {
        try {
          const made = await this.createWarehouse(a, d.input);
          out.results.push({ ref: d.ref, id: made.id, number: made.code });
        } catch (e) {
          out.results.push({ ref: d.ref, error: (e as Error).message });
        }
      }
      out.committed = true;
    }
    return finishResult(out);
  }

  async createWarehouse(a: InventoryActor, i: z.infer<typeof warehouseSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        if (i.branchId) {
          const b = await tx.query(`SELECT 1 FROM branches WHERE id=$1`, [i.branchId]);
          if (!b.rowCount) throw fail('BRANCH_NOT_FOUND', 404, 'Branch not found');
        }
        if (i.isDefault) {
          await tx.query(`UPDATE warehouses SET is_default = false WHERE is_default`);
        }
        const id = randomUUID();
        const r = await tx.query(
          `INSERT INTO warehouses (id, tenant_id, branch_id, code, name, address, is_default)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id, code, name, address, branch_id, is_default, is_active`,
          [
            id,
            a.tenantId,
            i.branchId ?? null,
            i.code.trim().toUpperCase(),
            i.name.trim(),
            i.address || null,
            i.isDefault ?? false,
          ],
        );
        await this.audit.record(tx, {
          module: 'inventory',
          action: 'warehouse_created',
          entityType: 'warehouse',
          entityId: id,
          summary: `Warehouse ${i.name.trim()} (${i.code.trim().toUpperCase()}) created`,
        });
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          code: x.code as string,
          name: x.name as string,
          address: (x.address as string | null) ?? null,
          branchId: (x.branch_id as string | null) ?? null,
          isDefault: x.is_default as boolean,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'warehouses_code_live'))
        throw fail('DUPLICATE_WAREHOUSE', 409, 'A warehouse with this code already exists');
      if (isUnique(e, 'warehouses_name_live'))
        throw fail('DUPLICATE_WAREHOUSE', 409, 'A warehouse with this name already exists');
      throw e;
    }
  }

  async updateWarehouse(a: InventoryActor, id: string, i: z.infer<typeof updateWarehouseSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const cur = (await tx.query(`SELECT * FROM warehouses WHERE id=$1 FOR UPDATE`, [id]))
          .rows[0];
        if (!cur) throw fail('WAREHOUSE_NOT_FOUND', 404, 'Warehouse not found');
        if (i.isActive === false && cur.is_default) {
          throw fail(
            'CANNOT_DEACTIVATE_DEFAULT',
            409,
            'Set another warehouse as default before deactivating this one',
          );
        }
        if (i.isActive === false) {
          const nonZero = await tx.query(
            `SELECT 1 FROM stock_balances WHERE warehouse_id=$1 AND quantity_milli <> 0 LIMIT 1`,
            [id],
          );
          if (nonZero.rowCount) {
            throw fail(
              'WAREHOUSE_HAS_STOCK',
              409,
              'Transfer or clear all stock before deactivating this warehouse',
            );
          }
        }
        if (i.isDefault) {
          await tx.query(`UPDATE warehouses SET is_default = false WHERE is_default AND id <> $1`, [
            id,
          ]);
        }
        const r = await tx.query(
          `UPDATE warehouses
              SET code = $2, name = $3, address = $4, branch_id = $5, is_default = $6, is_active = $7, updated_at = now()
            WHERE id = $1
            RETURNING id, code, name, address, branch_id, is_default, is_active`,
          [
            id,
            i.code ? i.code.trim().toUpperCase() : cur.code,
            i.name ? i.name.trim() : cur.name,
            i.address !== undefined ? i.address || null : cur.address,
            i.branchId !== undefined ? i.branchId : cur.branch_id,
            i.isDefault ?? cur.is_default,
            i.isActive ?? cur.is_active,
          ],
        );
        await this.audit.record(tx, {
          module: 'inventory',
          action: 'warehouse_updated',
          entityType: 'warehouse',
          entityId: id,
          summary: `Warehouse ${r.rows[0].name} updated`,
        });
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          code: x.code as string,
          name: x.name as string,
          address: (x.address as string | null) ?? null,
          branchId: (x.branch_id as string | null) ?? null,
          isDefault: x.is_default as boolean,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'warehouses_code_live'))
        throw fail('DUPLICATE_WAREHOUSE', 409, 'A warehouse with this code already exists');
      if (isUnique(e, 'warehouses_name_live'))
        throw fail('DUPLICATE_WAREHOUSE', 409, 'A warehouse with this name already exists');
      throw e;
    }
  }

  // ---------------------------------------------------------------- item groups

  async listGroups(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT g.id, g.name, g.description, g.is_active,
                COUNT(i.id) FILTER (WHERE i.is_active)::int AS item_count
           FROM item_groups g
           LEFT JOIN items i ON i.item_group_id = g.id AND i.tenant_id = g.tenant_id
          WHERE g.is_active
          GROUP BY g.id
          ORDER BY lower(g.name)`,
      );
      return {
        groups: r.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          description: (x.description as string | null) ?? null,
          isActive: x.is_active as boolean,
          itemCount: x.item_count as number,
        })),
      };
    });
  }

  async createGroup(a: InventoryActor, i: z.infer<typeof itemGroupSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        const r = await tx.query(
          `INSERT INTO item_groups (id, tenant_id, name, description) VALUES ($1,$2,$3,$4)
           RETURNING id, name, description, is_active`,
          [id, a.tenantId, i.name.trim(), i.description || null],
        );
        await this.audit.record(tx, {
          module: 'inventory',
          action: 'item_group_created',
          entityType: 'item_group',
          entityId: id,
          summary: `Item group ${i.name.trim()} created`,
        });
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          name: x.name as string,
          description: (x.description as string | null) ?? null,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'item_groups_name_live'))
        throw fail('DUPLICATE_ITEM_GROUP', 409, 'An item group with this name already exists');
      throw e;
    }
  }

  async updateGroup(a: InventoryActor, id: string, i: z.infer<typeof updateItemGroupSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const cur = (await tx.query(`SELECT * FROM item_groups WHERE id=$1 FOR UPDATE`, [id]))
          .rows[0];
        if (!cur) throw fail('ITEM_GROUP_NOT_FOUND', 404, 'Item group not found');
        const r = await tx.query(
          `UPDATE item_groups SET name=$2, description=$3, is_active=$4, updated_at=now() WHERE id=$1
           RETURNING id, name, description, is_active`,
          [
            id,
            i.name?.trim() ?? cur.name,
            i.description !== undefined ? i.description || null : cur.description,
            i.isActive ?? cur.is_active,
          ],
        );
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          name: x.name as string,
          description: (x.description as string | null) ?? null,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'item_groups_name_live'))
        throw fail('DUPLICATE_ITEM_GROUP', 409, 'An item group with this name already exists');
      throw e;
    }
  }

  // ---------------------------------------------------------------- UoMs & conversions

  async listUoms(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const [uoms, convs] = await Promise.all([
        tx.query(
          `SELECT id, name, symbol, is_active FROM uoms WHERE is_active ORDER BY lower(name)`,
        ),
        tx.query(
          `SELECT c.id, c.item_id, i.name AS item_name, c.from_uom_id, fu.name AS from_name, fu.symbol AS from_symbol,
                  c.to_uom_id, tu.name AS to_name, tu.symbol AS to_symbol, c.factor_milli
             FROM uom_conversions c
             JOIN uoms fu ON fu.id = c.from_uom_id
             JOIN uoms tu ON tu.id = c.to_uom_id
             LEFT JOIN items i ON i.id = c.item_id
            ORDER BY lower(fu.name), lower(tu.name)`,
        ),
      ]);
      return {
        uoms: uoms.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          symbol: x.symbol as string,
          isActive: x.is_active as boolean,
        })),
        conversions: convs.rows.map((x) => ({
          id: x.id as string,
          itemId: (x.item_id as string | null) ?? null,
          itemName: (x.item_name as string | null) ?? null,
          fromUomId: x.from_uom_id as string,
          fromName: x.from_name as string,
          fromSymbol: x.from_symbol as string,
          toUomId: x.to_uom_id as string,
          toName: x.to_name as string,
          toSymbol: x.to_symbol as string,
          factorMilli: String(x.factor_milli),
        })),
      };
    });
  }

  async createUom(a: InventoryActor, i: z.infer<typeof uomSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        const r = await tx.query(
          `INSERT INTO uoms (id, tenant_id, name, symbol) VALUES ($1,$2,$3,$4)
           RETURNING id, name, symbol, is_active`,
          [id, a.tenantId, i.name.trim(), i.symbol.trim()],
        );
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          name: x.name as string,
          symbol: x.symbol as string,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'uoms_name_live'))
        throw fail('DUPLICATE_UOM', 409, 'A unit of measure with this name already exists');
      throw e;
    }
  }

  async updateUom(a: InventoryActor, id: string, i: z.infer<typeof updateUomSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const cur = (await tx.query(`SELECT * FROM uoms WHERE id=$1 FOR UPDATE`, [id])).rows[0];
        if (!cur) throw fail('UOM_NOT_FOUND', 404, 'Unit of measure not found');
        const r = await tx.query(
          `UPDATE uoms SET name=$2, symbol=$3, is_active=$4 WHERE id=$1
           RETURNING id, name, symbol, is_active`,
          [
            id,
            i.name?.trim() ?? cur.name,
            i.symbol?.trim() ?? cur.symbol,
            i.isActive ?? cur.is_active,
          ],
        );
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          name: x.name as string,
          symbol: x.symbol as string,
          isActive: x.is_active as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'uoms_name_live'))
        throw fail('DUPLICATE_UOM', 409, 'A unit of measure with this name already exists');
      throw e;
    }
  }

  async createConversion(a: InventoryActor, i: z.infer<typeof uomConversionSchema>) {
    const factorMilli = toMilli(i.factor);
    if (factorMilli <= 0n)
      throw fail('INVALID_FACTOR', 422, 'Conversion factor must be greater than zero');
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        await tx.query(
          `INSERT INTO uom_conversions (id, tenant_id, item_id, from_uom_id, to_uom_id, factor_milli)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [id, a.tenantId, i.itemId ?? null, i.fromUomId, i.toUomId, factorMilli.toString()],
        );
        return { id, factorMilli: factorMilli.toString() };
      });
    } catch (e) {
      if (isUnique(e, 'uom_conversions_uniq'))
        throw fail('DUPLICATE_CONVERSION', 409, 'That unit conversion already exists');
      throw e;
    }
  }

  async deleteConversion(a: InventoryActor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(`DELETE FROM uom_conversions WHERE id=$1`, [id]);
      if (!r.rowCount) throw fail('CONVERSION_NOT_FOUND', 404, 'Conversion not found');
    });
  }

  async conversionFactorToBase(tx: Tx, itemId: string, fromUomId: string): Promise<bigint> {
    const base = (await tx.query(`SELECT uom_id FROM items WHERE id=$1`, [itemId])).rows[0]
      ?.uom_id as string | null | undefined;
    return this.resolveConversionFactor(tx, itemId, fromUomId, base ?? null);
  }

  private async resolveConversionFactor(
    tx: Tx,
    itemId: string,
    fromUomId: string,
    baseUomId: string | null,
  ): Promise<bigint> {
    if (!baseUomId || fromUomId === baseUomId) return 1000n;
    const r = await tx.query(
      `SELECT factor_milli FROM uom_conversions
        WHERE from_uom_id=$1 AND to_uom_id=$2 AND (item_id=$3 OR item_id IS NULL)
        ORDER BY (item_id IS NULL) ASC LIMIT 1`,
      [fromUomId, baseUomId, itemId],
    );
    if (!r.rows[0]) {
      throw fail(
        'MISSING_UOM_CONVERSION',
        422,
        'No unit conversion is defined between the chosen unit and this item’s base unit',
      );
    }
    return BigInt(r.rows[0].factor_milli);
  }

  // ---------------------------------------------------------------- items

  async listItems(
    tenantId: string,
    q: {
      search?: string;
      itemType?: string;
      itemGroupId?: string;
      warehouseId?: string;
      lowStockOnly?: boolean;
      active?: boolean;
      limit?: number;
      offset?: number;
    },
  ) {
    const limit = q.limit ?? 50;
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT i.id, i.name, i.description, i.sku, i.item_type, i.item_group_id, g.name AS group_name,
                i.uom_id, u.name AS uom_name, u.symbol AS uom_symbol, i.unit,
                i.unit_price, i.cost_price, i.reorder_level_milli, i.tax_rate_bp,
                i.is_active, i.track_stock,
                COALESCE(b.qty, 0) AS on_hand_milli,
                COALESCE(b.val, 0) AS total_value
           FROM items i
           LEFT JOIN item_groups g ON g.id = i.item_group_id
           LEFT JOIN uoms u ON u.id = i.uom_id
           LEFT JOIN (
             SELECT item_id, SUM(quantity_milli) AS qty, SUM(value) AS val
               FROM stock_balances
              WHERE ($8::uuid IS NULL OR warehouse_id = $8)
              GROUP BY item_id
           ) b ON b.item_id = i.id
          WHERE i.is_active = $1
            AND ($2::text IS NULL OR i.name ILIKE $2 OR i.sku ILIKE $2 OR i.description ILIKE $2)
            AND ($3::text IS NULL OR i.item_type = $3)
            AND ($4::uuid IS NULL OR i.item_group_id = $4)
            AND ($8::uuid IS NULL OR b.item_id IS NOT NULL)
            AND ($5::boolean = false OR (i.track_stock AND i.reorder_level_milli > 0 AND COALESCE(b.qty, 0) <= i.reorder_level_milli))
          ORDER BY lower(i.name)
          LIMIT $6 OFFSET $7`,
        [
          q.active ?? true,
          likePattern(q.search),
          q.itemType ?? null,
          q.itemGroupId ?? null,
          q.lowStockOnly ?? false,
          limit + 1,
          q.offset ?? 0,
          q.warehouseId ?? null,
        ],
      );
      const page = r.rows.slice(0, limit);
      return {
        items: page.map((x) => {
          const qty = BigInt(x.on_hand_milli);
          const val = BigInt(x.total_value);
          const avgCost = qty > 0n ? (val * 1000n + qty / 2n) / qty : BigInt(x.cost_price ?? 0);
          return {
            id: x.id as string,
            name: x.name as string,
            description: (x.description as string | null) ?? null,
            sku: (x.sku as string | null) ?? null,
            itemType: x.item_type as 'stock' | 'service' | 'consumable',
            itemGroupId: (x.item_group_id as string | null) ?? null,
            groupName: (x.group_name as string | null) ?? null,
            uomId: (x.uom_id as string | null) ?? null,
            uomName: (x.uom_name as string | null) ?? null,
            uomSymbol: (x.uom_symbol as string | null) ?? null,
            unit: (x.unit as string | null) ?? (x.uom_symbol as string | null) ?? null,
            unitPrice: String(x.unit_price),
            costPrice: x.cost_price === null ? null : String(x.cost_price),
            reorderLevelMilli: String(x.reorder_level_milli),
            taxRateBp: x.tax_rate_bp as number,
            isActive: x.is_active as boolean,
            trackStock: x.track_stock as boolean,
            stockMilli: x.track_stock ? qty.toString() : null,
            avgCost: x.track_stock ? avgCost.toString() : null,
            totalValue: x.track_stock ? val.toString() : null,
            lowStock:
              Boolean(x.track_stock) &&
              BigInt(x.reorder_level_milli) > 0n &&
              qty <= BigInt(x.reorder_level_milli),
          };
        }),
        more: r.rows.length > limit,
      };
    });
  }

  async getItem(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.getItemIn(tx, id));
  }

  private async getItemIn(tx: Tx, id: string) {
    const r = await tx.query(
      `SELECT i.id, i.name, i.description, i.sku, i.item_type, i.item_group_id, g.name AS group_name,
              i.uom_id, u.name AS uom_name, u.symbol AS uom_symbol, i.unit,
              i.unit_price, i.cost_price, i.reorder_level_milli, i.tax_rate_bp,
              i.is_active, i.track_stock
         FROM items i
         LEFT JOIN item_groups g ON g.id = i.item_group_id
         LEFT JOIN uoms u ON u.id = i.uom_id
        WHERE i.id = $1`,
      [id],
    );
    if (!r.rows[0]) throw fail('ITEM_NOT_FOUND', 404, 'Item not found');
    const x = r.rows[0];
    const bals = await tx.query(
      `SELECT sb.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
              sb.quantity_milli, sb.avg_cost, sb.value
         FROM stock_balances sb
         JOIN warehouses w ON w.id = sb.warehouse_id
        WHERE sb.item_id = $1
        ORDER BY w.is_default DESC, lower(w.name)`,
      [id],
    );
    const totalQty = bals.rows.reduce((s, b) => s + BigInt(b.quantity_milli), 0n);
    const totalVal = bals.rows.reduce((s, b) => s + BigInt(b.value), 0n);
    return {
      id: x.id as string,
      name: x.name as string,
      description: (x.description as string | null) ?? null,
      sku: (x.sku as string | null) ?? null,
      itemType: x.item_type as 'stock' | 'service' | 'consumable',
      itemGroupId: (x.item_group_id as string | null) ?? null,
      groupName: (x.group_name as string | null) ?? null,
      uomId: (x.uom_id as string | null) ?? null,
      uomName: (x.uom_name as string | null) ?? null,
      uomSymbol: (x.uom_symbol as string | null) ?? null,
      unit: (x.unit as string | null) ?? (x.uom_symbol as string | null) ?? null,
      unitPrice: String(x.unit_price),
      costPrice: x.cost_price === null ? null : String(x.cost_price),
      reorderLevelMilli: String(x.reorder_level_milli),
      taxRateBp: x.tax_rate_bp as number,
      isActive: x.is_active as boolean,
      trackStock: x.track_stock as boolean,
      stockMilli: x.track_stock ? totalQty.toString() : null,
      totalValue: x.track_stock ? totalVal.toString() : null,
      warehouses: bals.rows.map((b) => ({
        warehouseId: b.warehouse_id as string,
        warehouseCode: b.warehouse_code as string,
        warehouseName: b.warehouse_name as string,
        quantityMilli: String(b.quantity_milli),
        avgCost: String(b.avg_cost),
        value: String(b.value),
      })),
    };
  }

  async createItem(a: InventoryActor, i: z.infer<typeof inventoryItemSchema>) {
    const itemType = i.itemType ?? (i.trackStock === false ? 'service' : 'stock');
    // consumables are counted in stock too (with dates on each receipt); only services are not
    const trackStock = itemType !== 'service';
    const reorderMilli = i.reorderLevel ? toMilli(i.reorderLevel) : 0n;
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        let unitText = i.unit?.trim() || null;
        if (i.uomId) {
          const u = (await tx.query(`SELECT symbol FROM uoms WHERE id=$1 AND is_active`, [i.uomId]))
            .rows[0];
          if (!u) throw fail('UOM_NOT_FOUND', 404, 'Unit of measure not found');
          if (!unitText) unitText = u.symbol as string;
        }
        if (i.itemGroupId) {
          const g = await tx.query(`SELECT 1 FROM item_groups WHERE id=$1 AND is_active`, [
            i.itemGroupId,
          ]);
          if (!g.rowCount) throw fail('ITEM_GROUP_NOT_FOUND', 404, 'Item group not found');
        }
        const id = randomUUID();
        await tx.query(
          `INSERT INTO items
             (id, tenant_id, name, description, sku, item_type, item_group_id, uom_id, unit,
              unit_price, cost_price, reorder_level_milli, tax_rate_bp, track_stock, publish_to_vendor_network, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
          [
            id,
            a.tenantId,
            i.name.trim(),
            i.description || null,
            i.sku?.trim() || null,
            itemType,
            i.itemGroupId ?? null,
            i.uomId ?? null,
            unitText,
            i.unitPrice,
            i.costPrice ?? null,
            reorderMilli.toString(),
            i.taxRateBp ?? 0,
            trackStock,
            Boolean(i.publishToVendorNetwork),
            a.userId,
          ],
        );
        if (i.publishToVendorNetwork) {
          await syncInventoryItemToVendor(tx, a.tenantId, id);
        }
        await this.audit.record(tx, {
          module: 'inventory',
          action: 'item_created',
          entityType: 'item',
          entityId: id,
          summary: `Inventory item ${i.name.trim()} created (${itemType})`,
        });
        return this.getItemIn(tx, id);
      });
    } catch (e) {
      if (isUnique(e, 'items_name_live'))
        throw fail('DUPLICATE_ITEM', 409, 'You already have an item with this name');
      if (isUnique(e, 'items_sku_live'))
        throw fail('DUPLICATE_SKU', 409, 'Another active item already uses this SKU');
      throw e;
    }
  }

  async updateItem(a: InventoryActor, id: string, i: z.infer<typeof updateInventoryItemSchema>) {
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const cur = (await tx.query(`SELECT * FROM items WHERE id=$1 FOR UPDATE`, [id])).rows[0];
        if (!cur) throw fail('ITEM_NOT_FOUND', 404, 'Item not found');
        const nextType =
          i.itemType ??
          (i.trackStock !== undefined
            ? i.trackStock
              ? 'stock'
              : cur.item_type === 'consumable'
                ? 'consumable'
                : 'service'
            : cur.item_type);
        const nextTrack = nextType !== 'service';
        let unitText = i.unit !== undefined ? i.unit?.trim() || null : cur.unit;
        if (i.uomId) {
          const u = (await tx.query(`SELECT symbol FROM uoms WHERE id=$1 AND is_active`, [i.uomId]))
            .rows[0];
          if (!u) throw fail('UOM_NOT_FOUND', 404, 'Unit of measure not found');
          if (i.unit === undefined) unitText = u.symbol as string;
        }
        const reorderMilli =
          i.reorderLevel !== undefined
            ? toMilli(i.reorderLevel).toString()
            : cur.reorder_level_milli;
        await tx.query(
          `UPDATE items
              SET name=$2, description=$3, sku=$4, item_type=$5, item_group_id=$6, uom_id=$7,
                  unit=$8, unit_price=$9, cost_price=$10, reorder_level_milli=$11,
                  tax_rate_bp=$12, is_active=$13, track_stock=$14,
                  publish_to_vendor_network=$15, updated_at=now()
            WHERE id=$1`,
          [
            id,
            i.name?.trim() ?? cur.name,
            i.description !== undefined ? i.description || null : cur.description,
            i.sku !== undefined ? i.sku?.trim() || null : cur.sku,
            nextType,
            i.itemGroupId !== undefined ? i.itemGroupId : cur.item_group_id,
            i.uomId !== undefined ? i.uomId : cur.uom_id,
            unitText,
            i.unitPrice ?? String(cur.unit_price),
            i.costPrice !== undefined ? i.costPrice : cur.cost_price,
            reorderMilli,
            i.taxRateBp ?? cur.tax_rate_bp,
            i.isActive ?? cur.is_active,
            nextTrack,
            i.publishToVendorNetwork ?? cur.publish_to_vendor_network ?? false,
          ],
        );
        await syncInventoryItemToVendor(tx, a.tenantId, id);
        await this.audit.record(tx, {
          module: 'inventory',
          action: 'item_updated',
          entityType: 'item',
          entityId: id,
          summary: `Inventory item ${i.name?.trim() ?? cur.name} updated`,
        });
      });
    } catch (e) {
      if (isUnique(e, 'items_name_live'))
        throw fail('DUPLICATE_ITEM', 409, 'You already have an item with this name');
      if (isUnique(e, 'items_sku_live'))
        throw fail('DUPLICATE_SKU', 409, 'Another active item already uses this SKU');
      throw e;
    }
    return this.getItem(a.tenantId, id);
  }

  // ---------------------------------------------------------------- stock balances & engine

  private async policy(tx: Tx): Promise<'block' | 'warn' | 'allow'> {
    return ((await tx.query(`SELECT negative_stock_policy FROM tenant_settings`)).rows[0]
      ?.negative_stock_policy ?? 'block') as 'block' | 'warn' | 'allow';
  }

  async lockBalance(
    tx: Tx,
    tenantId: string,
    itemId: string,
    warehouseId: string,
  ): Promise<StockBalanceState> {
    await tx.query(
      `INSERT INTO stock_balances (tenant_id, item_id, warehouse_id, quantity_milli, avg_cost, value)
       VALUES ($1,$2,$3,0,0,0)
       ON CONFLICT (tenant_id, item_id, warehouse_id) DO NOTHING`,
      [tenantId, itemId, warehouseId],
    );
    const r = (
      await tx.query(
        `SELECT quantity_milli, avg_cost, value FROM stock_balances
          WHERE item_id=$1 AND warehouse_id=$2 FOR UPDATE`,
        [itemId, warehouseId],
      )
    ).rows[0];
    return r
      ? {
          quantityMilli: BigInt(r.quantity_milli),
          avgCost: BigInt(r.avg_cost),
          value: BigInt(r.value),
        }
      : ZERO_BAL;
  }

  private async saveBalance(tx: Tx, itemId: string, warehouseId: string, next: StockBalanceState) {
    await tx.query(
      `UPDATE stock_balances
          SET quantity_milli=$3, avg_cost=$4, value=$5, updated_at=now()
        WHERE item_id=$1 AND warehouse_id=$2`,
      [
        itemId,
        warehouseId,
        next.quantityMilli.toString(),
        next.avgCost.toString(),
        next.value.toString(),
      ],
    );
    const tid = (
      await tx.query<{ t: string | null }>(
        `SELECT NULLIF(current_setting('app.tenant_id', true), '') AS t`,
      )
    ).rows[0]?.t;
    if (tid) {
      await syncInventoryItemToVendor(tx, tid, itemId);
    }
  }

  async checkLowStockAlert(
    tx: Tx,
    tenantId: string,
    itemId: string,
    prevTotalMilli: bigint,
    nextTotalMilli: bigint,
  ) {
    const it = (
      await tx.query(`SELECT name, unit, reorder_level_milli FROM items WHERE id=$1`, [itemId])
    ).rows[0];
    if (!it) return;
    const reorder = BigInt(it.reorder_level_milli);
    if (reorder <= 0n) return;
    // Trigger when stock drops to/below reorder level from above, or continues dropping below it.
    if (nextTotalMilli <= reorder && nextTotalMilli < prevTotalMilli) {
      await tx.query(
        `INSERT INTO outbox_events (tenant_id, event_type, aggregate_type, aggregate_id, payload)
         VALUES ($1,'inventory.low_stock','item',$2,$3)`,
        [
          tenantId,
          itemId,
          JSON.stringify({
            itemId,
            itemName: it.name,
            unit: it.unit ?? null,
            onHand: fmt(nextTotalMilli),
            reorderLevel: fmt(reorder),
          }),
        ],
      );
    }
  }

  // ---------------------------------------------------------------- stock entries (INV-005)

  async createStockEntry(
    a: InventoryActor,
    i: z.infer<typeof stockEntrySchema>,
    idempotencyKey?: string,
  ) {
    if (i.entryDate > this.today()) {
      throw fail('FUTURE_DATE', 422, 'A stock entry cannot be dated in the future');
    }

    return this.db.forTenant(a.tenantId, async (tx) => {
      if (idempotencyKey) {
        const hit = await tx.query(
          `SELECT id FROM stock_entries WHERE idempotency_key = $1 AND created_by = $2 LIMIT 1`,
          [idempotencyKey, a.userId],
        );
        if (hit.rows[0]) return this.getStockEntryIn(tx, hit.rows[0].id as string);
      }

      const warehouseId = await this.resolveWarehouse(tx, a.tenantId, i.warehouseId);
      const toWarehouseId =
        i.kind === 'transfer' ? await this.resolveWarehouse(tx, a.tenantId, i.toWarehouseId) : null;
      if (i.kind === 'transfer' && toWarehouseId === warehouseId) {
        throw fail('SAME_WAREHOUSE', 422, 'Source and destination warehouses must be different');
      }

      // Validate all items and compute base quantities in thousandths.
      const resolvedLines: Array<{
        lineNo: number;
        itemId: string;
        itemName: string;
        itemUnit: string | null;
        itemCostPrice: bigint;
        uomId: string | null;
        qtyMilli: bigint;
        baseQtyMilli: bigint;
        inputUnitCost?: bigint;
        note?: string;
      }> = [];

      for (let idx = 0; idx < i.lines.length; idx++) {
        const l = i.lines[idx]!;
        const it = (
          await tx.query(
            `SELECT id, name, unit, uom_id, item_type, track_stock, cost_price, is_active
               FROM items WHERE id=$1`,
            [l.itemId],
          )
        ).rows[0];
        if (!it) throw fail('ITEM_NOT_FOUND', 404, `Item on line ${idx + 1} not found`);
        if (!it.is_active) throw fail('ITEM_INACTIVE', 409, `Item "${it.name}" is inactive`);
        if (!it.track_stock || it.item_type === 'service') {
          throw fail(
            'NOT_STOCK_ITEM',
            409,
            `Item "${it.name}" is a ${it.item_type} item and cannot be moved in stock entries`,
          );
        }

        const isNeg = l.quantity.startsWith('-');
        const absMilli = toMilli(l.quantity.replace('-', ''));
        if (absMilli === 0n)
          throw fail('ZERO_QUANTITY', 422, `Line ${idx + 1} quantity cannot be zero`);
        if (isNeg && i.kind !== 'adjustment') {
          throw fail(
            'NEGATIVE_QUANTITY',
            422,
            `Line ${idx + 1} quantity must be positive for a ${i.kind}`,
          );
        }
        const signedQty = isNeg ? -absMilli : absMilli;
        // Pack dates belong to stock coming in; on anything going out they would describe nothing.
        const incoming =
          i.kind === 'receipt' || i.kind === 'opening' || (i.kind === 'adjustment' && !isNeg);
        if ((l.manufactureDate || l.expiryDate) && !incoming)
          throw fail(
            'DATES_ON_OUTGOING',
            422,
            `Line ${idx + 1}: manufacturing and expiry dates are recorded only when stock comes in`,
          );
        const factor = l.uomId
          ? await this.resolveConversionFactor(tx, l.itemId, l.uomId, it.uom_id as string | null)
          : 1000n;
        const baseQty =
          signedQty < 0n
            ? -convertUomQuantity(-signedQty, factor)
            : convertUomQuantity(signedQty, factor);

        resolvedLines.push({
          lineNo: idx + 1,
          itemId: l.itemId,
          itemName: it.name as string,
          itemUnit: (it.unit as string | null) ?? null,
          itemCostPrice: BigInt(it.cost_price ?? 0),
          uomId: l.uomId ?? null,
          qtyMilli: signedQty,
          baseQtyMilli: baseQty,
          inputUnitCost: l.unitCost !== undefined ? BigInt(l.unitCost) : undefined,
          note: l.note,
        });
      }

      const lockKeys = new Map<string, { itemId: string; warehouseId: string }>();
      for (const l of resolvedLines) {
        lockKeys.set(`${l.itemId}:${warehouseId}`, { itemId: l.itemId, warehouseId });
        if (toWarehouseId) {
          lockKeys.set(`${l.itemId}:${toWarehouseId}`, {
            itemId: l.itemId,
            warehouseId: toWarehouseId,
          });
        }
      }
      const sortedLocks = [...lockKeys.values()].sort((x, y) =>
        x.itemId !== y.itemId
          ? x.itemId.localeCompare(y.itemId)
          : x.warehouseId.localeCompare(y.warehouseId),
      );
      const balances = new Map<string, StockBalanceState>();
      for (const k of sortedLocks) {
        balances.set(
          `${k.itemId}:${k.warehouseId}`,
          await this.lockBalance(tx, a.tenantId, k.itemId, k.warehouseId),
        );
      }

      // Capture pre-entry total on-hand per item for low-stock transition detection.
      const uniqueItemIds = [...new Set(resolvedLines.map((l) => l.itemId))];
      const prevTotals = new Map<string, bigint>();
      const totRows = await tx.query(
        `SELECT item_id, COALESCE(SUM(quantity_milli), 0) AS q FROM stock_balances WHERE item_id = ANY($1::uuid[]) GROUP BY item_id`,
        [uniqueItemIds],
      );
      for (const r of totRows.rows) prevTotals.set(r.item_id as string, BigInt(r.q));

      const negPolicy = await this.policy(tx);
      const method = await costingMethod(tx);
      const entryId = randomUUID();
      const number = await nextNumber(tx, a.tenantId, 'stock_entry', 'SE-');

      // Execute movements and accumulate net inventory value change for the ledger.
      let totalInventoryDelta = 0n;
      const lineRecords: Array<{
        id: string;
        lineNo: number;
        itemId: string;
        uomId: string | null;
        qtyMilli: bigint;
        baseQtyMilli: bigint;
        unitCost: bigint;
        value: bigint;
        note?: string;
      }> = [];
      const movementInserts: Array<{
        itemId: string;
        warehouseId: string;
        qtyMilli: bigint;
        kind: string;
        unitCost: bigint;
        value: bigint;
        balanceQtyMilli: bigint;
        note?: string;
      }> = [];

      for (const l of resolvedLines) {
        const srcKey = `${l.itemId}:${warehouseId}`;
        const curSrc = balances.get(srcKey) ?? ZERO_BAL;

        if (i.kind === 'transfer' && toWarehouseId) {
          const dstKey = `${l.itemId}:${toWarehouseId}`;
          const curDst = balances.get(dstKey) ?? ZERO_BAL;
          if (negPolicy === 'block' && curSrc.quantityMilli - l.baseQtyMilli < 0n) {
            throw fail(
              'INSUFFICIENT_STOCK',
              409,
              `Not enough ${l.itemName} in source warehouse: ${fmt(curSrc.quantityMilli)}${l.itemUnit ? ` ${l.itemUnit}` : ''} available`,
            );
          }
          const taken = await takeLayers(tx, l.itemId, warehouseId, l.baseQtyMilli, method);
          const out = issueFromLayers(curSrc, l.baseQtyMilli, taken, method, l.itemCostPrice);
          // the destination receives exactly the value that left, so total stock value is unchanged
          const transferValue = -out.valueDelta;
          const nextDestQty = curDst.quantityMilli + l.baseQtyMilli;
          const nextDestValue = curDst.value + transferValue;
          const into = {
            unitCost: out.unitCost,
            valueDelta: transferValue,
            next: {
              quantityMilli: nextDestQty,
              avgCost:
                nextDestQty > 0n && nextDestValue > 0n
                  ? divHalfUp(nextDestValue * 1000n, nextDestQty)
                  : out.unitCost,
              value: nextDestValue,
            },
          };
          balances.set(srcKey, out.next);
          balances.set(dstKey, into.next);
          // the same batches, with their costs and expiry dates, now sit in the other warehouse
          const lineId = randomUUID();
          for (const part of taken.parts)
            await addLayer(tx, {
              tenantId: a.tenantId,
              itemId: l.itemId,
              warehouseId: toWarehouseId,
              date: i.entryDate,
              qtyMilli: part.qtyMilli,
              unitCost: part.unitCost,
              expiryDate: part.expiryDate,
              sourceType: 'stock_entry_line',
              sourceId: lineId,
            });
          await addLayer(tx, {
            tenantId: a.tenantId,
            itemId: l.itemId,
            warehouseId: toWarehouseId,
            date: i.entryDate,
            qtyMilli: l.baseQtyMilli - taken.qtyMilli,
            unitCost: out.unitCost,
            sourceType: 'stock_entry_line',
            sourceId: lineId,
          });
          lineRecords.push({
            id: lineId,
            lineNo: l.lineNo,
            itemId: l.itemId,
            uomId: l.uomId,
            qtyMilli: l.qtyMilli,
            baseQtyMilli: l.baseQtyMilli,
            unitCost: out.unitCost,
            value: -out.valueDelta,
            note: l.note,
          });
          movementInserts.push(
            {
              itemId: l.itemId,
              warehouseId,
              qtyMilli: -l.baseQtyMilli,
              kind: 'transfer_out',
              unitCost: out.unitCost,
              value: out.valueDelta,
              balanceQtyMilli: out.next.quantityMilli,
              note: l.note ?? i.note,
            },
            {
              itemId: l.itemId,
              warehouseId: toWarehouseId,
              qtyMilli: l.baseQtyMilli,
              kind: 'transfer_in',
              unitCost: into.unitCost,
              value: into.valueDelta,
              balanceQtyMilli: into.next.quantityMilli,
              note: l.note ?? i.note,
            },
          );
        } else if (
          i.kind === 'receipt' ||
          i.kind === 'opening' ||
          (i.kind === 'adjustment' && l.baseQtyMilli > 0n)
        ) {
          const unitCost =
            l.inputUnitCost ?? (curSrc.avgCost > 0n ? curSrc.avgCost : l.itemCostPrice);
          const moved = applyReceipt(curSrc, l.baseQtyMilli, unitCost);
          balances.set(srcKey, moved.next);
          totalInventoryDelta += moved.valueDelta;
          const lineId = randomUUID();
          await addLayer(tx, {
            tenantId: a.tenantId,
            itemId: l.itemId,
            warehouseId,
            date: i.entryDate,
            // stock that only fills a shortfall below zero is already gone
            qtyMilli:
              curSrc.quantityMilli < 0n
                ? moved.next.quantityMilli > 0n
                  ? moved.next.quantityMilli
                  : 0n
                : l.baseQtyMilli,
            unitCost: moved.unitCost,
            expiryDate: i.lines[l.lineNo - 1]?.expiryDate ?? null,
            sourceType: 'stock_entry_line',
            sourceId: lineId,
          });
          lineRecords.push({
            id: lineId,
            lineNo: l.lineNo,
            itemId: l.itemId,
            uomId: l.uomId,
            qtyMilli: l.qtyMilli,
            baseQtyMilli: l.baseQtyMilli,
            unitCost: moved.unitCost,
            value: moved.valueDelta,
            note: l.note,
          });
          movementInserts.push({
            itemId: l.itemId,
            warehouseId,
            qtyMilli: l.baseQtyMilli,
            kind: i.kind,
            unitCost: moved.unitCost,
            value: moved.valueDelta,
            balanceQtyMilli: moved.next.quantityMilli,
            note: l.note ?? i.note,
          });
        } else {
          // issue or negative adjustment
          const outQty = l.baseQtyMilli < 0n ? -l.baseQtyMilli : l.baseQtyMilli;
          if (negPolicy === 'block' && curSrc.quantityMilli - outQty < 0n) {
            throw fail(
              'INSUFFICIENT_STOCK',
              409,
              `Not enough ${l.itemName} in stock: ${fmt(curSrc.quantityMilli)}${l.itemUnit ? ` ${l.itemUnit}` : ''} available`,
            );
          }
          const taken = await takeLayers(tx, l.itemId, warehouseId, outQty, method);
          const moved = issueFromLayers(curSrc, outQty, taken, method, l.itemCostPrice);
          balances.set(srcKey, moved.next);
          totalInventoryDelta += moved.valueDelta;
          lineRecords.push({
            id: randomUUID(),
            lineNo: l.lineNo,
            itemId: l.itemId,
            uomId: l.uomId,
            qtyMilli: l.qtyMilli,
            baseQtyMilli: -outQty,
            unitCost: moved.unitCost,
            value: moved.valueDelta,
            note: l.note,
          });
          movementInserts.push({
            itemId: l.itemId,
            warehouseId,
            qtyMilli: -outQty,
            kind: i.kind,
            unitCost: moved.unitCost,
            value: moved.valueDelta,
            balanceQtyMilli: moved.next.quantityMilli,
            note: l.note ?? i.note,
          });
        }
      }

      // Post to ledger if total inventory value changed (transfers have delta = 0).
      let journalEntryId: string | null = null;
      if (totalInventoryDelta !== 0n) {
        if (!i.contraAccountId) {
          throw fail(
            'ACCOUNT_REQUIRED',
            422,
            'Choose the ledger account for this stock entry (for example Owner’s capital for opening stock, or an expense account for issues and losses)',
          );
        }
        const acc = (
          await tx.query(`SELECT code, type, is_active FROM accounts WHERE id=$1`, [
            i.contraAccountId,
          ])
        ).rows[0];
        if (!acc || !acc.is_active) {
          throw fail('INVALID_ACCOUNT', 422, 'Choose an active ledger account');
        }
        const absVal = totalInventoryDelta > 0n ? totalInventoryDelta : -totalInventoryDelta;
        const posted = await this.posting.post(tx, a.tenantId, {
          entryDate: i.entryDate,
          sourceType: 'stock_entry',
          sourceId: entryId,
          currency: 'NGN',
          memo: `Stock ${i.kind} ${number}${i.note ? `: ${i.note}` : ''}`,
          postedBy: a.userId,
          lines:
            totalInventoryDelta > 0n
              ? [
                  { accountKey: 'INVENTORY', debit: absVal },
                  { accountCode: acc.code as string, credit: absVal },
                ]
              : [
                  { accountCode: acc.code as string, debit: absVal },
                  { accountKey: 'INVENTORY', credit: absVal },
                ],
        });
        journalEntryId = posted.id;
      }

      // Persist stock entry, lines, updated balances, and movements.
      await tx.query(
        `INSERT INTO stock_entries
           (id, tenant_id, number, kind, entry_date, warehouse_id, to_warehouse_id, contra_account_id, journal_entry_id, reference, idempotency_key, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          entryId,
          a.tenantId,
          number,
          i.kind,
          i.entryDate,
          warehouseId,
          toWarehouseId,
          i.contraAccountId ?? null,
          journalEntryId,
          i.reference ?? null,
          idempotencyKey ?? null,
          i.note ?? null,
          a.userId,
        ],
      );

      for (const lr of lineRecords) {
        await tx.query(
          `INSERT INTO stock_entry_lines
             (id, tenant_id, stock_entry_id, line_no, item_id, uom_id, quantity_milli, base_quantity_milli, unit_cost, value, note,
              manufacture_date, expiry_date)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            lr.id,
            a.tenantId,
            entryId,
            lr.lineNo,
            lr.itemId,
            lr.uomId,
            lr.qtyMilli.toString(),
            lr.baseQtyMilli.toString(),
            lr.unitCost.toString(),
            lr.value.toString(),
            lr.note ?? null,
            i.lines[lr.lineNo - 1]?.manufactureDate ?? null,
            i.lines[lr.lineNo - 1]?.expiryDate ?? null,
          ],
        );
      }

      for (const k of sortedLocks) {
        const next = balances.get(`${k.itemId}:${k.warehouseId}`)!;
        await this.saveBalance(tx, k.itemId, k.warehouseId, next);
      }

      for (const m of movementInserts) {
        await tx.query(
          `INSERT INTO stock_movements
             (id, tenant_id, item_id, warehouse_id, movement_date, quantity_milli, kind,
              unit_cost, value, balance_qty_milli, source_type, source_id, entry_id, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'stock_entry',$11,$12,$13,$14)`,
          [
            randomUUID(),
            a.tenantId,
            m.itemId,
            m.warehouseId,
            i.entryDate,
            m.qtyMilli.toString(),
            m.kind,
            m.unitCost.toString(),
            m.value.toString(),
            m.balanceQtyMilli.toString(),
            entryId,
            journalEntryId,
            m.note ?? null,
            a.userId,
          ],
        );
      }

      // Check low-stock alerts for any item whose total decreased.
      const nextTotRows = await tx.query(
        `SELECT item_id, COALESCE(SUM(quantity_milli), 0) AS q FROM stock_balances WHERE item_id = ANY($1::uuid[]) GROUP BY item_id`,
        [uniqueItemIds],
      );
      for (const r of nextTotRows.rows) {
        const itemId = r.item_id as string;
        await this.checkLowStockAlert(
          tx,
          a.tenantId,
          itemId,
          prevTotals.get(itemId) ?? 0n,
          BigInt(r.q),
        );
      }

      await this.audit.record(tx, {
        module: 'inventory',
        action: `stock_${i.kind}`,
        category: 'financial',
        entityType: 'stock_entry',
        entityId: entryId,
        summary: `Stock ${i.kind} ${number} recorded (${resolvedLines.length} line${resolvedLines.length === 1 ? '' : 's'})`,
      });

      return this.getStockEntryIn(tx, entryId);
    });
  }

  async listStockEntries(
    tenantId: string,
    q: {
      kind?: string;
      warehouseId?: string;
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    },
    branchScope: 'all' | string[] = 'all',
  ) {
    const limit = q.limit ?? 50;
    const branchFilter = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT se.id, se.number, se.kind, se.entry_date::text AS entry_date,
                se.warehouse_id, w.name AS warehouse_name,
                se.to_warehouse_id, tw.name AS to_warehouse_name,
                se.journal_entry_id, se.reference, se.note, u.name AS created_by_name,
                COUNT(l.id)::int AS line_count,
                COALESCE(SUM(ABS(l.value)), 0) AS total_value
           FROM stock_entries se
           JOIN warehouses w ON w.id = se.warehouse_id
           LEFT JOIN warehouses tw ON tw.id = se.to_warehouse_id
           LEFT JOIN users u ON u.id = se.created_by
           LEFT JOIN stock_entry_lines l ON l.stock_entry_id = se.id
          WHERE ($1::text IS NULL OR se.kind = $1)
            AND ($2::uuid IS NULL OR se.warehouse_id = $2 OR se.to_warehouse_id = $2)
            AND ($3::date IS NULL OR se.entry_date >= $3)
            AND ($4::date IS NULL OR se.entry_date <= $4)
            AND ($7::uuid[] IS NULL OR w.branch_id IS NULL OR w.branch_id = ANY($7::uuid[]))
          GROUP BY se.id, w.name, tw.name, u.name
          ORDER BY se.entry_date DESC, se.created_at DESC
          LIMIT $5 OFFSET $6`,
        [
          q.kind ?? null,
          q.warehouseId ?? null,
          q.from ?? null,
          q.to ?? null,
          limit + 1,
          q.offset ?? 0,
          branchFilter,
        ],
      );
      const page = r.rows.slice(0, limit);
      return {
        entries: page.map((x) => ({
          id: x.id as string,
          number: x.number as string,
          kind: x.kind as string,
          entryDate: x.entry_date as string,
          warehouseId: x.warehouse_id as string,
          warehouseName: x.warehouse_name as string,
          toWarehouseId: (x.to_warehouse_id as string | null) ?? null,
          toWarehouseName: (x.to_warehouse_name as string | null) ?? null,
          journalEntryId: (x.journal_entry_id as string | null) ?? null,
          reference: (x.reference as string | null) ?? null,
          note: (x.note as string | null) ?? null,
          createdByName: (x.created_by_name as string | null) ?? null,
          lineCount: x.line_count as number,
          totalValue: String(x.total_value),
        })),
        more: r.rows.length > limit,
      };
    });
  }

  async getStockEntry(tenantId: string, id: string, branchScope: 'all' | string[] = 'all') {
    return this.db.forTenant(tenantId, async (tx) => {
      if (branchScope !== 'all') {
        const chk = (
          await tx.query(
            `SELECT w.branch_id FROM stock_entries se JOIN warehouses w ON w.id = se.warehouse_id WHERE se.id=$1`,
            [id],
          )
        ).rows[0];
        if (!chk) throw fail('STOCK_ENTRY_NOT_FOUND', 404, 'Stock entry not found');
        if (chk.branch_id && !branchScope.includes(chk.branch_id as string)) {
          throw fail('FORBIDDEN', 403, 'You do not have access to stock entries in this branch');
        }
      }
      return this.getStockEntryIn(tx, id);
    });
  }

  private async getStockEntryIn(tx: Tx, id: string) {
    const r = await tx.query(
      `SELECT se.id, se.number, se.kind, se.entry_date::text AS entry_date,
              se.warehouse_id, w.name AS warehouse_name,
              se.to_warehouse_id, tw.name AS to_warehouse_name,
              se.contra_account_id, a.code AS contra_code, a.name AS contra_name,
              se.journal_entry_id, se.reference, se.note, u.name AS created_by_name, se.created_at
         FROM stock_entries se
         JOIN warehouses w ON w.id = se.warehouse_id
         LEFT JOIN warehouses tw ON tw.id = se.to_warehouse_id
         LEFT JOIN accounts a ON a.id = se.contra_account_id
         LEFT JOIN users u ON u.id = se.created_by
        WHERE se.id = $1`,
      [id],
    );
    if (!r.rows[0]) throw fail('STOCK_ENTRY_NOT_FOUND', 404, 'Stock entry not found');
    const x = r.rows[0];
    const lines = await tx.query(
      `SELECT l.line_no, l.item_id, i.name AS item_name, i.sku, i.unit,
              l.uom_id, u.symbol AS uom_symbol,
              l.quantity_milli, l.base_quantity_milli, l.unit_cost, l.value, l.note, i.item_type,
              l.manufacture_date::text AS manufacture_date, l.expiry_date::text AS expiry_date
         FROM stock_entry_lines l
         JOIN items i ON i.id = l.item_id
         LEFT JOIN uoms u ON u.id = l.uom_id
        WHERE l.stock_entry_id = $1
        ORDER BY l.line_no`,
      [id],
    );
    return {
      id: x.id as string,
      number: x.number as string,
      kind: x.kind as string,
      entryDate: x.entry_date as string,
      warehouseId: x.warehouse_id as string,
      warehouseName: x.warehouse_name as string,
      toWarehouseId: (x.to_warehouse_id as string | null) ?? null,
      toWarehouseName: (x.to_warehouse_name as string | null) ?? null,
      contraAccountId: (x.contra_account_id as string | null) ?? null,
      contraAccount: x.contra_code ? `${x.contra_code} ${x.contra_name}` : null,
      journalEntryId: (x.journal_entry_id as string | null) ?? null,
      reference: (x.reference as string | null) ?? null,
      note: (x.note as string | null) ?? null,
      createdByName: (x.created_by_name as string | null) ?? null,
      lines: lines.rows.map((l) => ({
        lineNo: l.line_no as number,
        itemId: l.item_id as string,
        itemName: l.item_name as string,
        sku: (l.sku as string | null) ?? null,
        unit: (l.unit as string | null) ?? null,
        uomId: (l.uom_id as string | null) ?? null,
        uomSymbol: (l.uom_symbol as string | null) ?? null,
        quantityMilli: String(l.quantity_milli),
        baseQuantityMilli: String(l.base_quantity_milli),
        unitCost: String(l.unit_cost),
        value: String(l.value),
        note: (l.note as string | null) ?? null,
        itemType: l.item_type as 'stock' | 'service' | 'consumable',
        manufactureDate: (l.manufacture_date as string | null) ?? null,
        expiryDate: (l.expiry_date as string | null) ?? null,
      })),
    };
  }

  // ---------------------------------------------------------------- CSV import (INV-014)

  async importCsv(a: InventoryActor, i: z.infer<typeof inventoryImportSchema>) {
    let parsed: ReturnType<typeof readInventoryCsv>;
    try {
      parsed = readInventoryCsv(i.csv);
    } catch (e) {
      throw fail('INVALID_CSV', 422, (e as Error).message);
    }

    return this.db.forTenant(a.tenantId, async (tx) => {
      const existing = await tx.query(
        `SELECT lower(btrim(name)) AS n, lower(btrim(sku)) AS s FROM items WHERE is_active`,
      );
      const existingNames = new Set(existing.rows.map((r) => r.n as string));
      const existingSkus = new Set(existing.rows.map((r) => r.s as string).filter(Boolean));

      const rows = parsed.rows.map((row) => {
        if (row.status !== 'ok' || !row.data) return row;
        if (existingNames.has(row.data.name.toLowerCase())) {
          return {
            ...row,
            status: 'duplicate' as const,
            reason: 'An active item with this name already exists',
          };
        }
        if (row.data.sku && existingSkus.has(row.data.sku.toLowerCase())) {
          return {
            ...row,
            status: 'duplicate' as const,
            reason: 'An active item with this SKU already exists',
          };
        }
        return row;
      });

      const okRows = rows.filter((r) => r.status === 'ok' && r.data);
      const summary = {
        total: rows.length,
        valid: okRows.length,
        duplicates: rows.filter((r) => r.status === 'duplicate').length,
        invalid: rows.filter((r) => r.status === 'invalid').length,
        ignoredColumns: parsed.ignoredColumns,
      };

      if (!i.commit || okRows.length === 0) {
        return { committed: false, imported: 0, openingEntryNumber: null, summary, rows };
      }

      // Resolve or create item groups referenced in the CSV.
      const groupMap = new Map<string, string>();
      const existingGroups = await tx.query(
        `SELECT id, lower(btrim(name)) AS n FROM item_groups WHERE is_active`,
      );
      for (const g of existingGroups.rows) groupMap.set(g.n as string, g.id as string);

      const openingLines: Array<{ itemId: string; quantity: string; unitCost?: string }> = [];

      for (const row of okRows) {
        const d = row.data!;
        let groupId: string | null = null;
        if (d.groupName) {
          const gk = d.groupName.toLowerCase();
          groupId = groupMap.get(gk) ?? null;
          if (!groupId) {
            const gid = randomUUID();
            await tx.query(`INSERT INTO item_groups (id, tenant_id, name) VALUES ($1,$2,$3)`, [
              gid,
              a.tenantId,
              d.groupName,
            ]);
            groupMap.set(gk, gid);
            groupId = gid;
          }
        }
        const itemId = randomUUID();
        await tx.query(
          `INSERT INTO items
             (id, tenant_id, name, description, sku, item_type, item_group_id, unit,
              unit_price, cost_price, reorder_level_milli, tax_rate_bp, track_stock, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [
            itemId,
            a.tenantId,
            d.name,
            d.description ?? null,
            d.sku ?? null,
            d.itemType,
            groupId,
            d.unit ?? null,
            d.unitPrice,
            d.costPrice ?? null,
            d.reorderLevelMilli,
            d.taxRateBp,
            d.itemType !== 'service',
            a.userId,
          ],
        );

        if (BigInt(d.openingQtyMilli) > 0n) {
          openingLines.push({
            itemId,
            quantity: fmt(BigInt(d.openingQtyMilli)),
            unitCost: d.costPrice ?? '0',
          });
        }
      }

      let openingEntryNumber: string | null = null;
      if (openingLines.length > 0) {
        // Pick Owner's capital (3100) by default if openingAccountId was not provided and value > 0.
        let contraAccountId = i.openingAccountId;
        if (!contraAccountId) {
          const eq = await tx.query(
            `SELECT id FROM accounts WHERE code='3100' AND is_active LIMIT 1`,
          );
          contraAccountId = (eq.rows[0]?.id as string | undefined) ?? undefined;
        }
        // Record opening stock inside the same transaction via helper
        const warehouseId = await this.resolveWarehouse(tx, a.tenantId, i.warehouseId);
        const entryDate = i.openingDate ?? this.today();
        const entryId = randomUUID();
        openingEntryNumber = await nextNumber(tx, a.tenantId, 'stock_entry', 'SE-');
        let totalVal = 0n;
        const lineVals: Array<{
          lineNo: number;
          itemId: string;
          qty: bigint;
          cost: bigint;
          val: bigint;
        }> = [];
        for (let idx = 0; idx < openingLines.length; idx++) {
          const ol = openingLines[idx]!;
          const qty = toMilli(ol.quantity);
          const cost = BigInt(ol.unitCost ?? '0');
          const cur = await this.lockBalance(tx, a.tenantId, ol.itemId, warehouseId);
          const moved = applyReceipt(cur, qty, cost);
          await this.saveBalance(tx, ol.itemId, warehouseId, moved.next);
          await addLayer(tx, {
            tenantId: a.tenantId,
            itemId: ol.itemId,
            warehouseId,
            date: lagosDate(this.clock.now()),
            qtyMilli:
              cur.quantityMilli < 0n
                ? moved.next.quantityMilli > 0n
                  ? moved.next.quantityMilli
                  : 0n
                : qty,
            unitCost: moved.unitCost,
            sourceType: 'inventory_import',
          });
          totalVal += moved.valueDelta;
          lineVals.push({
            lineNo: idx + 1,
            itemId: ol.itemId,
            qty,
            cost: moved.unitCost,
            val: moved.valueDelta,
          });
        }
        let journalEntryId: string | null = null;
        if (totalVal > 0n && contraAccountId) {
          const acc = (
            await tx.query(`SELECT code FROM accounts WHERE id=$1 AND is_active`, [contraAccountId])
          ).rows[0];
          if (acc) {
            const posted = await this.posting.post(tx, a.tenantId, {
              entryDate,
              sourceType: 'stock_entry',
              sourceId: entryId,
              currency: 'NGN',
              memo: `Opening stock import ${openingEntryNumber}`,
              postedBy: a.userId,
              lines: [
                { accountKey: 'INVENTORY', debit: totalVal },
                { accountCode: acc.code as string, credit: totalVal },
              ],
            });
            journalEntryId = posted.id;
          }
        }
        await tx.query(
          `INSERT INTO stock_entries
             (id, tenant_id, number, kind, entry_date, warehouse_id, contra_account_id, journal_entry_id, note, created_by)
           VALUES ($1,$2,$3,'opening',$4,$5,$6,$7,'CSV opening stock import',$8)`,
          [
            entryId,
            a.tenantId,
            openingEntryNumber,
            entryDate,
            warehouseId,
            contraAccountId ?? null,
            journalEntryId,
            a.userId,
          ],
        );
        for (const lv of lineVals) {
          await tx.query(
            `INSERT INTO stock_entry_lines
               (id, tenant_id, stock_entry_id, line_no, item_id, quantity_milli, base_quantity_milli, unit_cost, value)
             VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8)`,
            [
              randomUUID(),
              a.tenantId,
              entryId,
              lv.lineNo,
              lv.itemId,
              lv.qty.toString(),
              lv.cost.toString(),
              lv.val.toString(),
            ],
          );
          await tx.query(
            `INSERT INTO stock_movements
               (id, tenant_id, item_id, warehouse_id, movement_date, quantity_milli, kind,
                unit_cost, value, balance_qty_milli, source_type, source_id, entry_id, note, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,'opening',$7,$8,$6,'stock_entry',$9,$10,'CSV opening stock import',$11)`,
            [
              randomUUID(),
              a.tenantId,
              lv.itemId,
              warehouseId,
              entryDate,
              lv.qty.toString(),
              lv.cost.toString(),
              lv.val.toString(),
              entryId,
              journalEntryId,
              a.userId,
            ],
          );
        }
      }

      await this.audit.record(tx, {
        module: 'inventory',
        action: 'items_imported',
        category: 'data',
        summary: `Imported ${okRows.length} inventory item${okRows.length === 1 ? '' : 's'} from CSV${openingEntryNumber ? ` (opening entry ${openingEntryNumber})` : ''}`,
      });

      return {
        committed: true,
        imported: okRows.length,
        openingEntryNumber,
        summary,
        rows,
      };
    });
  }
}
