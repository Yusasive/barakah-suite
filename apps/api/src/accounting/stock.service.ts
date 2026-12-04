import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { toMilli } from '@barakah/contracts';
import type { stockAdjustmentSchema } from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService, type Tx } from '../db/db.service.js';
import { applyIssue, applyReceipt, divHalfUp } from '../inventory/inventory.logic.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { fail, lagosDate } from './shared.js';
import { syncInventoryItemToVendor } from '../vendor/vendor-inventory-sync.js';

export type StockKind =
  | 'purchase'
  | 'sale'
  | 'sale_return'
  | 'purchase_return'
  | 'adjustment'
  | 'cancellation'
  | 'receipt'
  | 'issue'
  | 'transfer_in'
  | 'transfer_out'
  | 'opening';

interface Movement {
  itemId: string;
  /** Positive puts stock in, negative takes it out. */
  quantityMilli: bigint;
  /** Optional alternate UoM; converted to the item's base UoM via `uom_conversions` (INV-003). */
  uomId?: string | null;
  kind: StockKind;
  sourceType: string;
  sourceId: string;
  date: string;
  warehouseId?: string;
  /** Optional unit cost in kobo per base unit (for purchases/receipts). */
  unitCost?: bigint;
  note?: string;
}

/**
 * Quantity and weighted-average valuation in stock. Every change is a movement and updates `stock_balances`
 * per warehouse under deterministic `FOR UPDATE` row locks so concurrent issues cannot oversell.
 */
