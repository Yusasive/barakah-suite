import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { z } from 'zod';
import type {
  applySupplierCreditSchema,
  billSchema,
  payableAllocationsSchema,
  supplierCreditNoteSchema,
  supplierPaymentSchema,
} from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService, type Tx } from '../db/db.service.js';
import { WorkflowService } from '../workflow/workflow.service.js';
import { payableBalance } from './contacts.service.js';
import { StockService } from './stock.service.js';
import {
  bankCodeFor,
  costAccount,
  fail,
  lagosDate,
  lockContact,
  nextNumber,
  resolveBranch,
  likePattern,
} from './shared.js';
import {
  ageingBucket,
  autoAllocate,
  BUCKETS,
  billPostingLines,
  DEFAULT_VAT_BP,
  documentTotals,
  invoiceStatus,
  type LineAmounts,
  lineAmounts,
  type Method,
  supplierCreditPostingLines,
  supplierPaymentLines,
  requisitionLines,
} from './sales.logic.js';
import { toMilli, type Actor } from './sales.service.js';

type BillLineIn = z.infer<typeof billSchema>['lines'][number];

async function buildLines(tx: Tx, lines: BillLineIn[]) {
  const out = [];
  for (const [i, l] of lines.entries()) {
    const acct = await costAccount(tx, l.accountId);
    if (l.itemId) {
      // Goods that are counted in stock are an asset until sold. Posting their purchase to an expense would charge the cost to the
      // profit and loss now and again as cost of goods sold when they are sold.
      const it = (await tx.query(`SELECT track_stock FROM items WHERE id=$1`, [l.itemId])).rows[0];
      if (!it)
        throw new DomainError(
          'ITEM_NOT_FOUND',
          422,
          `Line ${i + 1}: that item is not on your list`,
        );
      if (it.track_stock) {
        const type = (await tx.query(`SELECT type FROM accounts WHERE id=$1`, [acct.id])).rows[0]
          ?.type;
        if (type !== 'asset')
          throw new DomainError(
            'STOCK_NEEDS_INVENTORY_ACCOUNT',
            422,
            `Line ${i + 1}: stock you count is bought into an inventory (asset) account, not an expense`,
          );
      }
    }
    const input = {
      quantityMilli: toMilli(l.quantity),
      unitPrice: BigInt(l.unitPrice),
      discountBp: l.discountBp ?? 0,
      taxRateBp: l.taxRateBp ?? DEFAULT_VAT_BP,
    };
    let a: LineAmounts;
    try {
      a = lineAmounts(input);
    } catch (e) {
      throw new DomainError('INVALID_LINE', 422, `Line ${i + 1}: ${(e as Error).message}`, [
        { path: `lines.${i}`, message: (e as Error).message, code: 'INVALID_LINE' },
      ]);
    }
    out.push({
      lineNo: i + 1,
      description: l.description,
      accountId: acct.id,
      code: acct.code,
      itemId: l.itemId,
      returned: (l as { returned?: boolean }).returned === true,
      ...input,
      ...a,
    });
  }
  return out;
}
const OUTSTANDING = `b.total - COALESCE((SELECT SUM(a.amount) FROM payables_allocations a WHERE a.tenant_id = b.tenant_id AND a.bill_id = b.id), 0)`;
const STATUS_SQL = `CASE WHEN b.status = 'cancelled' THEN 'cancelled' WHEN b.status = 'draft' THEN 'draft'
  WHEN ${OUTSTANDING} <= 0 THEN 'paid' WHEN b.due_date < $TODAY::date THEN 'overdue'
  WHEN ${OUTSTANDING} < b.total THEN 'partially_paid' ELSE 'open' END`;

