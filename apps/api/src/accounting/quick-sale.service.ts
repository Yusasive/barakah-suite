import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { quickSaleSchema } from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { DbService, type Tx } from '../db/db.service.js';
import type { TableDoc } from '../reports/table-doc.js';
import { fail, lockContact } from './shared.js';
import { type Actor, lagosDate, retryOnKeyRace, SalesService } from './sales.service.js';

const WALK_IN = 'Walk-in customer';

/**
 * Quick sale (ACC-044): choose items, take payment, get a receipt, as one step. Behind it is an ordinary invoice, issued and
 * paid in the same transaction, so it appears in the books, the ageing and the customer's statement like any other sale,
 * and if any part fails (closed period, bad line) nothing at all is recorded and no number is used.
 * Stock is not reduced yet: inventory arrives with its own module (M4).
 */
@Injectable()
export class QuickSaleService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(SalesService) private readonly sales: SalesService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** One walk-in customer per company, created the first time it is needed. Safe against two tills creating it at once. */
  private async walkIn(tx: Tx, tenantId: string): Promise<string> {
    await tx.query(
      `INSERT INTO contacts (id, tenant_id, name, is_customer, is_supplier, payment_terms_days, is_walk_in) VALUES ($1,$2,$3,true,false,0,true) ON CONFLICT (tenant_id) WHERE is_walk_in DO NOTHING`,
      [randomUUID(), tenantId, WALK_IN],
    );
    return (await tx.query(`SELECT id FROM contacts WHERE is_walk_in`)).rows[0].id;
  }

  async create(a: Actor, i: z.infer<typeof quickSaleSchema>, idempotencyKey?: string) {
    const done = await retryOnKeyRace(idempotencyKey, () =>
      this.db.forTenant(a.tenantId, async (tx) => {
        const today = lagosDate(this.clock.now());
        const contactId = i.contactId ?? (await this.walkIn(tx, a.tenantId));
        // Lock the customer BEFORE looking for an earlier attempt: a request that waited here then sees the winner's receipt.
        await lockContact(tx, contactId, 'any');
        if (idempotencyKey) {
          const again = (
            await tx.query(
              `SELECT r.id AS receipt_id, al.invoice_id FROM receipts r JOIN allocations al ON al.source_type='receipt' AND al.source_id=r.id WHERE r.idempotency_key=$1`,
              [idempotencyKey],
            )
          ).rows[0];
          if (again)
            return {
              invoiceId: again.invoice_id as string,
              receiptId: again.receipt_id as string,
              total: null as bigint | null,
              replay: true,
            };
        }
        const draft = await this.sales.createDraftIn(
          tx,
          a,
          {
            contactId,
            issueDate: today,
            dueDate: today,
            branchId: i.branchId,
            ...(i.salesPersonId ? { salesPersonId: i.salesPersonId } : {}),
            lines: i.lines,
          },
          { skipApproval: true }, // paid on the spot: there is nothing to approve
        );
        const total = BigInt(draft.totals.total);
        if (i.amountTendered !== undefined && BigInt(i.amountTendered) < total)
          throw fail(
            'INSUFFICIENT_TENDER',
            422,
            `The sale is ${total} kobo and only ${i.amountTendered} was handed over`,
          );
        await tx.query(`UPDATE sales_invoices SET source='quick_sale' WHERE id=$1`, [draft.id]);
        // A sale paid on the spot never owes anything, so the customer's credit limit does not apply to it.
        const invoice = await this.sales.issueIn(tx, a, draft.id, { skipCreditLimit: true });
        const receipt = await this.sales.receiptWithin(
          tx,
          a,
          {
            contactId,
            receivedDate: today,
            method: i.method,
            amount: total.toString(),
            reference: i.reference,
            bankAccountId: i.bankAccountId,
            salesPersonId: i.salesPersonId,
            branchId: i.branchId,
            allocations: [{ invoiceId: invoice.id, amount: total.toString() }],
          },
          idempotencyKey,
        );
        if (receipt.allocations[0]?.invoiceId !== invoice.id)
          throw fail(
            'IDEMPOTENCY_CONFLICT',
            409,
            'This Idempotency-Key was already used for a different sale',
          );
        await this.audit.record(tx, {
          module: 'accounting',
          action: 'quick_sale',
          category: 'financial',
          entityType: 'sales_invoice',
          entityId: invoice.id,
          summary: `Quick sale ${invoice.number}, ${receipt.number}, paid by ${i.method}`,
          changes: { total: { from: null, to: total.toString() } },
        });
        return { invoiceId: invoice.id, receiptId: receipt.id, total, replay: false };
      }),
    );
    const invoice = await this.sales.get(a.tenantId, done.invoiceId);
    const receipt = await this.sales.getReceipt(a.tenantId, done.receiptId);
    const total = BigInt(invoice.totals.total);
    const change =
      i.amountTendered !== undefined && !done.replay ? BigInt(i.amountTendered) - total : null;
    return {
      invoice,
      receipt,
      tendered: i.amountTendered ?? null,
      change: change === null ? null : change.toString(),
    };
  }

  /** The people a sale can be put under: everyone active on the team. */
  async salesPeople(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => ({
      people: (
        await tx.query(
          `SELECT u.id, u.name FROM tenant_users tu JOIN users u ON u.id = tu.user_id WHERE tu.tenant_id=$1 AND tu.status='active' ORDER BY lower(u.name)`,
          [tenantId],
        )
      ).rows.map((x) => ({ id: x.id as string, name: x.name as string })),
    }));
  }

  /** Takings for a day, by how they were paid: the end-of-day cash-up. Cancelled sales are left out. */
  async summary(tenantId: string, date?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const d = date ?? lagosDate(this.clock.now());
      const r = await tx.query(
        `SELECT r.method, COUNT(*)::int AS sales, SUM(r.amount) AS total
           FROM sales_invoices i JOIN allocations al ON al.invoice_id = i.id AND al.source_type = 'receipt' JOIN receipts r ON r.id = al.source_id
          WHERE i.source = 'quick_sale' AND i.status = 'issued' AND i.issue_date = $1::date GROUP BY r.method ORDER BY r.method`,
        [d],
      );
      const byMethod = r.rows.map((x) => ({
        method: x.method,
        sales: x.sales,
        total: String(x.total),
      }));
      return {
        date: d,
        sales: byMethod.reduce((s, x) => s + x.sales, 0),
        total: byMethod.reduce((s, x) => s + BigInt(x.total), 0n).toString(),
        byMethod,
      };
    });
  }

  /** The day's quick sales as a printable sheet: one row per sale and the total, built once for the screen, PDF and Excel. */
  async daySheet(tenantId: string, date?: string) {
    const d = date ?? lagosDate(this.clock.now());
    const [{ sales }, sum, name] = await Promise.all([
      this.list(tenantId, { date: d, limit: 200 }),
      this.summary(tenantId, d),
      this.db.forTenant(
        tenantId,
        async (tx) => (await tx.query(`SELECT name FROM tenants LIMIT 1`)).rows[0].name as string,
      ),
    ]);
    const live = sales.filter((x) => !x.cancelled);
    const METHOD: Record<string, string> = {
      cash: 'Cash',
      pos: 'POS',
      bank_transfer: 'Bank transfer',
      card: 'Card',
      mobile_money: 'Mobile money',
    };
    const json = {
      date: d,
      count: sum.sales,
      total: sum.total,
      byMethod: sum.byMethod,
      sales: live,
    };
    const doc: TableDoc = {
      company: name,
      title: 'Quick sales',
      subtitle: `${d}. Amounts in naira, VAT included`,
      slug: `quick-sales-${d}`,
      columns: [
        { key: 'receipt', label: 'Receipt', weight: 3 },
        { key: 'invoice', label: 'Invoice', weight: 3 },
        { key: 'customer', label: 'Customer', weight: 5 },
        { key: 'method', label: 'Paid by', weight: 3 },
        { key: 'total', label: 'Amount', kind: 'money', weight: 3 },
      ],
      rows: [
        ...live.map((x) => ({
          cells: {
            receipt: x.receipt ?? '',
            invoice: x.invoice ?? '',
            customer: x.customer,
            method: METHOD[x.method ?? ''] ?? x.method ?? '',
            total: BigInt(x.total),
          },
        })),
        ...sum.byMethod.map((m) => ({
          style: 'muted' as const,
          cells: {
            customer: `${METHOD[m.method] ?? m.method} (${m.sales})`,
            total: BigInt(m.total),
          },
        })),
        {
          style: 'total' as const,
          cells: { customer: `Total (${sum.sales} sales)`, total: BigInt(sum.total) },
        },
      ],
      notes: ['Cancelled sales are left out. Stock is not reduced by quick sales.'],
    };
    return { json, doc };
  }

  async list(tenantId: string, q: { date?: string; limit?: number; offset?: number }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT i.id, i.number, i.total, i.status, i.issue_date::text AS d, c.name AS customer, r.number AS receipt, r.method
           FROM sales_invoices i JOIN contacts c ON c.id = i.contact_id AND c.tenant_id = i.tenant_id
           LEFT JOIN allocations al ON al.invoice_id = i.id AND al.source_type = 'receipt' LEFT JOIN receipts r ON r.id = al.source_id
          WHERE i.source = 'quick_sale' AND ($1::date IS NULL OR i.issue_date = $1::date) ORDER BY i.issued_at DESC NULLS LAST, i.id LIMIT $2 OFFSET $3`,
        [q.date ?? null, Math.min(q.limit ?? 50, 200), q.offset ?? 0],
      );
      return {
        sales: r.rows.map((x) => ({
          invoiceId: x.id,
          invoice: x.number,
          receipt: x.receipt,
          date: x.d,
          customer: x.customer,
          method: x.method,
          total: String(x.total),
          cancelled: x.status === 'cancelled',
        })),
      };
    });
  }
}
