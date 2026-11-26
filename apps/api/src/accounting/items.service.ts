import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { itemSchema, updateItemSchema } from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { likePattern } from './shared.js';
import { StockService } from './stock.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

const view = (r: Record<string, unknown>, stock?: bigint) => ({
  id: r.id as string,
  name: r.name as string,
  description: (r.description as string | null) ?? null,
  sku: (r.sku as string | null) ?? null,
  unit: (r.unit as string | null) ?? null,
  unitPrice: String(r.unit_price),
  costPrice: r.cost_price === null ? null : String(r.cost_price),
  taxRateBp: r.tax_rate_bp as number,
  isActive: r.is_active as boolean,
  trackStock: r.track_stock as boolean,
  /** Quantity in stock in thousandths (1500 is 1.5), or null when stock is not counted for this item. */
  stockMilli: r.track_stock ? (stock ?? 0n).toString() : null,
});
const COLS =
  'id, name, description, sku, unit, unit_price, cost_price, tax_rate_bp, is_active, track_stock';
const isNameClash = (e: unknown) =>
  (e as { code?: string; constraint?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === 'items_name_live';
const isSkuClash = (e: unknown) =>
  (e as { code?: string; constraint?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === 'items_sku_live';

/** The price list. Items are retired rather than deleted, so the history of who sold what stays readable. */
@Injectable()
export class ItemsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(StockService) private readonly stock: StockService,
  ) {}

  async list(
    tenantId: string,
    q: { search?: string; active?: boolean; limit?: number; offset?: number },
  ) {
    const limit = q.limit ?? 50;
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT ${COLS} FROM items
          WHERE is_active = $1
            AND ($2::text IS NULL OR name ILIKE $2 OR sku ILIKE $2 OR description ILIKE $2)
          ORDER BY lower(name) LIMIT $3 OFFSET $4`,
        [q.active ?? true, likePattern(q.search), limit + 1, q.offset ?? 0],
      );
      const page = r.rows.slice(0, limit);
      const onHand = await this.stock.onHand(
        tx,
        page.map((x) => x.id as string),
      );
      return { items: page.map((x) => view(x, onHand.get(x.id))), more: r.rows.length > limit };
    });
  }

  private async write<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (isNameClash(e))
        throw fail('DUPLICATE_ITEM', 409, 'You already have an item with this name');
      if (isSkuClash(e))
        throw fail('DUPLICATE_SKU', 409, 'Another active item already uses this SKU');
      throw e;
    }
  }

  async create(tenantId: string, userId: string, i: z.infer<typeof itemSchema>) {
    return this.write(() =>
      this.db.forTenant(tenantId, async (tx) => {
        const id = randomUUID();
        const trackStock = i.trackStock ?? false;
        const r = await tx.query(
          `INSERT INTO items (id, tenant_id, name, description, sku, unit, unit_price, cost_price, tax_rate_bp, created_by, track_stock, item_type)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$10,$8,$9,$11,$12) RETURNING ${COLS}`,
          [
            id,
            tenantId,
            i.name.trim(),
            i.description || null,
            i.sku || null,
            i.unit || null,
            i.unitPrice,
            i.taxRateBp ?? 0,
            userId,
            i.costPrice ?? null,
            trackStock,
            trackStock ? 'stock' : 'service',
          ],
        );
        await this.audit.record(tx, {
          module: 'accounting',
          action: 'item_created',
          entityType: 'item',
          entityId: id,
          summary: `Item ${i.name.trim()} added to the price list`,
        });
        return view(r.rows[0], 0n);
      }),
    );
  }

  private async load(tx: Tx, id: string) {
    const r = (await tx.query(`SELECT ${COLS} FROM items WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!r) throw fail('ITEM_NOT_FOUND', 404, 'Item not found');
    return r;
  }

  async update(tenantId: string, id: string, i: z.infer<typeof updateItemSchema>) {
    return this.write(() =>
      this.db.forTenant(tenantId, async (tx) => {
        const cur = await this.load(tx, id);
        const next = {
          name: i.name?.trim() ?? cur.name,
          description: i.description !== undefined ? i.description || null : cur.description,
          sku: i.sku !== undefined ? i.sku || null : cur.sku,
          unit: i.unit !== undefined ? i.unit || null : cur.unit,
          unit_price: i.unitPrice ?? String(cur.unit_price),
          cost_price:
            i.costPrice !== undefined
              ? i.costPrice
              : cur.cost_price === null
                ? null
                : String(cur.cost_price),
          tax_rate_bp: i.taxRateBp ?? cur.tax_rate_bp,
          is_active: i.isActive ?? cur.is_active,
          track_stock: i.trackStock ?? cur.track_stock,
        };
        const r = await tx.query(
          `UPDATE items SET name=$2, description=$3, sku=$4, unit=$5, unit_price=$6, tax_rate_bp=$7, is_active=$8, cost_price=$9, track_stock=$10,
                            item_type = CASE WHEN $10 THEN (CASE WHEN item_type = 'consumable' THEN 'consumable' ELSE 'stock' END) WHEN item_type <> 'service' THEN 'service' ELSE item_type END,
                            updated_at=now()
            WHERE id=$1 RETURNING ${COLS}`,
          [
            id,
            next.name,
            next.description,
            next.sku,
            next.unit,
            next.unit_price,
            next.tax_rate_bp,
            next.is_active,
            next.cost_price,
            next.track_stock,
          ],
        );
        const retired = i.isActive === false && cur.is_active;
        const restored = i.isActive === true && !cur.is_active;
        await this.audit.record(tx, {
          module: 'accounting',
          action: retired ? 'item_retired' : restored ? 'item_restored' : 'item_updated',
          entityType: 'item',
          entityId: id,
          summary: `Item ${next.name} ${retired ? 'retired' : restored ? 'restored' : 'changed'}`,
        });
        return view(r.rows[0], (await this.stock.onHand(tx, [id])).get(id));
      }),
    );
  }
}