@Injectable()
export class StockService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(InventoryService) private readonly inventory: InventoryService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** Total quantity on hand (thousandths) across warehouses for tracked items. Untracked items are omitted. */
  async onHand(tx: Tx, itemIds?: string[]): Promise<Map<string, bigint>> {
    const r = await tx.query(
      `SELECT i.id, COALESCE(SUM(sb.quantity_milli), 0) AS q
         FROM items i
         LEFT JOIN stock_balances sb ON sb.item_id = i.id AND sb.tenant_id = i.tenant_id
        WHERE i.track_stock AND ($1::uuid[] IS NULL OR i.id = ANY($1::uuid[]))
        GROUP BY i.id`,
      [itemIds ?? null],
    );
    return new Map(r.rows.map((x) => [x.id as string, BigInt(x.q)]));
  }

  private async policy(tx: Tx): Promise<'block' | 'warn' | 'allow'> {
    return ((await tx.query(`SELECT negative_stock_policy FROM tenant_settings`)).rows[0]
      ?.negative_stock_policy ?? 'block') as 'block' | 'warn' | 'allow';
  }

  /**
   * Records movements for tracked items in `stock_balances` and `stock_movements`, refusing negative stock
   * when the company's policy is `block`. Returns total absolute COGS/value moved (in kobo).
   */
  async record(
    tx: Tx,
    tenantId: string,
    userId: string | null,
    moves: Movement[],
    opts: { checkNegative?: boolean } = { checkNegative: true },
  ): Promise<bigint> {
    if (!moves.length) return 0n;
    const itemIds = [...new Set(moves.map((m) => m.itemId))];
    const trackedRows = await tx.query(
      `SELECT id, name, unit, cost_price FROM items WHERE track_stock AND id = ANY($1::uuid[])`,
      [itemIds],
    );
    const trackedMap = new Map(
      trackedRows.rows.map((x) => [
        x.id as string,
        {
          name: x.name as string,
          unit: (x.unit as string | null) ?? null,
          costPrice: BigInt(x.cost_price ?? 0),
        },
      ]),
    );

    const live = moves.filter((m) => trackedMap.has(m.itemId) && m.quantityMilli !== 0n);
    if (!live.length) return 0n;

    const defaultWh = await this.inventory.ensureDefaultWarehouse(tx, tenantId);
    const resolved = [];
    for (const m of live) {
      let quantityMilli = m.quantityMilli;
      let unitCost = m.unitCost;
      if (m.uomId) {
        const factor = await this.inventory.conversionFactorToBase(tx, m.itemId, m.uomId);
        if (factor !== 1000n) {
          const sign = quantityMilli < 0n ? -1n : 1n;
          const absBase = divHalfUp(
            (quantityMilli < 0n ? -quantityMilli : quantityMilli) * factor,
            1000n,
          );
          quantityMilli = sign * absBase;
          if (unitCost !== undefined && factor > 0n) {
            unitCost = divHalfUp(unitCost * 1000n, factor);
          }
        }
      }
      resolved.push({ ...m, quantityMilli, unitCost, warehouseId: m.warehouseId ?? defaultWh });
    }

    // Lock (itemId, warehouseId) rows in deterministic sorted order to avoid deadlocks.
    const lockKeys = new Map<string, { itemId: string; warehouseId: string }>();
    for (const m of resolved) {
      lockKeys.set(`${m.itemId}:${m.warehouseId}`, {
        itemId: m.itemId,
        warehouseId: m.warehouseId,
      });
    }
    const sortedLocks = [...lockKeys.values()].sort((a, b) =>
      a.itemId !== b.itemId
        ? a.itemId.localeCompare(b.itemId)
        : a.warehouseId.localeCompare(b.warehouseId),
    );
    const balances = new Map<string, { quantityMilli: bigint; avgCost: bigint; value: bigint }>();
    for (const k of sortedLocks) {
      balances.set(
        `${k.itemId}:${k.warehouseId}`,
        await this.inventory.lockBalance(tx, tenantId, k.itemId, k.warehouseId),
      );
    }

    // Snapshot pre-movement total on-hand per item for low-stock alerts.
    const liveItemIds = [...new Set(resolved.map((m) => m.itemId))];
    const prevTotals = await this.onHand(tx, liveItemIds);

    const negPolicy = await this.policy(tx);
    let totalAbsValue = 0n;

    for (const m of resolved) {
      const key = `${m.itemId}:${m.warehouseId}`;
      const cur = balances.get(key)!;
      const info = trackedMap.get(m.itemId)!;

      if (m.quantityMilli < 0n) {
        const outQty = -m.quantityMilli;
        if (opts.checkNegative && negPolicy === 'block' && cur.quantityMilli - outQty < 0n) {
          throw fail(
            'INSUFFICIENT_STOCK',
            409,
            `Not enough ${info.name} in stock: ${fmt(cur.quantityMilli)}${info.unit ? ` ${info.unit}` : ''} on hand`,
          );
        }
        const moved = applyIssue(cur, outQty, m.unitCost ?? info.costPrice);
        balances.set(key, moved.next);
        totalAbsValue += -moved.valueDelta;

        await tx.query(
          `INSERT INTO stock_movements
             (id, tenant_id, item_id, warehouse_id, movement_date, quantity_milli, kind,
              unit_cost, value, balance_qty_milli, source_type, source_id, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [
            randomUUID(),
            tenantId,
            m.itemId,
            m.warehouseId,
            m.date,
            m.quantityMilli.toString(),
            m.kind,
            moved.unitCost.toString(),
            moved.valueDelta.toString(),
            moved.next.quantityMilli.toString(),
            m.sourceType,
            m.sourceId,
            m.note ?? null,
            userId,
          ],
        );
      } else {
        const unitCost = m.unitCost ?? (cur.avgCost > 0n ? cur.avgCost : info.costPrice);
        const moved = applyReceipt(cur, m.quantityMilli, unitCost);
        balances.set(key, moved.next);
        totalAbsValue += moved.valueDelta;

        await tx.query(
          `INSERT INTO stock_movements
             (id, tenant_id, item_id, warehouse_id, movement_date, quantity_milli, kind,
              unit_cost, value, balance_qty_milli, source_type, source_id, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [
            randomUUID(),
            tenantId,
            m.itemId,
            m.warehouseId,
            m.date,
            m.quantityMilli.toString(),
            m.kind,
            moved.unitCost.toString(),
            moved.valueDelta.toString(),
            moved.next.quantityMilli.toString(),
            m.sourceType,
            m.sourceId,
            m.note ?? null,
            userId,
          ],
        );
      }
    }

    // Persist updated warehouse balances.
    for (const k of sortedLocks) {
      const next = balances.get(`${k.itemId}:${k.warehouseId}`)!;
      await tx.query(
        `UPDATE stock_balances
            SET quantity_milli=$3, avg_cost=$4, value=$5, updated_at=now()
          WHERE item_id=$1 AND warehouse_id=$2`,
        [
          k.itemId,
          k.warehouseId,
          next.quantityMilli.toString(),
          next.avgCost.toString(),
          next.value.toString(),
        ],
      );
    }

    // Emit low-stock alerts & sync Vendor Network stock for any tracked item.
    const nextTotals = await this.onHand(tx, liveItemIds);
    for (const itemId of liveItemIds) {
      await this.inventory.checkLowStockAlert(
        tx,
        tenantId,
        itemId,
        prevTotals.get(itemId) ?? 0n,
        nextTotals.get(itemId) ?? 0n,
      );
      await syncInventoryItemToVendor(tx, tenantId, itemId);
    }

    return totalAbsValue;
  }

  /** Undoes what a document did to stock, when it is cancelled. Cancelling must never be blocked by stock having moved since. */
  async reverseDocument(
    tx: Tx,
    tenantId: string,
    userId: string,
    sourceType: string,
    sourceId: string,
    date: string,
  ) {
    const r = await tx.query(
      `SELECT item_id, warehouse_id, SUM(quantity_milli) AS q, MAX(unit_cost) AS uc
         FROM stock_movements
        WHERE source_type=$1 AND source_id=$2
        GROUP BY item_id, warehouse_id
       HAVING SUM(quantity_milli) <> 0`,
      [sourceType, sourceId],
    );
    await this.record(
      tx,
      tenantId,
      userId,
      r.rows.map((x) => ({
        itemId: x.item_id as string,
        warehouseId: (x.warehouse_id as string | null) ?? undefined,
        quantityMilli: -BigInt(x.q),
        unitCost: BigInt(x.uc ?? 0),
        kind: 'cancellation' as const,
        sourceType,
        sourceId,
        date,
      })),
      { checkNegative: false },
    );
  }

  /** An invoice's goods leave stock when it is issued. */
  async forInvoice(
    tx: Tx,
    tenantId: string,
    userId: string,
    invoiceId: string,
    date: string,
    warehouseId?: string,
  ): Promise<bigint> {
    const r = await tx.query(
      `SELECT item_id, SUM(quantity_milli) AS q, MAX(unit_cost) AS uc
         FROM sales_invoice_lines
        WHERE invoice_id=$1 AND item_id IS NOT NULL
        GROUP BY item_id`,
      [invoiceId],
    );
    return this.record(
      tx,
      tenantId,
      userId,
      r.rows.map((x) => ({
        itemId: x.item_id as string,
        warehouseId,
        quantityMilli: -BigInt(x.q),
        unitCost: x.uc !== null && x.uc !== undefined ? BigInt(x.uc) : undefined,
        kind: 'sale' as const,
        sourceType: 'sales_invoice',
        sourceId: invoiceId,
        date,
      })),
    );
  }

  /** A bill's goods come into stock when it is posted, updating weighted-average cost from the bill line's net cost. */
  async forBill(
    tx: Tx,
    tenantId: string,
    userId: string,
    billId: string,
    date: string,
    warehouseId?: string,
  ) {
    const r = await tx.query(
      `SELECT item_id, SUM(quantity_milli) AS q, SUM(net) AS net_total
         FROM bill_lines
        WHERE bill_id=$1 AND item_id IS NOT NULL
        GROUP BY item_id`,
      [billId],
    );
    await this.record(
      tx,
      tenantId,
      userId,
      r.rows.map((x) => {
        const qty = BigInt(x.q);
        const net = BigInt(x.net_total ?? 0);
        const unitCost = qty > 0n ? divHalfUp(net * 1000n, qty) : 0n;
        return {
          itemId: x.item_id as string,
          warehouseId,
          quantityMilli: qty,
          unitCost,
          kind: 'purchase' as const,
          sourceType: 'bill',
          sourceId: billId,
          date,
        };
      }),
    );
  }

  /** Goods a customer sent back (credit note lines marked returned) go back into stock. */
  async forSalesReturn(
    tx: Tx,
    tenantId: string,
    userId: string,
    creditNoteId: string,
    lines: Array<{ itemId?: string; returned?: boolean; quantityMilli: string }>,
    date: string,
  ) {
    await this.record(
      tx,
      tenantId,
      userId,
      lines
        .filter((l) => l.itemId && l.returned)
        .map((l) => ({
          itemId: l.itemId!,
          quantityMilli: BigInt(l.quantityMilli),
          kind: 'sale_return' as const,
          sourceType: 'credit_note',
          sourceId: creditNoteId,
          date,
        })),
      { checkNegative: false },
    );
  }

  /** Goods sent back to a supplier (supplier credit note lines marked returned) leave stock. */
  async forPurchaseReturn(
    tx: Tx,
    tenantId: string,
    userId: string,
    creditNoteId: string,
    lines: Array<{ itemId?: string; returned?: boolean; quantityMilli: string }>,
    date: string,
  ) {
    await this.record(
      tx,
      tenantId,
      userId,
      lines
        .filter((l) => l.itemId && l.returned)
        .map((l) => ({
          itemId: l.itemId!,
          quantityMilli: -BigInt(l.quantityMilli),
          kind: 'purchase_return' as const,
          sourceType: 'supplier_credit_note',
          sourceId: creditNoteId,
          date,
        })),
    );
  }

  /**
   * A single-item correction (kept for backwards compatibility with `/accounting/items/:id/stock/adjust`).
   * Moves stock in the default warehouse and posts the value to the ledger.
   */
  async adjust(
    a: { tenantId: string; userId: string },
    itemId: string,
    i: z.infer<typeof stockAdjustmentSchema>,
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const item = (
        await tx.query(
          `SELECT id, name, track_stock, cost_price FROM items WHERE id=$1 FOR UPDATE`,
          [itemId],
        )
      ).rows[0];
      if (!item) throw fail('ITEM_NOT_FOUND', 404, 'Item not found');
      if (!item.track_stock)
        throw fail(
          'NOT_TRACKED',
          409,
          'Stock is not counted for this item. Turn on "Count this item in stock" first',
        );
      if (i.date > lagosDate(this.clock.now()))
        throw fail('FUTURE_DATE', 422, 'An adjustment cannot be dated in the future');
      const qty = toMilli(i.quantity.replace('-', '')) * (i.quantity.startsWith('-') ? -1n : 1n);
      if (qty === 0n)
        throw fail('ZERO_ADJUSTMENT', 422, 'The quantity to add or remove cannot be zero');
      const id = randomUUID();
      const value = await this.record(tx, a.tenantId, a.userId, [
        {
          itemId,
          quantityMilli: qty,
          kind: 'adjustment',
          sourceType: 'stock_adjustment',
          sourceId: id,
          date: i.date,
          note: i.reason,
        },
      ]);
      if (value > 0n) {
        if (!i.accountId)
          throw fail(
            'ACCOUNT_REQUIRED',
            422,
            'Choose the account the value goes to: an expense for a loss, equity for opening stock',
          );
        const x = (
          await tx.query(`SELECT code, type, is_active FROM accounts WHERE id=$1`, [i.accountId])
        ).rows[0];
        if (!x || !x.is_active || !['expense', 'equity', 'income'].includes(x.type))
          throw fail(
            'INVALID_ACCOUNT',
            422,
            'Choose an active expense, equity or income account for the value',
          );
        await this.posting.post(tx, a.tenantId, {
          entryDate: i.date,
          sourceType: 'stock_adjustment',
          sourceId: id,
          currency: 'NGN',
          memo: `Stock adjustment: ${item.name}. ${i.reason}`,
          postedBy: a.userId,
          lines:
            qty > 0n
              ? [
                  { accountKey: 'INVENTORY', debit: value },
                  { accountCode: x.code, credit: value },
                ]
              : [
                  { accountCode: x.code, debit: value },
                  { accountKey: 'INVENTORY', credit: value },
                ],
        });
      }
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'stock_adjusted',
        category: 'financial',
        entityType: 'item',
        entityId: itemId,
        summary: `Stock of ${item.name} adjusted by ${fmt(qty)}: ${i.reason}`,
        changes: { quantity: { from: null, to: fmt(qty) } },
      });
      return { onHandMilli: ((await this.onHand(tx, [itemId])).get(itemId) ?? 0n).toString() };
    });
  }

  /** The history of one item's stock, newest first. */
  async history(tenantId: string, itemId: string, limit = 50) {
    return this.db.forTenant(tenantId, async (tx) => {
      const item = (
        await tx.query(`SELECT id, name, unit, track_stock FROM items WHERE id=$1`, [itemId])
      ).rows[0];
      if (!item) throw fail('ITEM_NOT_FOUND', 404, 'Item not found');
      const r = await tx.query(
        `SELECT m.id, m.movement_date::text AS d, m.quantity_milli, m.kind, m.source_type, m.source_id, m.note, u.name AS by, w.name AS warehouse_name
           FROM stock_movements m
           LEFT JOIN users u ON u.id = m.created_by
           LEFT JOIN warehouses w ON w.id = m.warehouse_id
          WHERE m.item_id=$1
          ORDER BY m.movement_date DESC, m.created_at DESC
          LIMIT $2`,
        [itemId, Math.min(limit, 200)],
      );
      return {
        item: {
          id: item.id as string,
          name: item.name as string,
          unit: (item.unit as string | null) ?? null,
          trackStock: item.track_stock as boolean,
        },
        onHandMilli: ((await this.onHand(tx, [itemId])).get(itemId) ?? 0n).toString(),
        movements: r.rows.map((x) => ({
          id: x.id as string,
          date: x.d as string,
          quantityMilli: String(x.quantity_milli),
          kind: x.kind as StockKind,
          sourceType: (x.source_type as string | null) ?? null,
          sourceId: (x.source_id as string | null) ?? null,
          warehouseName: (x.warehouse_name as string | null) ?? null,
          note: (x.note as string | null) ?? null,
          by: (x.by as string | null) ?? null,
        })),
      };
    });
  }
}

/** Thousandths as a plain number: 1500 is "1.5". */
export const fmt = (milli: bigint): string => {
  const neg = milli < 0n;
  const v = neg ? -milli : milli;
  const f = (v % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${v / 1000n}${f ? `.${f}` : ''}`;
};
