import { randomUUID } from 'node:crypto';
import type { Tx } from '../db/db.service.js';
import {
  applyIssue,
  divHalfUp,
  qtyValue,
  type CostedMovement,
  type StockBalanceState,
} from './inventory.logic.js';

export type CostingMethod = 'weighted_average' | 'fifo' | 'lifo' | 'fefo';
export const COSTING_METHODS: readonly CostingMethod[] = [
  'weighted_average',
  'fifo',
  'lifo',
  'fefo',
];

export async function costingMethod(tx: Tx): Promise<CostingMethod> {
  const m = (await tx.query(`SELECT costing_method FROM tenant_settings`)).rows[0]?.costing_method;
  return COSTING_METHODS.includes(m) ? (m as CostingMethod) : 'weighted_average';
}

/** Stock that came in: kept as a layer with its cost and expiry, whatever the costing method. */
export async function addLayer(
  tx: Tx,
  l: {
    tenantId: string;
    itemId: string;
    warehouseId: string;
    date: string;
    qtyMilli: bigint;
    unitCost: bigint;
    expiryDate?: string | null;
    sourceType?: string | null;
    sourceId?: string | null;
  },
): Promise<void> {
  if (l.qtyMilli <= 0n) return;
  await tx.query(
    `INSERT INTO stock_layers (id, tenant_id, item_id, warehouse_id, received_on, unit_cost, qty_in_milli,
                               qty_remaining_milli, expiry_date, source_type, source_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10)`,
    [
      randomUUID(),
      l.tenantId,
      l.itemId,
      l.warehouseId,
      l.date,
      (l.unitCost < 0n ? 0n : l.unitCost).toString(),
      l.qtyMilli.toString(),
      l.expiryDate ?? null,
      l.sourceType ?? null,
      l.sourceId ?? null,
    ],
  );
}

// Which batch goes out first. Weighted average still uses up the batch that expires first, so what is left of each
// batch (and so what is about to expire) stays true; only the cost is the average.
const ORDER: Record<CostingMethod, string> = {
  fifo: 'received_on, created_at',
  lifo: 'received_on DESC, created_at DESC',
  fefo: 'expiry_date NULLS LAST, received_on, created_at',
  weighted_average: 'expiry_date NULLS LAST, received_on, created_at',
};

export interface TakenLayers {
  qtyMilli: bigint;
  value: bigint;
  parts: Array<{ qtyMilli: bigint; unitCost: bigint; expiryDate: string | null }>;
}

/** Uses up layers for stock going out, in the method's order. Takes what there is; the caller costs any shortfall. */
export async function takeLayers(
  tx: Tx,
  itemId: string,
  warehouseId: string,
  qtyMilli: bigint,
  method: CostingMethod,
): Promise<TakenLayers> {
  const out: TakenLayers = { qtyMilli: 0n, value: 0n, parts: [] };
  if (qtyMilli <= 0n) return out;
  const rows = (
    await tx.query(
      `SELECT id, unit_cost, qty_remaining_milli, expiry_date::text AS expiry_date
         FROM stock_layers
        WHERE item_id=$1 AND warehouse_id=$2 AND qty_remaining_milli > 0
        ORDER BY ${ORDER[method]}
        FOR UPDATE`,
      [itemId, warehouseId],
    )
  ).rows;
  let left = qtyMilli;
  for (const r of rows) {
    if (left <= 0n) break;
    const have = BigInt(r.qty_remaining_milli);
    const take = have < left ? have : left;
    const cost = BigInt(r.unit_cost);
    await tx.query(
      `UPDATE stock_layers SET qty_remaining_milli = qty_remaining_milli - $2 WHERE id=$1`,
      [r.id, take.toString()],
    );
    out.qtyMilli += take;
    out.value += qtyValue(take, cost);
    out.parts.push({
      qtyMilli: take,
      unitCost: cost,
      expiryDate: (r.expiry_date as string) ?? null,
    });
    left -= take;
  }
  return out;
}

/**
 * Values stock going out. Weighted average is the long-standing calculation; the other methods cost it from the
 * layers used, and any quantity beyond the layers (stock taken below zero, or from before layers were kept) at the
 * average cost.
 */
export function issueFromLayers(
  cur: StockBalanceState,
  outQty: bigint,
  taken: TakenLayers,
  method: CostingMethod,
  fallbackCost: bigint,
): CostedMovement {
  if (method === 'weighted_average') return applyIssue(cur, outQty, fallbackCost);
  const avg = cur.avgCost > 0n ? cur.avgCost : fallbackCost;
  const nextQty = cur.quantityMilli - outQty;
  let outValue = taken.value + qtyValue(outQty - taken.qtyMilli, avg);
  // using up the last of the stock clears its value exactly, so no kobo is left behind
  if (cur.quantityMilli > 0n && nextQty === 0n) outValue = cur.value;
  const nextValue = cur.value - outValue;
  const nextAvg =
    nextQty > 0n && nextValue > 0n ? divHalfUp(nextValue * 1000n, nextQty) : cur.avgCost;
  return {
    unitCost: divHalfUp(outValue * 1000n, outQty),
    valueDelta: -outValue,
    next: { quantityMilli: nextQty, avgCost: nextAvg, value: nextValue },
  };
}
