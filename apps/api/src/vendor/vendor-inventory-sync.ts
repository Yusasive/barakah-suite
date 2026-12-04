import type { Tx } from '../db/db.service.js';

/**
 * Synchronises an ERP Inventory item (`items.publish_to_vendor_network`) to `vendor_products`.
 * - Auto-hides physical items (`status = 'hidden'`) when aggregate stock reaches 0.
 * - Restores `status = 'published'` automatically on restock (`available_qty > 0`).
 * - Never reads or exposes private purchase costs (`cost_price`, `avg_cost`) or profit margins.
 */
export async function syncInventoryItemToVendor(
  tx: Tx,
  tenantId: string,
  itemId: string,
): Promise<{ synced: boolean; status?: string; availableQty?: number }> {
  const vpQ = await tx.query<{ id: string }>(
    `SELECT id FROM vendor_profiles WHERE tenant_id = $1`,
    [tenantId],
  );
  const vendor = vpQ.rows[0];
  if (!vendor) return { synced: false };

  const itemQ = await tx.query<{
    id: string;
    name: string;
    description: string | null;
    sku: string | null;
    unit: string | null;
    unit_price: string;
    item_type: string;
    is_active: boolean;
    publish_to_vendor_network: boolean;
  }>(
    `SELECT id, name, description, sku, unit, unit_price::text, item_type, is_active, publish_to_vendor_network
       FROM items
      WHERE id = $1 AND tenant_id = $2`,
    [itemId, tenantId],
  );
  const item = itemQ.rows[0];
  if (!item) return { synced: false };

  if (!item.publish_to_vendor_network || !item.is_active) {
    const res = await tx.query(
      `UPDATE vendor_products
          SET status = 'hidden',
              available_qty = 0,
              stock_updated_at = now(),
              last_synced_at = now(),
              updated_at = now()
        WHERE tenant_id = $1 AND inventory_item_id = $2`,
      [tenantId, itemId],
    );
    return { synced: (res.rowCount ?? 0) > 0, status: 'hidden', availableQty: 0 };
  }

  const balQ = await tx.query<{ qty_milli: string }>(
    `SELECT COALESCE(SUM(quantity_milli), 0)::text AS qty_milli
       FROM stock_balances
      WHERE tenant_id = $1 AND item_id = $2`,
    [tenantId, itemId],
  );
  const qtyMilli = BigInt(balQ.rows[0]?.qty_milli ?? '0');
  const availableQty = qtyMilli > 0n ? Number(qtyMilli / 1000n) : 0;
  const isService = item.item_type === 'service';
  const nextStatus = isService || availableQty > 0 ? 'published' : 'hidden';
  const sku = item.sku?.trim() || `ERP-${item.id.slice(0, 8).toUpperCase()}`;
  const unitLabel = item.unit?.trim() || 'unit';

  await tx.query(
    `INSERT INTO vendor_products (
       tenant_id, vendor_id, inventory_item_id, sku, name, category, description,
       pricing_mode, unit_price, unit_label, available_qty, is_service,
       sync_from_inventory, status, stock_updated_at, last_synced_at
     ) VALUES ($1, $2, $3, $4, $5, 'General', $6, 'fixed', $7::bigint, $8, $9, $10, true, $11, now(), now())
     ON CONFLICT (vendor_id, sku) DO UPDATE SET
       inventory_item_id = EXCLUDED.inventory_item_id,
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       unit_price = EXCLUDED.unit_price,
       unit_label = EXCLUDED.unit_label,
       available_qty = EXCLUDED.available_qty,
       is_service = EXCLUDED.is_service,
       sync_from_inventory = true,
       status = EXCLUDED.status,
       stock_updated_at = now(),
       last_synced_at = now(),
       updated_at = now()`,
    [
      tenantId,
      vendor.id,
      item.id,
      sku,
      item.name,
      item.description,
      item.unit_price,
      unitLabel,
      availableQty,
      isService,
      nextStatus,
    ],
  );

  return { synced: true, status: nextStatus, availableQty };
}
