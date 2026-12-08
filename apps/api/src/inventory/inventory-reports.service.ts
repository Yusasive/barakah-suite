import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { DbService, type Tx } from '../db/db.service.js';
import { ExportService } from '../reports/export.service.js';
import type { TableDoc } from '../reports/table-doc.js';
import { lagosDate } from '../accounting/shared.js';
import { fmt } from '../accounting/stock.service.js';

export type InventoryExportFormat = 'json' | 'xlsx' | 'pdf';

@Injectable()
export class InventoryReportsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(ExportService) private readonly exporter: ExportService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  private async companyName(tx: Tx): Promise<string> {
    return ((await tx.query(`SELECT name FROM tenants`)).rows[0]?.name as string) ?? 'Company';
  }

  async stockBalance(
    tenantId: string,
    q: { warehouseId?: string; itemGroupId?: string },
    branchScope: 'all' | string[] = 'all',
  ) {
    const allowedBranches = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const company = await this.companyName(tx);
      const r = await tx.query(
        `SELECT i.id AS item_id, i.name AS item_name, i.sku, i.unit, g.name AS group_name,
                w.id AS warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
                sb.quantity_milli, sb.avg_cost, sb.value, i.reorder_level_milli
           FROM stock_balances sb
           JOIN items i ON i.id = sb.item_id
           JOIN warehouses w ON w.id = sb.warehouse_id
           LEFT JOIN item_groups g ON g.id = i.item_group_id
          WHERE i.track_stock
            AND ($1::uuid IS NULL OR sb.warehouse_id = $1)
            AND ($2::uuid IS NULL OR i.item_group_id = $2)
            AND ($3::uuid[] IS NULL OR w.branch_id IS NULL OR w.branch_id = ANY($3::uuid[]))
            AND (sb.quantity_milli <> 0 OR sb.value <> 0)
          ORDER BY lower(w.name), lower(i.name)`,
        [q.warehouseId ?? null, q.itemGroupId ?? null, allowedBranches],
      );

      // Inventory control account balance from the ledger (debit - credit on INVENTORY mapping / 1400)
      const invAcc = await tx.query(
        `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS bal
           FROM journal_lines jl
           JOIN account_mappings am ON am.account_id = jl.account_id AND am.key = 'INVENTORY'`,
      );
      const ledgerBalance = BigInt(invAcc.rows[0]?.bal ?? 0);
      const totalValue = r.rows.reduce((s, x) => s + BigInt(x.value), 0n);

      return {
        company,
        asOf: lagosDate(this.clock.now()),
        totalValue: totalValue.toString(),
        ledgerInventoryBalance: ledgerBalance.toString(),
        variance: (totalValue - ledgerBalance).toString(),
        rows: r.rows.map((x) => ({
          itemId: x.item_id as string,
          itemName: x.item_name as string,
          sku: (x.sku as string | null) ?? null,
          unit: (x.unit as string | null) ?? null,
          groupName: (x.group_name as string | null) ?? null,
          warehouseId: x.warehouse_id as string,
          warehouseCode: x.warehouse_code as string,
          warehouseName: x.warehouse_name as string,
          quantityMilli: String(x.quantity_milli),
          avgCost: String(x.avg_cost),
          value: String(x.value),
          reorderLevelMilli: String(x.reorder_level_milli),
        })),
      };
    });
  }

  async exportStockBalance(
    tenantId: string,
    q: { warehouseId?: string; itemGroupId?: string },
    format: 'xlsx' | 'pdf',
    branchScope: 'all' | string[] = 'all',
  ) {
    const data = await this.stockBalance(tenantId, q, branchScope);
    const doc: TableDoc = {
      company: data.company,
      title: 'Stock Balance and Valuation',
      subtitle: `As at ${data.asOf}`,
      slug: 'stock-balance',
      columns: [
        { key: 'warehouse', label: 'Warehouse', weight: 1.2 },
        { key: 'sku', label: 'SKU', weight: 0.8 },
        { key: 'item', label: 'Item', weight: 1.8 },
        { key: 'qty', label: 'Quantity', weight: 0.9 },
        { key: 'avgCost', label: 'Avg Cost', kind: 'money', weight: 1 },
        { key: 'value', label: 'Value', kind: 'money', weight: 1.1 },
      ],
      rows: [
        ...data.rows.map((r) => ({
          cells: {
            warehouse: r.warehouseName,
            sku: r.sku ?? '',
            item: r.itemName,
            qty: `${fmt(BigInt(r.quantityMilli))}${r.unit ? ` ${r.unit}` : ''}`,
            avgCost: r.avgCost,
            value: r.value,
          },
        })),
        {
          style: 'total' as const,
          cells: {
            warehouse: 'Total stock value',
            sku: '',
            item: '',
            qty: '',
            avgCost: '',
            value: data.totalValue,
          },
        },
      ],
      notes: [
        `Inventory control account (1400) balance: ${Number(data.ledgerInventoryBalance) / 100}`,
      ],
    };
    return format === 'xlsx'
      ? {
          buf: await this.exporter.xlsx(doc),
          mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          ext: 'xlsx',
        }
      : {
          buf: await this.exporter.pdf(doc, this.clock.now()),
          mime: 'application/pdf',
          ext: 'pdf',
        };
  }

  async stockLedger(
    tenantId: string,
    q: { itemId?: string; warehouseId?: string; from?: string; to?: string },
    branchScope: 'all' | string[] = 'all',
  ) {
    const allowedBranches = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const company = await this.companyName(tx);
      const openingRes = q.from
        ? await tx.query(
            `SELECT COALESCE(SUM(m.quantity_milli), 0) AS qty, COALESCE(SUM(m.value), 0) AS val
               FROM stock_movements m
               LEFT JOIN warehouses w ON w.id = m.warehouse_id
              WHERE m.movement_date < $1
                AND ($2::uuid IS NULL OR m.item_id = $2)
                AND ($3::uuid IS NULL OR m.warehouse_id = $3)
                AND ($4::uuid[] IS NULL OR w.branch_id IS NULL OR w.branch_id = ANY($4::uuid[]))`,
            [q.from, q.itemId ?? null, q.warehouseId ?? null, allowedBranches],
          )
        : { rows: [{ qty: '0', val: '0' }] };
      const openingQty = BigInt(openingRes.rows[0]!.qty);
      const openingVal = BigInt(openingRes.rows[0]!.val);

      const moves = await tx.query(
        `SELECT m.id, m.movement_date::text AS d, m.item_id, i.name AS item_name, i.unit,
                m.warehouse_id, w.name AS warehouse_name,
                m.quantity_milli, m.kind, m.unit_cost, m.value, m.source_type, m.note, u.name AS by_name
           FROM stock_movements m
           JOIN items i ON i.id = m.item_id
           LEFT JOIN warehouses w ON w.id = m.warehouse_id
           LEFT JOIN users u ON u.id = m.created_by
          WHERE ($1::uuid IS NULL OR m.item_id = $1)
            AND ($2::uuid IS NULL OR m.warehouse_id = $2)
            AND ($3::date IS NULL OR m.movement_date >= $3)
            AND ($4::date IS NULL OR m.movement_date <= $4)
            AND ($5::uuid[] IS NULL OR w.branch_id IS NULL OR w.branch_id = ANY($5::uuid[]))
          ORDER BY m.movement_date ASC, m.created_at ASC`,
        [q.itemId ?? null, q.warehouseId ?? null, q.from ?? null, q.to ?? null, allowedBranches],
      );

      let runningQty = openingQty;
      let totalIn = 0n;
      let totalOut = 0n;
      const rows = moves.rows.map((m) => {
        const qty = BigInt(m.quantity_milli);
        const qtyIn = qty > 0n ? qty : 0n;
        const qtyOut = qty < 0n ? -qty : 0n;
        totalIn += qtyIn;
        totalOut += qtyOut;
        runningQty += qty;
        return {
          id: m.id as string,
          date: m.d as string,
          itemId: m.item_id as string,
          itemName: m.item_name as string,
          unit: (m.unit as string | null) ?? null,
          warehouseName: (m.warehouse_name as string | null) ?? 'Main warehouse',
          kind: m.kind as string,
          inMilli: qtyIn.toString(),
          outMilli: qtyOut.toString(),
          closingMilli: runningQty.toString(),
          unitCost: String(m.unit_cost),
          value: String(m.value),
          note: (m.note as string | null) ?? null,
          by: (m.by_name as string | null) ?? null,
        };
      });

      return {
        company,
        from: q.from ?? null,
        to: q.to ?? null,
        openingQtyMilli: openingQty.toString(),
        openingValue: openingVal.toString(),
        totalInMilli: totalIn.toString(),
        totalOutMilli: totalOut.toString(),
        closingQtyMilli: runningQty.toString(),
        rows,
      };
    });
  }

  async exportStockLedger(
    tenantId: string,
    q: { itemId?: string; warehouseId?: string; from?: string; to?: string },
    format: 'xlsx' | 'pdf',
    branchScope: 'all' | string[] = 'all',
  ) {
    const data = await this.stockLedger(tenantId, q, branchScope);
    const doc: TableDoc = {
      company: data.company,
      title: 'Stock Ledger',
      subtitle:
        data.from || data.to
          ? `Period ${data.from ?? 'start'} to ${data.to ?? 'today'}`
          : 'All movements',
      slug: 'stock-ledger',
      columns: [
        { key: 'date', label: 'Date', weight: 0.9 },
        { key: 'item', label: 'Item', weight: 1.5 },
        { key: 'warehouse', label: 'Warehouse', weight: 1.1 },
        { key: 'kind', label: 'Type', weight: 0.9 },
        { key: 'in', label: 'In', weight: 0.7 },
        { key: 'out', label: 'Out', weight: 0.7 },
        { key: 'closing', label: 'Balance', weight: 0.8 },
        { key: 'value', label: 'Value', kind: 'money', weight: 1 },
      ],
      rows: [
        {
          style: 'subtotal' as const,
          cells: {
            date: '',
            item: 'Opening balance',
            warehouse: '',
            kind: '',
            in: '',
            out: '',
            closing: fmt(BigInt(data.openingQtyMilli)),
            value: data.openingValue,
          },
        },
        ...data.rows.map((r) => ({
          cells: {
            date: r.date,
            item: r.itemName,
            warehouse: r.warehouseName,
            kind: r.kind.replace('_', ' '),
            in: BigInt(r.inMilli) > 0n ? fmt(BigInt(r.inMilli)) : '',
            out: BigInt(r.outMilli) > 0n ? fmt(BigInt(r.outMilli)) : '',
            closing: fmt(BigInt(r.closingMilli)),
            value: r.value,
          },
        })),
        {
          style: 'total' as const,
          cells: {
            date: '',
            item: 'Closing totals',
            warehouse: '',
            kind: '',
            in: fmt(BigInt(data.totalInMilli)),
            out: fmt(BigInt(data.totalOutMilli)),
            closing: fmt(BigInt(data.closingQtyMilli)),
            value: '',
          },
        },
      ],
    };
    return format === 'xlsx'
      ? {
          buf: await this.exporter.xlsx(doc),
          mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          ext: 'xlsx',
        }
      : {
          buf: await this.exporter.pdf(doc, this.clock.now()),
          mime: 'application/pdf',
          ext: 'pdf',
        };
  }

  async lowStock(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const company = await this.companyName(tx);
      const r = await tx.query(
        `SELECT i.id, i.name, i.sku, i.unit, g.name AS group_name,
                i.reorder_level_milli,
                COALESCE(SUM(sb.quantity_milli), 0) AS on_hand_milli
           FROM items i
           LEFT JOIN item_groups g ON g.id = i.item_group_id
           LEFT JOIN stock_balances sb ON sb.item_id = i.id AND sb.tenant_id = i.tenant_id
          WHERE i.is_active AND i.track_stock AND i.reorder_level_milli > 0
          GROUP BY i.id, g.name
          HAVING COALESCE(SUM(sb.quantity_milli), 0) <= i.reorder_level_milli
          ORDER BY (i.reorder_level_milli - COALESCE(SUM(sb.quantity_milli), 0)) DESC, lower(i.name)`,
      );
      return {
        company,
        asOf: lagosDate(this.clock.now()),
        items: r.rows.map((x) => {
          const onHand = BigInt(x.on_hand_milli);
          const reorder = BigInt(x.reorder_level_milli);
          return {
            itemId: x.id as string,
            itemName: x.name as string,
            sku: (x.sku as string | null) ?? null,
            unit: (x.unit as string | null) ?? null,
            groupName: (x.group_name as string | null) ?? null,
            onHandMilli: onHand.toString(),
            reorderLevelMilli: reorder.toString(),
            shortfallMilli: (reorder - onHand).toString(),
          };
        }),
      };
    });
  }

  async expiring(tenantId: string, days = 30) {
    return this.db.forTenant(tenantId, async (tx) => {
      const today = lagosDate(this.clock.now());
      // Each batch with an expiry date and something left of it. Batches received before batches were tracked
      // (no layer) fall back to the item's total on hand.
      const r = await tx.query(
        `WITH on_hand AS (
           SELECT item_id, SUM(quantity_milli) AS q FROM stock_balances GROUP BY item_id
         )
         SELECT sl.id, sl.item_id, i.name, i.sku, i.unit, se.id AS entry_id, se.number,
                COALESCE(se.entry_date, sl.received_on)::text AS received,
                sl.qty_in_milli AS base_quantity_milli, l.manufacture_date::text AS mfg,
                sl.expiry_date::text AS expiry, (sl.expiry_date - $1::date) AS days_left,
                sl.qty_remaining_milli AS on_hand
           FROM stock_layers sl
           JOIN items i ON i.id = sl.item_id
           LEFT JOIN stock_entry_lines l ON sl.source_type = 'stock_entry_line' AND l.id = sl.source_id
           LEFT JOIN stock_entries se ON se.id = l.stock_entry_id
          WHERE sl.expiry_date IS NOT NULL AND sl.qty_remaining_milli > 0 AND i.is_active
            AND sl.expiry_date <= $1::date + $2::int
            AND sl.expiry_date >= $1::date - 365
         UNION ALL
         SELECT l.id, l.item_id, i.name, i.sku, i.unit, se.id AS entry_id, se.number, se.entry_date::text AS received,
                l.base_quantity_milli, l.manufacture_date::text AS mfg, l.expiry_date::text AS expiry,
                (l.expiry_date - $1::date) AS days_left, oh.q AS on_hand
           FROM stock_entry_lines l
           JOIN stock_entries se ON se.id = l.stock_entry_id
           JOIN items i ON i.id = l.item_id
           JOIN on_hand oh ON oh.item_id = l.item_id
          WHERE l.expiry_date IS NOT NULL AND i.is_active AND oh.q > 0
            AND l.expiry_date <= $1::date + $2::int
            AND l.expiry_date >= $1::date - 365
            AND NOT EXISTS (SELECT 1 FROM stock_layers x WHERE x.source_type = 'stock_entry_line' AND x.source_id = l.id)
          ORDER BY expiry, name
          LIMIT 500`,
        [today, days],
      );
      return {
        asOf: today,
        days,
        lots: r.rows.map((x) => {
          const left = Number(x.days_left);
          return {
            lineId: x.id as string,
            itemId: x.item_id as string,
            itemName: x.name as string,
            sku: (x.sku as string | null) ?? null,
            unit: (x.unit as string | null) ?? null,
            entryId: (x.entry_id as string | null) ?? null,
            entryNumber: (x.number as string | null) ?? null,
            receivedDate: x.received as string,
            receivedMilli: String(x.base_quantity_milli),
            onHandMilli: String(x.on_hand),
            manufactureDate: (x.mfg as string | null) ?? null,
            expiryDate: x.expiry as string,
            daysLeft: left,
            status: left < 0 ? 'expired' : left <= 7 ? 'critical' : 'soon',
          };
        }),
      };
    });
  }

  async itemProfitability(tenantId: string, q: { from?: string; to?: string }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const company = await this.companyName(tx);
      const r = await tx.query(
        `SELECT i.id AS item_id, i.name AS item_name, i.sku, i.unit,
                COALESCE(SUM(l.quantity_milli), 0) AS qty_sold_milli,
                COALESCE(SUM(l.net), 0) AS revenue,
                COALESCE(SUM(ROUND(COALESCE(l.unit_cost, 0)::numeric * l.quantity_milli / 1000)), 0) AS cogs
           FROM sales_invoice_lines l
           JOIN sales_invoices inv ON inv.id = l.invoice_id
           JOIN items i ON i.id = l.item_id
          WHERE inv.status = 'issued'
            AND ($1::date IS NULL OR inv.issue_date >= $1)
            AND ($2::date IS NULL OR inv.issue_date <= $2)
          GROUP BY i.id
          ORDER BY COALESCE(SUM(l.net), 0) DESC`,
        [q.from ?? null, q.to ?? null],
      );
      let totalRevenue = 0n;
      let totalCogs = 0n;
      const rows = r.rows.map((x) => {
        const rev = BigInt(x.revenue);
        const cogs = BigInt(x.cogs);
        const profit = rev - cogs;
        totalRevenue += rev;
        totalCogs += cogs;
        const marginBp = rev > 0n ? Number((profit * 10000n) / rev) : 0;
        return {
          itemId: x.item_id as string,
          itemName: x.item_name as string,
          sku: (x.sku as string | null) ?? null,
          unit: (x.unit as string | null) ?? null,
          qtySoldMilli: String(x.qty_sold_milli),
          revenue: rev.toString(),
          cogs: cogs.toString(),
          grossProfit: profit.toString(),
          marginBp,
        };
      });
      return {
        company,
        from: q.from ?? null,
        to: q.to ?? null,
        totalRevenue: totalRevenue.toString(),
        totalCogs: totalCogs.toString(),
        totalGrossProfit: (totalRevenue - totalCogs).toString(),
        rows,
      };
    });
  }
}
