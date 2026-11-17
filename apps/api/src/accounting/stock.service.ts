import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { toMilli } from '@barakah/contracts';
import type { stockAdjustmentSchema } from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService, type Tx } from '../db/db.service.js';
import { fail, lagosDate } from './shared.js';

export type StockKind =
  | 'purchase'
  | 'sale'
  | 'sale_return'
  | 'purchase_return'
  | 'adjustment'
  | 'cancellation';

interface Movement {
  itemId: string;
  /** Positive puts stock in, negative takes it out. */
  quantityMilli: bigint;
  kind: StockKind;
  sourceType: string;
  sourceId: string;
  date: string;
  note?: string;
}

/**
 * Quantity in stock. Every change is a movement, and a tracked item's quantity is the sum of its movements, so the number on the
 * screen is always what the documents say happened: bills and sales returns add, invoices and supplier returns take away,
 * cancelling a document undoes its movements, and an adjustment corrects a count and says why.
 */
@Injectable()
export class StockService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** Quantity on hand (thousandths) for tracked items, by item. Untracked items are not in the result. */
  async onHand(tx: Tx, itemIds?: string[]): Promise<Map<string, bigint>> {
    const r = await tx.query(
      `SELECT i.id, COALESCE(SUM(m.quantity_milli), 0) AS q FROM items i LEFT JOIN stock_movements m ON m.item_id = i.id AND m.tenant_id = i.tenant_id
        WHERE i.track_stock AND ($1::uuid[] IS NULL OR i.id = ANY($1::uuid[])) GROUP BY i.id`,
      [itemIds ?? null],
    );
    return new Map(r.rows.map((x) => [x.id as string, BigInt(x.q)]));
  }

  private async policy(tx: Tx): Promise<'block' | 'warn' | 'allow'> {
    return ((await tx.query(`SELECT negative_stock_policy FROM tenant_settings`)).rows[0]
      ?.negative_stock_policy ?? 'block') as 'block' | 'warn' | 'allow';
  }

  /** Records movements for the tracked items among them, and refuses to go below zero when the company's policy says block. */
  async record(
    tx: Tx,
    tenantId: string,
    userId: string | null,
    moves: Movement[],
    opts: { checkNegative?: boolean } = { checkNegative: true },
  ) {
    if (!moves.length) return;
    const tracked = await this.onHand(tx, [...new Set(moves.map((m) => m.itemId))]);
    const live = moves.filter((m) => tracked.has(m.itemId) && m.quantityMilli !== 0n);
    if (!live.length) return;
    if (opts.checkNegative && (await this.policy(tx)) === 'block') {
      const after = new Map(tracked);
      for (const m of live) after.set(m.itemId, (after.get(m.itemId) ?? 0n) + m.quantityMilli);
      for (const m of live) {
        if (m.quantityMilli < 0n && (after.get(m.itemId) ?? 0n) < 0n) {
          const it = (await tx.query(`SELECT name, unit FROM items WHERE id=$1`, [m.itemId]))
            .rows[0];
          throw fail(
            'INSUFFICIENT_STOCK',
            409,
            `Not enough ${it.name} in stock: ${fmt(tracked.get(m.itemId) ?? 0n)}${it.unit ? ` ${it.unit}` : ''} on hand`,
          );
        }
      }
    }
    for (const m of live)
      await tx.query(
        `INSERT INTO stock_movements (id, tenant_id, item_id, movement_date, quantity_milli, kind, source_type, source_id, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          randomUUID(),
          tenantId,
          m.itemId,
          m.date,
          m.quantityMilli.toString(),
          m.kind,
          m.sourceType,
          m.sourceId,
          m.note ?? null,
          userId,
        ],
      );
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
      `SELECT item_id, SUM(quantity_milli) AS q FROM stock_movements WHERE source_type=$1 AND source_id=$2 GROUP BY item_id HAVING SUM(quantity_milli) <> 0`,
      [sourceType, sourceId],
    );
    await this.record(
      tx,
      tenantId,
      userId,
      r.rows.map((x) => ({
        itemId: x.item_id as string,
        quantityMilli: -BigInt(x.q),
        kind: 'cancellation' as const,
        sourceType,
        sourceId,
        date,
      })),
      { checkNegative: false },
    );
  }

  /** An invoice's goods leave stock when it is issued. */
  async forInvoice(tx: Tx, tenantId: string, userId: string, invoiceId: string, date: string) {
    const r = await tx.query(
      `SELECT item_id, SUM(quantity_milli) AS q FROM sales_invoice_lines WHERE invoice_id=$1 AND item_id IS NOT NULL GROUP BY item_id`,
      [invoiceId],
    );
    await this.record(
      tx,
      tenantId,
      userId,
      r.rows.map((x) => ({
        itemId: x.item_id as string,
        quantityMilli: -BigInt(x.q),
        kind: 'sale' as const,
        sourceType: 'sales_invoice',
        sourceId: invoiceId,
        date,
      })),
    );
  }

  /** A bill's goods come into stock when it is posted. */
  async forBill(tx: Tx, tenantId: string, userId: string, billId: string, date: string) {
    const r = await tx.query(
      `SELECT item_id, SUM(quantity_milli) AS q FROM bill_lines WHERE bill_id=$1 AND item_id IS NOT NULL GROUP BY item_id`,
      [billId],
    );
    await this.record(
      tx,
      tenantId,
      userId,
      r.rows.map((x) => ({
        itemId: x.item_id as string,
        quantityMilli: BigInt(x.q),
        kind: 'purchase' as const,
        sourceType: 'bill',
        sourceId: billId,
        date,
      })),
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
   * A correction: a count that came out different, stock lost or given away, opening stock. The quantity moves, and when the
   * item has a cost price the value is posted too (stock down: the chosen account up; stock up: the chosen account down), so
   * the Inventory account in the books keeps agreeing with the stock on the shelf.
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
      await this.record(tx, a.tenantId, a.userId, [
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
      const value =
        item.cost_price === null
          ? 0n
          : (BigInt(item.cost_price) * (qty < 0n ? -qty : qty) + 500n) / 1000n;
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
        `SELECT m.id, m.movement_date::text AS d, m.quantity_milli, m.kind, m.source_type, m.source_id, m.note, u.name AS by
           FROM stock_movements m LEFT JOIN users u ON u.id = m.created_by WHERE m.item_id=$1 ORDER BY m.movement_date DESC, m.created_at DESC LIMIT $2`,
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
