# ADR 0020: Inventory, warehouses and weighted-average costing

Status: accepted · 23 November 2026 · applies to migration `0035_inventory.sql`, `apps/api/src/inventory`, `apps/api/src/accounting/stock.service.ts`, and `apps/web/src/app/(app)/inventory`

Milestone 4, Slice 1 (PRD `INV-001` to `INV-014`, TRD 7.2).

## Decisions

| Area | Decision | Why |
|---|---|---|
| Extending `items` | One `items` table serves both the Accounting price list and Inventory, extended with `item_type` (`stock`, `service`, `consumable`), `item_group_id`, `uom_id`, `reorder_level_milli`, and a unique active SKU index (`items_sku_live`) | Avoids duplicating product catalogues across modules; `track_stock` stays in sync with `item_type = 'stock'` for full M3 backwards compatibility |
| Warehouses | Every tenant has a default `Main warehouse` (`code = 'MAIN'`), seeded on provisioning and backfilled for existing tenants. A warehouse holding non-zero stock cannot be deactivated | Ensures every stock movement has a warehouse without forcing single-location businesses to configure one first |
| Weighted average cost | Held per `(tenant_id, item_id, warehouse_id)` in `stock_balances` (`quantity_milli`, `avg_cost`, `value` in integer kobo). Rounding is half-up; exact exhaustion consumes the exact remaining `value` so no kobo dust remains | Matches TRD 7.2 and keeps stock valuation equal to the `1400 Inventory` control account |
| Concurrency | Every movement locks affected `(item_id, warehouse_id)` rows in deterministic sorted order with `SELECT ... FOR UPDATE` before checking `negative_stock_policy` | Prevents concurrent overselling under `block` policy and prevents deadlocks on multi-line documents |
| Transfers | Issued from source at source `avg_cost` and received at destination for the exact same total value (`transfer_out` + `transfer_in` in one transaction). No ledger entry is posted because total inventory value is conserved | Property-tested: transfers conserve total quantity and total value to the kobo |
| Low-stock alerts | When a movement takes a tracked item's total stock at or below `reorder_level_milli`, an `inventory.low_stock` event is written to `outbox_events` and delivered by `NotificationHandlers` to users with `inventory:item:read` | PRD `INV-011`; atomic with the movement via the outbox pattern |
| CSV import | Dry-run preview (`commit: false`) reports valid, duplicate and invalid rows by line number; `commit: true` imports valid items and optionally creates one numbered `SE-` opening stock entry posted to `1400 Inventory` | PRD `INV-014` |
| Accounting hooks | `StockService` now routes all invoice, quick-sale, bill, credit-note and adjustment movements through `stock_balances` with weighted-average costing and warehouse locking | One source of truth between Accounting documents and Inventory reports |

## Not in this slice (P1/P2 per PRD)

Stock counts / stocktake sheets (`INV-010`, P1), batch/expiry tracking (`INV-012`, P2), barcode camera scanning (`INV-013`, P2).