@Injectable()
export class PurchasesService implements OnModuleInit {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(WorkflowService) private readonly wf: WorkflowService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(StockService) private readonly stock: StockService,
  ) {}
  private today = () => lagosDate(this.clock.now());

  onModuleInit() {
    // Approval posts the bill, in the same transaction.
    this.wf.registerApprovedHook('bill', async (tx, d) => {
      await this.postBillIn(tx, { tenantId: d.tenantId, userId: d.actorId ?? '' }, d.docId);
    });
    // The supplier's invoice must be attached before the reviewer is asked to check it.
    this.wf.registerGuard('bill', 'submit', async (tx, d) => {
      const n = await tx.query(
        `SELECT 1 FROM attachments WHERE entity_type='bill' AND entity_id=$1 LIMIT 1`,
        [d.docId],
      );
      if (!n.rowCount)
        throw fail(
          'DOCUMENT_REQUIRED',
          422,
          "Attach the supplier's invoice or supporting documents before submitting this bill",
        );
    });
  }

  private async settledOf(tx: Tx, billId: string): Promise<bigint> {
    return BigInt(
      (
        await tx.query(
          `SELECT COALESCE(SUM(amount),0) AS s FROM payables_allocations WHERE bill_id=$1`,
          [billId],
        )
      ).rows[0].s,
    );
  }
  private async dueDate(c: { payment_terms_days: number }, date: string, due?: string) {
    const d =
      due ??
      new Date(Date.parse(date) + c.payment_terms_days * 86_400_000).toISOString().slice(0, 10);
    if (d < date)
      throw fail('INVALID_DUE_DATE', 422, 'The due date cannot be before the bill date');
    return d;
  }
  private async assertRefFree(
    tx: Tx,
    contactId: string,
    ref: string | undefined,
    exceptId?: string,
  ) {
    if (!ref) return;
    const dup = (
      await tx.query(
        `SELECT number FROM bills WHERE contact_id=$1 AND lower(supplier_ref)=lower($2) AND status <> 'cancelled' AND ($3::uuid IS NULL OR id <> $3)`,
        [contactId, ref, exceptId ?? null],
      )
    ).rows[0];
    if (dup)
      throw fail(
        'DUPLICATE_BILL',
        409,
        `This supplier invoice number is already entered${dup.number ? ` as ${dup.number}` : ' as a draft'}`,
      );
  }

  // ------------------------------------------------------------------- bills

  private async writeLines(
    tx: Tx,
    tenantId: string,
    billId: string,
    lines: Awaited<ReturnType<typeof buildLines>>,
  ) {
    for (const l of lines)
      await tx.query(
        `INSERT INTO bill_lines (id, tenant_id, bill_id, line_no, account_id, description, quantity_milli, unit_price, discount_bp, tax_rate_bp, gross, discount, net, vat, total, item_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [
          randomUUID(),
          tenantId,
          billId,
          l.lineNo,
          l.accountId,
          l.description,
          l.quantityMilli.toString(),
          l.unitPrice.toString(),
          l.discountBp,
          l.taxRateBp,
          l.gross.toString(),
          l.discount.toString(),
          l.net.toString(),
          l.vat.toString(),
          l.total.toString(),
          l.itemId ?? null,
        ],
      );
  }

  /**
   * `skipApproval` is for importing historical bills that are posted straight away by someone who may approve bills; it keeps
   * them out of the approval queue. Ordinary bills always follow the company's approval setting.
   */
  async createBill(a: Actor, i: z.infer<typeof billSchema>, opts: { skipApproval?: boolean } = {}) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const c = await lockContact(tx, i.contactId, 'supplier');
      if (!c.is_active) throw fail('CONTACT_INACTIVE', 422, 'This supplier is inactive');
      await this.assertRefFree(tx, c.id, i.supplierRef);
      const lines = await buildLines(tx, i.lines);
      const t = documentTotals(lines);
      if (t.total <= 0n) throw fail('ZERO_BILL', 422, 'A bill must be for more than zero');
      const due = await this.dueDate(c, i.billDate, i.dueDate);
      const branchId = await resolveBranch(tx, i.branchId);
      const id = randomUUID();
      await tx.query(
        `INSERT INTO bills (id, tenant_id, contact_id, supplier_ref, branch_id, project_id, bill_date, due_date, gross_total, discount_total, net_total, vat_total, total, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          id,
          a.tenantId,
          c.id,
          i.supplierRef ?? null,
          branchId,
          i.projectId ?? null,
          i.billDate,
          due,
          t.gross.toString(),
          t.discount.toString(),
          t.net.toString(),
          t.vat.toString(),
          t.total.toString(),
          i.notes ?? null,
          a.userId,
        ],
      );
      await this.writeLines(tx, a.tenantId, id, lines);
      if (!opts.skipApproval && (await this.wf.isEnabled(tx, 'bill'))) {
        const w = await this.wf.create(tx, a, {
          docType: 'bill',
          docId: id,
          title: `Bill from ${c.name}${i.supplierRef ? ` (${i.supplierRef})` : ''}`,
          amount: t.total,
          branchId,
        });
        await tx.query(`UPDATE bills SET workflow_id=$2 WHERE id=$1`, [id, w.id]);
      }
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'bill_drafted',
        category: 'financial',
        entityType: 'bill',
        entityId: id,
        summary: `Draft bill from ${c.name}`,
        changes: { total: { from: null, to: t.total.toString() } },
      });
      return this.billIn(tx, id);
    });
  }

  async updateBill(a: Actor, id: string, i: z.infer<typeof billSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM bills WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw fail('BILL_NOT_FOUND', 404, 'Bill not found');
      if (cur.status !== 'draft')
        throw fail(
          'NOT_A_DRAFT',
          409,
          'Only a draft can be edited. Issue a supplier credit note to correct a posted bill',
        );
      if (cur.workflow_id) await this.wf.assertWithAuthor(tx, cur.workflow_id, 'bill', 'edited');
      const c = await lockContact(tx, i.contactId, 'supplier');
      await this.assertRefFree(tx, c.id, i.supplierRef, id);
      const lines = await buildLines(tx, i.lines);
      const t = documentTotals(lines);
      if (t.total <= 0n) throw fail('ZERO_BILL', 422, 'A bill must be for more than zero');
      const due = await this.dueDate(c, i.billDate, i.dueDate);
      const branchId = await resolveBranch(tx, i.branchId ?? cur.branch_id ?? undefined);
      await tx.query(`DELETE FROM bill_lines WHERE bill_id=$1`, [id]);
      await this.writeLines(tx, a.tenantId, id, lines);
      await tx.query(
        `UPDATE bills SET contact_id=$2, supplier_ref=$3, branch_id=$4, bill_date=$5, due_date=$6, gross_total=$7, discount_total=$8, net_total=$9, vat_total=$10, total=$11, notes=$12, version=version+1, updated_at=$13 WHERE id=$1`,
        [
          id,
          c.id,
          i.supplierRef ?? null,
          branchId,
          i.billDate,
          due,
          t.gross.toString(),
          t.discount.toString(),
          t.net.toString(),
          t.vat.toString(),
          t.total.toString(),
          i.notes ?? null,
          this.clock.now().toISOString(),
        ],
      );
      if (cur.workflow_id)
        await tx.query(`UPDATE workflow_instances SET title=$2, amount=$3 WHERE id=$1`, [
          cur.workflow_id,
          `Bill from ${c.name}${i.supplierRef ? ` (${i.supplierRef})` : ''}`,
          t.total.toString(),
        ]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'bill_edited',
        category: 'financial',
        entityType: 'bill',
        entityId: id,
        summary: 'Draft bill edited',
        changes: { total: { from: String(cur.total), to: t.total.toString() } },
      });
      return this.billIn(tx, id);
    });
  }

  async deleteBill(a: Actor, id: string) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (
        await tx.query(`SELECT status, workflow_id FROM bills WHERE id=$1 FOR UPDATE`, [id])
      ).rows[0];
      if (!cur) throw fail('BILL_NOT_FOUND', 404, 'Bill not found');
      if (cur.status !== 'draft')
        throw fail('NOT_A_DRAFT', 409, 'Only a draft can be deleted. Cancel a posted bill instead');
      if (cur.workflow_id) {
        await this.wf.assertWithAuthor(tx, cur.workflow_id, 'bill', 'deleted', [
          'draft',
          'changes_requested',
          'rejected',
          'cancelled',
        ]);
        const w = (
          await tx.query(`SELECT state FROM workflow_instances WHERE id=$1`, [cur.workflow_id])
        ).rows[0];
        if (w && w.state !== 'cancelled')
          await this.wf.transitionSystem(
            tx,
            a.tenantId,
            cur.workflow_id,
            'cancel',
            'Draft deleted',
          );
      }
      await tx.query(`DELETE FROM bills WHERE id=$1`, [id]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'bill_draft_deleted',
        category: 'financial',
        entityType: 'bill',
        entityId: id,
        summary: 'Draft bill deleted',
      });
    });
  }

  /** Takes our number and posts: costs and input VAT up, the payable up. One transaction. */
  async postBill(a: Actor, id: string) {
    return this.db.forTenant(a.tenantId, (tx) => this.postBillIn(tx, a, id));
  }

  async postBillIn(tx: Tx, a: { tenantId: string; userId: string }, id: string) {
    {
      const pre = (await tx.query(`SELECT contact_id FROM bills WHERE id=$1`, [id])).rows[0];
      if (!pre) throw fail('BILL_NOT_FOUND', 404, 'Bill not found');
      const c = await lockContact(tx, pre.contact_id, 'any');
      const b = (
        await tx.query(`SELECT *, bill_date::text AS d FROM bills WHERE id=$1 FOR UPDATE`, [id])
      ).rows[0];
      if (b.status !== 'draft') throw fail('ALREADY_POSTED', 409, 'This bill is already posted');
      if (b.workflow_id) {
        // A bill that goes through approval is posted by its approval, never by hand while it is unapproved.
        const w = (
          await tx.query(`SELECT state FROM workflow_instances WHERE id=$1 FOR UPDATE`, [
            b.workflow_id,
          ])
        ).rows[0];
        if (w?.state !== 'approved')
          throw fail(
            'APPROVAL_REQUIRED',
            409,
            w?.state === 'pending_approval' || w?.state === 'under_review'
              ? 'This bill is waiting for approval. It is posted as soon as it is approved'
              : 'This bill must be submitted for approval and approved before it is posted',
          );
      }
      const lines = (
        await tx.query(
          `SELECT bl.net, a.id AS account_id, a.code FROM bill_lines bl JOIN accounts a ON a.id = bl.account_id WHERE bl.bill_id=$1 ORDER BY bl.line_no`,
          [id],
        )
      ).rows;
      for (const l of lines) await costAccount(tx, l.account_id); // the account may have been deactivated since the draft was written
      const number = await nextNumber(tx, a.tenantId, 'bill', 'BILL-');
      const entry = await this.posting.post(tx, a.tenantId, {
        entryDate: b.d,
        sourceType: 'bill',
        sourceId: id,
        branchId: b.branch_id ?? undefined,
        currency: b.currency,
        memo: `Bill ${number} from ${c.name}${b.supplier_ref ? ` (${b.supplier_ref})` : ''}`,
        postedBy: a.userId,
        lines: billPostingLines(
          lines.map((l) => ({ code: l.code, net: BigInt(l.net) })),
          BigInt(b.vat_total),
          BigInt(b.total),
          c.id,
          b.branch_id ?? undefined,
        ),
      });
      await tx.query(
        `UPDATE bills SET status='posted', number=$2, entry_id=$3, posted_at=$4, posted_by=$5, version=version+1, updated_at=$4 WHERE id=$1`,
        [id, number, entry.id, this.clock.now().toISOString(), a.userId],
      );
      await this.stock.forBill(
        tx,
        a.tenantId,
        a.userId,
        id,
        b.d,
        (b.warehouse_id as string | null) ?? undefined,
      );
      if (b.workflow_id) await this.wf.transitionSystem(tx, a.tenantId, b.workflow_id, 'post');
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'bill_posted',
        category: 'financial',
        entityType: 'bill',
        entityId: id,
        summary: `Bill ${number} from ${c.name} posted`,
        changes: { total: { from: null, to: String(b.total) }, number: { from: null, to: number } },
      });
      return this.billIn(tx, id);
    }
  }

  async cancelBill(a: Actor, id: string, reason: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const pre = (await tx.query(`SELECT contact_id FROM bills WHERE id=$1`, [id])).rows[0];
      if (!pre) throw fail('BILL_NOT_FOUND', 404, 'Bill not found');
      await lockContact(tx, pre.contact_id);
      const b = (await tx.query(`SELECT * FROM bills WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (b.status === 'cancelled')
        throw fail('ALREADY_CANCELLED', 409, 'This bill is already cancelled');
      if (b.status !== 'posted') throw fail('NOT_POSTED', 409, 'A draft is deleted, not cancelled');
      if ((await this.settledOf(tx, id)) > 0n)
        throw fail(
          'HAS_PAYMENTS',
          409,
          'A payment or credit has been applied to this bill. Issue a supplier credit note instead',
        );
      await this.posting.reverse(tx, a.tenantId, b.entry_id, {
        entryDate: this.today(),
        memo: `Cancellation of ${b.number}: ${reason}`,
        postedBy: a.userId,
      });
      await tx.query(
        `UPDATE bills SET status='cancelled', cancelled_at=$2, cancel_reason=$3, version=version+1, updated_at=$2 WHERE id=$1`,
        [id, this.clock.now().toISOString(), reason],
      );
      await this.stock.reverseDocument(tx, a.tenantId, a.userId, 'bill', id, this.today());
      if (b.workflow_id)
        await this.wf.transitionSystem(tx, a.tenantId, b.workflow_id, 'void', reason);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'bill_cancelled',
        category: 'financial',
        entityType: 'bill',
        entityId: id,
        summary: `Bill ${b.number} cancelled: ${reason}`,
      });
      return this.billIn(tx, id);
    });
  }

  private async billIn(tx: Tx, id: string) {
    const b = (
      await tx.query(
        `SELECT b.*, b.bill_date::text AS bill_d, b.due_date::text AS due_d, c.name AS contact_name,
                w.state AS wf_state, w.approvals AS wf_approvals, w.required_approvals AS wf_required
           FROM bills b JOIN contacts c ON c.id=b.contact_id AND c.tenant_id=b.tenant_id
           LEFT JOIN workflow_instances w ON w.id = b.workflow_id AND w.tenant_id = b.tenant_id WHERE b.id=$1`,
        [id],
      )
    ).rows[0];
    if (!b) throw fail('BILL_NOT_FOUND', 404, 'Bill not found');
    const lines = (
      await tx.query(
        `SELECT bl.*, a.code, a.name AS account_name FROM bill_lines bl JOIN accounts a ON a.id=bl.account_id WHERE bl.bill_id=$1 ORDER BY bl.line_no`,
        [id],
      )
    ).rows;
    const allocs = (
      await tx.query(
        `SELECT source_type, source_id, amount, created_at FROM payables_allocations WHERE bill_id=$1 ORDER BY created_at, id`,
        [id],
      )
    ).rows;
    // The default accounts payable account the supplier's balance is kept in. Every bill posts there, against this supplier.
    const ap = (
      await tx.query(
        `SELECT a.code, a.name FROM account_mappings m JOIN accounts a ON a.id = m.account_id AND a.tenant_id = m.tenant_id WHERE m.key = 'AP_CONTROL'`,
      )
    ).rows[0];
    const settled = allocs.reduce((s, x) => s + BigInt(x.amount), 0n);
    const st = invoiceStatus({
      issued: b.status === 'posted',
      cancelled: b.status === 'cancelled',
      total: BigInt(b.total),
      settled,
      dueDate: b.due_d,
      today: this.today(),
    });
    return {
      id: b.id,
      number: b.number,
      supplierRef: b.supplier_ref,
      status: st === 'submitted' ? 'open' : st,
      contact: { id: b.contact_id, name: b.contact_name },
      payableAccount: ap ? { code: ap.code as string, name: ap.name as string } : null,
      workflowId: (b.workflow_id as string | null) ?? null,
      approval: (b.wf_state as string | null) ?? null,
      approvalsGiven: b.wf_approvals ? (b.wf_approvals as unknown[]).length : 0,
      approvalsRequired: (b.wf_required as number | null) ?? 0,
      branchId: b.branch_id,
      billDate: b.bill_d,
      dueDate: b.due_d,
      currency: b.currency,
      totals: {
        gross: String(b.gross_total),
        discount: String(b.discount_total),
        net: String(b.net_total),
        vat: String(b.vat_total),
        total: String(b.total),
      },
      settled: settled.toString(),
      outstanding: (b.status === 'posted' ? BigInt(b.total) - settled : 0n).toString(),
      notes: b.notes,
      cancelReason: b.cancel_reason,
      entryId: b.entry_id,
      lines: lines.map((l) => ({
        lineNo: l.line_no,
        description: l.description,
        account: { id: l.account_id, code: l.code, name: l.account_name },
        itemId: (l.item_id as string | null) ?? null,
        quantityMilli: String(l.quantity_milli),
        unitPrice: String(l.unit_price),
        discountBp: l.discount_bp,
        taxRateBp: l.tax_rate_bp,
        net: String(l.net),
        vat: String(l.vat),
        total: String(l.total),
      })),
      payments: allocs.map((x) => ({
        type: x.source_type,
        id: x.source_id,
        amount: String(x.amount),
        at: x.created_at,
      })),
    };
  }
  getBill(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.billIn(tx, id));
  }

  async listBills(
    tenantId: string,
    q: {
      status?: string;
      contactId?: string;
      from?: string;
      to?: string;
      search?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const status = STATUS_SQL.replace('$TODAY', '$7');
      const r = await tx.query(
        `SELECT b.id, b.number, b.supplier_ref, b.contact_id, c.name AS contact_name, b.bill_date::text AS bill_d, b.due_date::text AS due_d, b.total, b.status AS stored, ${OUTSTANDING} AS outstanding, ${status} AS status, w.state AS approval
           FROM bills b JOIN contacts c ON c.id=b.contact_id AND c.tenant_id=b.tenant_id
           LEFT JOIN workflow_instances w ON w.id = b.workflow_id AND w.tenant_id = b.tenant_id
          WHERE ($1::text IS NULL OR ${status} = $1) AND ($2::uuid IS NULL OR b.contact_id=$2) AND ($3::date IS NULL OR b.bill_date >= $3) AND ($4::date IS NULL OR b.bill_date <= $4)
            AND ($8::text IS NULL OR b.number ILIKE $8 OR b.supplier_ref ILIKE $8 OR c.name ILIKE $8)
          ORDER BY b.bill_date DESC, b.created_at DESC, b.id LIMIT $5 OFFSET $6`,
        [
          q.status ?? null,
          q.contactId ?? null,
          q.from ?? null,
          q.to ?? null,
          Math.min(q.limit ?? 50, 200),
          q.offset ?? 0,
          this.today(),
          likePattern(q.search),
        ],
      );
      return {
        bills: r.rows.map((x) => ({
          id: x.id,
          number: x.number,
          supplierRef: x.supplier_ref,
          status: x.status,
          approval: x.approval ?? null,
          contact: { id: x.contact_id, name: x.contact_name },
          billDate: x.bill_d,
          dueDate: x.due_d,
          total: String(x.total),
          outstanding: x.stored === 'posted' ? String(x.outstanding) : '0',
        })),
      };
    });
  }

  // ---------------------------------------------------------------- applying

  private async allocate(
    tx: Tx,
    a: Actor,
    contactId: string,
    sourceType: 'payment' | 'credit_note',
    sourceId: string,
    parts: Array<{ billId: string; amount: bigint }>,
  ) {
    for (const p of [...parts].sort((x, y) => (x.billId < y.billId ? -1 : 1))) {
      const b = (
        await tx.query(
          `SELECT id, total, status, contact_id, number FROM bills WHERE id=$1 FOR UPDATE`,
          [p.billId],
        )
      ).rows[0];
      if (!b || b.contact_id !== contactId)
        throw fail('BILL_NOT_FOUND', 404, 'Bill not found for this supplier');
      if (b.status !== 'posted')
        throw fail('BILL_NOT_PAYABLE', 409, `${b.number ?? 'This bill'} is not open for payment`);
      const outstanding = BigInt(b.total) - (await this.settledOf(tx, b.id));
      if (p.amount <= 0n) throw fail('INVALID_AMOUNT', 422, 'Amounts must be above zero');
      if (p.amount > outstanding)
        throw fail('OVER_ALLOCATION', 409, `${b.number} has only ${outstanding} kobo outstanding`);
      await tx.query(
        `INSERT INTO payables_allocations (id, tenant_id, bill_id, contact_id, source_type, source_id, amount, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          randomUUID(),
          a.tenantId,
          b.id,
          contactId,
          sourceType,
          sourceId,
          p.amount.toString(),
          a.userId,
        ],
      );
    }
  }

  // ---------------------------------------------------------------- payments

  /** Drafts a payment and puts it into the approval workflow (WF-001). Nothing is posted until it is approved. */
  async createPayment(a: Actor, i: z.infer<typeof supplierPaymentSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const c = await lockContact(tx, i.contactId, 'supplier');
      const amount = BigInt(i.amount);
      if (amount <= 0n) throw fail('INVALID_AMOUNT', 422, 'The amount must be above zero');
      const parts = (i.allocations ?? []).map((p) => ({
        billId: p.billId,
        amount: BigInt(p.amount),
      }));
      if (new Set(parts.map((p) => p.billId)).size !== parts.length)
        throw fail('DUPLICATE_ALLOCATION', 422, 'A bill appears twice');
      if (parts.reduce((s, p) => s + p.amount, 0n) > amount)
        throw fail('OVER_ALLOCATION', 422, 'More is allocated than is being paid');
      const branchId = await resolveBranch(tx, i.branchId);
      await bankCodeFor(tx, i.method, i.bankAccountId); // refuse a bad bank account now, not at posting
      if (i.expenseAccountId) {
        const x = await costAccount(tx, i.expenseAccountId);
        const type = (await tx.query(`SELECT type FROM accounts WHERE id=$1`, [x.id])).rows[0]
          ?.type;
        if (type !== 'expense')
          throw fail(
            'INVALID_EXPENSE_ACCOUNT',
            422,
            'Choose an expense account for what this payment was for',
          );
      }
      const id = randomUUID();
      const w = await this.wf.create(tx, a, {
        docType: 'expense_payment',
        docId: id,
        title: `Payment to ${c.name}`,
        amount,
        branchId,
      });
      await tx.query(
        `INSERT INTO supplier_payments (id, tenant_id, contact_id, branch_id, payment_date, method, amount, reference, notes, allocations, workflow_id, created_by, bank_account_id, expense_account_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          id,
          a.tenantId,
          c.id,
          branchId,
          i.paymentDate,
          i.method,
          amount.toString(),
          i.reference ?? null,
          i.notes ?? null,
          JSON.stringify(parts.map((p) => ({ billId: p.billId, amount: p.amount.toString() }))),
          w.id,
          a.userId,
          i.bankAccountId ?? null,
          i.expenseAccountId ?? null,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'payment_drafted',
        category: 'financial',
        entityType: 'supplier_payment',
        entityId: id,
        summary: `Draft payment to ${c.name}`,
        changes: { amount: { from: null, to: amount.toString() } },
      });
      return this.paymentIn(tx, id);
    });
  }

  /** Posts an approved payment: payable down, bank or cash down, and applied to bills. Refused unless the workflow says approved. */
  async postPayment(a: Actor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const pre = (await tx.query(`SELECT contact_id FROM supplier_payments WHERE id=$1`, [id]))
        .rows[0];
      if (!pre) throw fail('PAYMENT_NOT_FOUND', 404, 'Payment not found');
      const c = await lockContact(tx, pre.contact_id, 'any');
      const p = (
        await tx.query(
          `SELECT *, payment_date::text AS d FROM supplier_payments WHERE id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (p.status !== 'draft') throw fail('ALREADY_POSTED', 409, 'This payment is already posted');
      const state = (
        await tx.query(`SELECT state FROM workflow_instances WHERE id=$1`, [p.workflow_id])
      ).rows[0]?.state;
      if (state !== 'approved')
        throw fail(
          'NOT_APPROVED',
          409,
          `This payment is ${String(state).replace(/_/g, ' ')}. It must be approved before it is paid`,
        );
      const amount = BigInt(p.amount);
      const number = await nextNumber(tx, a.tenantId, 'payment', 'PAY-');
      const entry = await this.posting.post(tx, a.tenantId, {
        entryDate: p.d,
        sourceType: 'supplier_payment',
        sourceId: id,
        branchId: p.branch_id ?? undefined,
        currency: 'NGN',
        memo: `Payment ${number} to ${c.name}`,
        postedBy: a.userId,
        // For something paid directly the expense itself is posted: expense up, bank or cash down. Otherwise the supplier's payable goes down.
        lines: p.expense_account_id
          ? requisitionLines(
              amount,
              (await costAccount(tx, p.expense_account_id)).code,
              p.method as Method,
              p.branch_id ?? undefined,
              await bankCodeFor(tx, p.method, p.bank_account_id ?? undefined),
            )
          : supplierPaymentLines(
              amount,
              p.method as Method,
              c.id,
              p.branch_id ?? undefined,
              await bankCodeFor(tx, p.method, p.bank_account_id ?? undefined),
            ),
      });
      await tx.query(
        `UPDATE supplier_payments SET status='posted', number=$2, entry_id=$3, posted_at=$4, posted_by=$5 WHERE id=$1`,
        [id, number, entry.id, this.clock.now().toISOString(), a.userId],
      );
      let parts = p.expense_account_id
        ? []
        : (p.allocations as Array<{ billId: string; amount: string }>).map((x) => ({
            billId: x.billId,
            amount: BigInt(x.amount),
          }));
      if (!parts.length && !p.expense_account_id) {
        const owing = (
          await tx.query(
            `SELECT b.id, b.due_date::text AS due, ${OUTSTANDING} AS outstanding FROM bills b WHERE b.contact_id=$1 AND b.status='posted' ORDER BY b.id FOR UPDATE`,
            [c.id],
          )
        ).rows;
        parts = autoAllocate(
          amount,
          owing.map((o) => ({ id: o.id, due: o.due, outstanding: BigInt(o.outstanding) })),
        ).allocations.map((x) => ({ billId: x.id, amount: x.amount }));
      }
      if (!p.expense_account_id) await this.allocate(tx, a, c.id, 'payment', id, parts);
      await this.wf.transitionSystem(tx, a.tenantId, p.workflow_id, 'post');
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'payment_posted',
        category: 'financial',
        entityType: 'supplier_payment',
        entityId: id,
        summary: `Payment ${number} to ${c.name} posted`,
        changes: {
          amount: { from: null, to: amount.toString() },
          method: { from: null, to: p.method },
        },
      });
      return this.paymentIn(tx, id);
    });
  }

  private async paymentIn(tx: Tx, id: string) {
    const p = (
      await tx.query(
        `SELECT p.*, p.payment_date::text AS d, c.name AS contact_name, w.state AS wf_state, ba.id AS bank_id, ba.name AS bank_name, xa.code AS exp_code, xa.name AS exp_name FROM supplier_payments p LEFT JOIN accounts xa ON xa.id = p.expense_account_id AND xa.tenant_id = p.tenant_id JOIN contacts c ON c.id=p.contact_id AND c.tenant_id=p.tenant_id LEFT JOIN workflow_instances w ON w.id=p.workflow_id LEFT JOIN bank_accounts ba ON ba.tenant_id=p.tenant_id AND p.method <> 'cash' AND ((p.bank_account_id IS NOT NULL AND ba.id = p.bank_account_id) OR (p.bank_account_id IS NULL AND ba.is_default)) WHERE p.id=$1`,
        [id],
      )
    ).rows[0];
    if (!p) throw fail('PAYMENT_NOT_FOUND', 404, 'Payment not found');
    const al = (
      await tx.query(
        `SELECT a.bill_id, a.amount, b.number FROM payables_allocations a JOIN bills b ON b.id=a.bill_id WHERE a.source_type='payment' AND a.source_id=$1 ORDER BY a.created_at, a.id`,
        [id],
      )
    ).rows;
    const applied = al.reduce((s, x) => s + BigInt(x.amount), 0n);
    return {
      id: p.id,
      number: p.number,
      status: p.status,
      approval: p.wf_state,
      workflowId: p.workflow_id,
      contact: { id: p.contact_id, name: p.contact_name },
      date: p.d,
      method: p.method,
      /** The bank account the money leaves (the main one when none was chosen); null for cash. */
      bank: p.bank_id ? { id: p.bank_id as string, name: p.bank_name as string } : null,
      /** What a direct payment was for (rent, transport ...); null when it pays a supplier's bills. */
      expenseAccount: p.expense_account_id
        ? {
            id: p.expense_account_id as string,
            code: p.exp_code as string,
            name: p.exp_name as string,
          }
        : null,
      amount: String(p.amount),
      reference: p.reference,
      allocations:
        p.status === 'posted'
          ? al.map((x) => ({ billId: x.bill_id, bill: x.number, amount: String(x.amount) }))
          : p.allocations,
      unallocated: p.expense_account_id
        ? '0'
        : p.status === 'posted'
          ? (BigInt(p.amount) - applied).toString()
          : String(p.amount),
      entryId: p.entry_id,
    };
  }
  getPayment(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.paymentIn(tx, id));
  }
  async listPayments(
    tenantId: string,
    q: { contactId?: string; status?: string; search?: string; limit?: number; offset?: number },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT p.id, p.number, p.status, p.payment_date::text AS d, p.method, p.amount, p.contact_id, c.name AS contact_name, w.state AS wf_state, ba.name AS bank_name
           FROM supplier_payments p JOIN contacts c ON c.id=p.contact_id AND c.tenant_id=p.tenant_id LEFT JOIN workflow_instances w ON w.id=p.workflow_id
          LEFT JOIN bank_accounts ba ON ba.tenant_id=p.tenant_id AND p.method <> 'cash' AND ((p.bank_account_id IS NOT NULL AND ba.id = p.bank_account_id) OR (p.bank_account_id IS NULL AND ba.is_default))
          WHERE ($1::uuid IS NULL OR p.contact_id=$1) AND ($2::text IS NULL OR p.status=$2) AND ($5::text IS NULL OR p.number ILIKE $5 OR c.name ILIKE $5) ORDER BY p.payment_date DESC, p.created_at DESC LIMIT $3 OFFSET $4`,
        [
          q.contactId ?? null,
          q.status ?? null,
          Math.min(q.limit ?? 50, 200),
          q.offset ?? 0,
          likePattern(q.search),
        ],
      );
      return {
        payments: r.rows.map((x) => ({
          id: x.id,
          number: x.number,
          status: x.status,
          approval: x.wf_state,
          date: x.d,
          method: x.method,
          bank: (x.bank_name as string | null) ?? null,
          amount: String(x.amount),
          contact: { id: x.contact_id, name: x.contact_name },
        })),
      };
    });
  }

  /** Uses a payment's (or credit note's) leftover against bills entered later: a supplier prepayment used up. */
  async applyCredit(
    a: Actor,
    sourceType: 'payment' | 'credit_note',
    sourceId: string,
    allocations: z.infer<typeof payableAllocationsSchema>,
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const src = (
        await tx.query(
          sourceType === 'payment'
            ? `SELECT contact_id, amount FROM supplier_payments WHERE id=$1 AND status='posted'`
            : `SELECT contact_id, total AS amount FROM supplier_credit_notes WHERE id=$1 AND status='issued'`,
          [sourceId],
        )
      ).rows[0];
      if (!src) throw fail('SOURCE_NOT_FOUND', 404, 'Nothing to apply was found');
      await lockContact(tx, src.contact_id);
      const used = BigInt(
        (
          await tx.query(
            `SELECT COALESCE(SUM(amount),0) AS s FROM payables_allocations WHERE source_type=$1 AND source_id=$2`,
            [sourceType, sourceId],
          )
        ).rows[0].s,
      );
      const parts = allocations.map((p) => ({ billId: p.billId, amount: BigInt(p.amount) }));
      if (new Set(parts.map((p) => p.billId)).size !== parts.length)
        throw fail('DUPLICATE_ALLOCATION', 422, 'A bill appears twice');
      const want = parts.reduce((s, p) => s + p.amount, 0n);
      if (want > BigInt(src.amount) - used)
        throw fail(
          'INSUFFICIENT_CREDIT',
          409,
          `Only ${BigInt(src.amount) - used} kobo is left to apply`,
        );
      await this.allocate(tx, a, src.contact_id, sourceType, sourceId, parts);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'supplier_credit_applied',
        category: 'financial',
        entityType: sourceType === 'payment' ? 'supplier_payment' : 'supplier_credit_note',
        entityId: sourceId,
        summary: 'Supplier credit applied to bills',
        changes: { amount: { from: null, to: want.toString() } },
      });
      return sourceType === 'payment'
        ? this.paymentIn(tx, sourceId)
        : this.creditNoteIn(tx, sourceId);
    });
  }

  // ------------------------------------------------------ supplier credit notes

  private async assertCreditable(
    tx: Tx,
    bill: { id: string; total: string | bigint; number: string },
    amount: bigint,
  ) {
    const done = BigInt(
      (
        await tx.query(
          `SELECT COALESCE(SUM(total),0) AS s FROM supplier_credit_notes WHERE bill_id=$1 AND status='issued'`,
          [bill.id],
        )
      ).rows[0].s,
    );
    if (done + amount > BigInt(bill.total))
      throw fail(
        'CREDIT_EXCEEDS_BILL',
        409,
        `Credit notes against ${bill.number} cannot add up to more than the bill (${bill.total} kobo, ${done} already credited)`,
      );
  }

  async createCreditNote(a: Actor, i: z.infer<typeof supplierCreditNoteSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const b = (
        await tx.query(`SELECT id, contact_id, status, total, number FROM bills WHERE id=$1`, [
          i.billId,
        ])
      ).rows[0];
      if (!b) throw fail('BILL_NOT_FOUND', 404, 'Bill not found');
      if (b.status !== 'posted')
        throw fail('BILL_NOT_POSTED', 409, 'Only a posted bill can be credited');
      const lines = await buildLines(tx, i.lines);
      const t = documentTotals(lines);
      if (t.total <= 0n) throw fail('ZERO_CREDIT', 422, 'A credit note must be for more than zero');
      await this.assertCreditable(tx, b, t.total);
      const id = randomUUID();
      const stored = lines.map((l) => ({
        lineNo: l.lineNo,
        description: l.description,
        accountId: l.accountId,
        code: l.code,
        itemId: l.itemId,
        returned: l.returned,
        quantityMilli: l.quantityMilli.toString(),
        unitPrice: l.unitPrice.toString(),
        discountBp: l.discountBp,
        taxRateBp: l.taxRateBp,
        net: l.net.toString(),
        vat: l.vat.toString(),
        total: l.total.toString(),
      }));
      await tx.query(
        `INSERT INTO supplier_credit_notes (id, tenant_id, supplier_ref, bill_id, contact_id, issue_date, reason, lines, net_total, vat_total, total, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          id,
          a.tenantId,
          i.supplierRef ?? null,
          b.id,
          b.contact_id,
          i.issueDate,
          i.reason,
          JSON.stringify(stored),
          t.net.toString(),
          t.vat.toString(),
          t.total.toString(),
          a.userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'supplier_credit_drafted',
        category: 'financial',
        entityType: 'supplier_credit_note',
        entityId: id,
        summary: `Draft supplier credit note against ${b.number}`,
        changes: { total: { from: null, to: t.total.toString() } },
      });
      return this.creditNoteIn(tx, id);
    });
  }

  async issueCreditNote(a: Actor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const pre = (await tx.query(`SELECT contact_id FROM supplier_credit_notes WHERE id=$1`, [id]))
        .rows[0];
      if (!pre) throw fail('CREDIT_NOTE_NOT_FOUND', 404, 'Credit note not found');
      const c = await lockContact(tx, pre.contact_id);
      const cn = (
        await tx.query(
          `SELECT *, issue_date::text AS d FROM supplier_credit_notes WHERE id=$1 FOR UPDATE`,
          [id],
        )
      ).rows[0];
      if (cn.status !== 'draft')
        throw fail('ALREADY_ISSUED', 409, 'This credit note is already issued');
      const b = (
        await tx.query(
          `SELECT id, total, number, status, branch_id FROM bills WHERE id=$1 FOR UPDATE`,
          [cn.bill_id],
        )
      ).rows[0];
      if (b.status !== 'posted') throw fail('BILL_NOT_POSTED', 409, 'The bill is no longer open');
      const total = BigInt(cn.total);
      await this.assertCreditable(tx, b, total);
      const parts = (cn.lines as Array<{ code: string; net: string }>).map((l) => ({
        code: l.code,
        net: BigInt(l.net),
      }));
      const number = await nextNumber(tx, a.tenantId, 'supplier_credit_note', 'SCN-');
      const entry = await this.posting.post(tx, a.tenantId, {
        entryDate: cn.d,
        sourceType: 'supplier_credit_note',
        sourceId: id,
        branchId: b.branch_id ?? undefined,
        currency: 'NGN',
        memo: `Supplier credit ${number} from ${c.name}`,
        postedBy: a.userId,
        lines: supplierCreditPostingLines(
          parts,
          BigInt(cn.vat_total),
          total,
          c.id,
          b.branch_id ?? undefined,
        ),
      });
      await this.stock.forPurchaseReturn(
        tx,
        a.tenantId,
        a.userId,
        id,
        cn.lines as Array<{ itemId?: string; returned?: boolean; quantityMilli: string }>,
        cn.d,
      );
      await tx.query(
        `UPDATE supplier_credit_notes SET status='issued', number=$2, entry_id=$3, issued_by=$4, issued_at=$5 WHERE id=$1`,
        [id, number, entry.id, a.userId, this.clock.now().toISOString()],
      );
      const outstanding = BigInt(b.total) - (await this.settledOf(tx, b.id));
      const apply = total < outstanding ? total : outstanding;
      if (apply > 0n)
        await this.allocate(tx, a, c.id, 'credit_note', id, [{ billId: b.id, amount: apply }]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'supplier_credit_issued',
        category: 'financial',
        entityType: 'supplier_credit_note',
        entityId: id,
        summary: `Supplier credit ${number} recorded against ${b.number}`,
        changes: {
          total: { from: null, to: total.toString() },
          number: { from: null, to: number },
        },
      });
      return this.creditNoteIn(tx, id);
    });
  }

  async deleteCreditNote(a: Actor, id: string) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const cn = (
        await tx.query(`SELECT status FROM supplier_credit_notes WHERE id=$1 FOR UPDATE`, [id])
      ).rows[0];
      if (!cn) throw fail('CREDIT_NOTE_NOT_FOUND', 404, 'Credit note not found');
      if (cn.status !== 'draft')
        throw fail('NOT_A_DRAFT', 409, 'An issued credit note cannot be deleted');
      await tx.query(`DELETE FROM supplier_credit_notes WHERE id=$1`, [id]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'supplier_credit_draft_deleted',
        category: 'financial',
        entityType: 'supplier_credit_note',
        entityId: id,
        summary: 'Draft supplier credit note deleted',
      });
    });
  }

  private async creditNoteIn(tx: Tx, id: string) {
    const c = (
      await tx.query(
        `SELECT cn.*, cn.issue_date::text AS d, b.number AS bill_number, ct.name AS contact_name FROM supplier_credit_notes cn JOIN bills b ON b.id=cn.bill_id JOIN contacts ct ON ct.id=cn.contact_id AND ct.tenant_id=cn.tenant_id WHERE cn.id=$1`,
        [id],
      )
    ).rows[0];
    if (!c) throw fail('CREDIT_NOTE_NOT_FOUND', 404, 'Credit note not found');
    const used = BigInt(
      (
        await tx.query(
          `SELECT COALESCE(SUM(amount),0) AS s FROM payables_allocations WHERE source_type='credit_note' AND source_id=$1`,
          [id],
        )
      ).rows[0].s,
    );
    return {
      id: c.id,
      number: c.number,
      supplierRef: c.supplier_ref,
      status: c.status,
      bill: { id: c.bill_id, number: c.bill_number },
      contact: { id: c.contact_id, name: c.contact_name },
      date: c.d,
      reason: c.reason,
      lines: c.lines,
      totals: { net: String(c.net_total), vat: String(c.vat_total), total: String(c.total) },
      applied: used.toString(),
      unapplied: c.status === 'issued' ? (BigInt(c.total) - used).toString() : '0',
    };
  }
  getCreditNote(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.creditNoteIn(tx, id));
  }

  // ----------------------------------------------------------------- ageing

  /** Payables ageing (ACC-023): open bills by days past due, with supplier prepayments shown separately so the net agrees to the payable control account. */
  async ageing(tenantId: string, asOf?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const date = asOf ?? this.today();
      const bills = (
        await tx.query(
          `SELECT b.id, b.number, b.supplier_ref, b.bill_date::text AS issued, b.contact_id, c.name, b.due_date::text AS due, b.total - COALESCE((SELECT SUM(a.amount) FROM payables_allocations a WHERE a.bill_id=b.id AND a.created_at::date <= $1::date),0) AS outstanding FROM bills b JOIN contacts c ON c.id=b.contact_id AND c.tenant_id=b.tenant_id WHERE b.posted_at::date <= $1::date AND (b.status='posted' OR (b.status='cancelled' AND b.cancelled_at::date > $1::date))`,
          [date],
        )
      ).rows;
      type Row = {
        contactId: string;
        name: string;
        buckets: Record<string, bigint>;
        total: bigint;
        credit: bigint;
        docs: Array<{
          id: string;
          number: string;
          issued: string;
          due: string;
          bucket: string;
          outstanding: string;
        }>;
      };
      const by = new Map<string, Row>();
      const row = (id: string, name: string) => {
        let r = by.get(id);
        if (!r)
          by.set(
            id,
            (r = {
              contactId: id,
              name,
              buckets: Object.fromEntries(BUCKETS.map((b) => [b, 0n])),
              total: 0n,
              credit: 0n,
              docs: [],
            }),
          );
        return r;
      };
      for (const x of bills) {
        const o = BigInt(x.outstanding);
        if (o <= 0n) continue;
        const r = row(x.contact_id, x.name);
        const bucket = ageingBucket(x.due, date);
        r.buckets[bucket]! += o;
        r.total += o;
        r.docs.push({
          id: x.id,
          number: x.number ?? x.supplier_ref ?? 'Bill',
          issued: x.issued,
          due: x.due,
          bucket,
          outstanding: o.toString(),
        });
      }
      const credit = (
        await tx.query(
          `SELECT s.contact_id, c.name, SUM(s.amount - s.applied) AS credit FROM (
          SELECT p.contact_id, p.amount, COALESCE((SELECT SUM(a.amount) FROM payables_allocations a WHERE a.source_type='payment' AND a.source_id=p.id AND a.created_at::date <= $1::date),0) AS applied FROM supplier_payments p WHERE p.status='posted' AND p.payment_date <= $1::date
          UNION ALL
          SELECT n.contact_id, n.total, COALESCE((SELECT SUM(a.amount) FROM payables_allocations a WHERE a.source_type='credit_note' AND a.source_id=n.id AND a.created_at::date <= $1::date),0) FROM supplier_credit_notes n WHERE n.status='issued' AND n.issued_at::date <= $1::date
        ) s JOIN contacts c ON c.id=s.contact_id GROUP BY s.contact_id, c.name HAVING SUM(s.amount - s.applied) <> 0`,
          [date],
        )
      ).rows;
      for (const x of credit) row(x.contact_id, x.name).credit += BigInt(x.credit);
      const rows = [...by.values()].sort((p, q) => p.name.localeCompare(q.name));
      const sum = (f: (r: Row) => bigint) => rows.reduce((s, r) => s + f(r), 0n);
      const str = (b: Record<string, bigint>) =>
        Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.toString()]));
      const total = sum((r) => r.total);
      const unapplied = sum((r) => r.credit);
      return {
        asOf: date,
        buckets: BUCKETS,
        rows: rows.map((r) => ({
          contactId: r.contactId,
          name: r.name,
          ...str(r.buckets),
          total: r.total.toString(),
          unappliedCredit: r.credit.toString(),
          net: (r.total - r.credit).toString(),
          documents: r.docs.sort((p, q) => p.due.localeCompare(q.due)),
        })),
        totals: {
          ...str(Object.fromEntries(BUCKETS.map((b) => [b, sum((r) => r.buckets[b]!)]))),
          total: total.toString(),
          unappliedCredit: unapplied.toString(),
          net: (total - unapplied).toString(),
        },
      };
    });
  }

  /** What we owe one supplier, from the ledger. */
  balance(tenantId: string, contactId: string) {
    return this.db.forTenant(tenantId, (tx) => payableBalance(tx, contactId));
  }
}
