import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { z } from 'zod';
import type {
  allocationsSchema,
  creditNoteSchema,
  invoiceSchema,
  receiptSchema,
} from '@barakah/contracts';
import { toMilli } from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService, type Tx } from '../db/db.service.js';
import { WorkflowService } from '../workflow/workflow.service.js';
import { receivableBalance } from './contacts.service.js';
import { StockService } from './stock.service.js';
import { bankCodeFor, lagosDate, likePattern } from './shared.js';
import {
  ageingBucket,
  autoAllocate,
  BUCKETS,
  creditNoteLines,
  DEFAULT_VAT_BP,
  documentTotals,
  invoiceLines,
  invoiceStatus,
  type LineAmounts,
  lineAmounts,
  type Method,
  receiptLines,
} from './sales.logic.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

/**
 * Two requests with the same Idempotency-Key can both pass the "have I seen this?" check before either commits. The loser then
 * hits the unique index. It is not an error: run it again and it finds the winner's result.
 */
export async function retryOnKeyRace<T>(
  key: string | undefined,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (
      key &&
      (e as { code?: string }).code === '23505' &&
      /idem/.test((e as { constraint?: string }).constraint ?? '')
    )
      return run();
    throw e;
  }
}

export interface Actor {
  userId: string;
  tenantId: string;
}
/** Who is recording money: a person, or no one (the system, when a customer pays online). */
export type MoneyActor = { tenantId: string; userId: string | null };

export { lagosDate };

export { toMilli };

type LineIn = z.infer<typeof invoiceSchema>['lines'][number];
function buildLines(lines: LineIn[]) {
  return lines.map((l, i) => {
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
    return {
      lineNo: i + 1,
      description: l.description,
      itemId: l.itemId,
      revenueAccountId: l.revenueAccountId,
      ...input,
      ...a,
    };
  });
}

const OUTSTANDING = `i.total - COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.tenant_id = i.tenant_id AND a.invoice_id = i.id), 0)`;
/** The same rule as invoiceStatus(), for filtering in SQL. A test keeps the two in step. */
const STATUS_SQL = `CASE WHEN i.status = 'cancelled' THEN 'cancelled' WHEN i.status = 'draft' THEN 'draft'
  WHEN ${OUTSTANDING} <= 0 THEN 'paid' WHEN i.due_date < $TODAY::date THEN 'overdue'
  WHEN ${OUTSTANDING} < i.total THEN 'partially_paid' ELSE 'submitted' END`;

@Injectable()
export class SalesService implements OnModuleInit {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(WorkflowService) private readonly wf: WorkflowService,
    @Inject(StockService) private readonly stock: StockService,
  ) {}

  /** The last approval issues the invoice, in the same transaction: the customer never waits on a second click. */
  onModuleInit() {
    this.wf.registerApprovedHook('sales_invoice', async (tx, d) => {
      await this.issueIn(tx, { tenantId: d.tenantId, userId: d.actorId ?? '' }, d.docId);
    });
  }

  private today = () => lagosDate(this.clock.now());

  // ----------------------------------------------------------------- helpers

  /** Gap-free numbering (ACC-041): the sequence row is locked until the document is saved. */
  private async nextNumber(
    tx: Tx,
    tenantId: string,
    docType: string,
    defaultPrefix: string,
    /** A sequence of its own (a branch's numbering); '' is the company-wide one. */
    scope = '',
  ): Promise<string> {
    await tx.query(
      `INSERT INTO document_sequences (tenant_id, doc_type, scope, prefix) VALUES ($1,$2,$4,$3) ON CONFLICT DO NOTHING`,
      [tenantId, docType, defaultPrefix, scope],
    );
    const r = await tx.query(
      `UPDATE document_sequences SET next_value = next_value + 1 WHERE tenant_id=$1 AND doc_type=$2 AND scope=$3 RETURNING prefix, next_value - 1 AS n`,
      [tenantId, docType, scope],
    );
    return `${r.rows[0].prefix}${String(r.rows[0].n).padStart(5, '0')}`;
  }

  /** One lock per customer serialises everything that moves their balance: issuing, paying, crediting, cancelling. */
  private async lockContact(tx: Tx, contactId: string, need: 'customer' | 'any' = 'customer') {
    const c = (await tx.query(`SELECT * FROM contacts WHERE id=$1 FOR UPDATE`, [contactId]))
      .rows[0];
    if (!c) throw fail('CONTACT_NOT_FOUND', 404, 'Contact not found');
    if (need === 'customer' && !c.is_customer)
      throw fail('NOT_A_CUSTOMER', 422, 'This contact is not a customer');
    return c;
  }

  private async branch(tx: Tx, branchId?: string): Promise<string | null> {
    const ctx = currentContext();
    if (branchId) {
      const ok = (await tx.query(`SELECT 1 FROM branches WHERE id=$1 AND is_active`, [branchId]))
        .rowCount;
      if (!ok) throw fail('BRANCH_NOT_FOUND', 422, 'Branch not found');
    }
    const id =
      branchId ??
      (ctx && ctx.branchScope !== 'all' && ctx.branchScope.length > 0
        ? ctx.branchScope[0]
        : ((await tx.query(`SELECT id FROM branches WHERE is_default`)).rows[0]?.id ?? null));
    if (id && ctx && ctx.branchScope !== 'all' && !ctx.branchScope.includes(id))
      throw fail('BRANCH_FORBIDDEN', 403, 'You do not work in that branch');
    return id;
  }

  /** The sales person must be someone in the company, and the location one of this customer's own. */
  private async checkSaleDetails(
    tx: Tx,
    contactId: string,
    i: { salesPersonId?: string | null; locationId?: string | null },
  ) {
    if (i.salesPersonId) {
      const ok = await tx.query(
        `SELECT 1 FROM tenant_users WHERE user_id=$1 AND status='active' AND deactivated_at IS NULL`,
        [i.salesPersonId],
      );
      if (!ok.rowCount)
        throw fail('SALES_PERSON_NOT_FOUND', 422, 'That sales person is not on your team');
    }
    if (i.locationId) {
      const ok = await tx.query(
        `SELECT 1 FROM contact_locations WHERE id=$1 AND contact_id=$2 AND is_active`,
        [i.locationId, contactId],
      );
      if (!ok.rowCount)
        throw fail('LOCATION_NOT_FOUND', 422, 'That location does not belong to this customer');
    }
  }

  private async settledOf(tx: Tx, invoiceId: string): Promise<bigint> {
    return BigInt(
      (
        await tx.query(`SELECT COALESCE(SUM(amount),0) AS s FROM allocations WHERE invoice_id=$1`, [
          invoiceId,
        ])
      ).rows[0].s,
    );
  }

  /** Applies money to invoices. Callers hold the customer lock, so what is outstanding cannot change underneath. */
  private async allocate(
    tx: Tx,
    a: MoneyActor,
    contactId: string,
    sourceType: 'receipt' | 'credit_note',
    sourceId: string,
    parts: Array<{ invoiceId: string; amount: bigint }>,
  ) {
    for (const p of [...parts].sort((x, y) => (x.invoiceId < y.invoiceId ? -1 : 1))) {
      const inv = (
        await tx.query(
          `SELECT id, total, status, contact_id, number FROM sales_invoices WHERE id=$1 FOR UPDATE`,
          [p.invoiceId],
        )
      ).rows[0];
      if (!inv || inv.contact_id !== contactId)
        throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found for this customer');
      if (inv.status !== 'issued')
        throw fail(
          'INVOICE_NOT_PAYABLE',
          409,
          `${inv.number ?? 'This invoice'} is not open for payment`,
        );
      const outstanding = BigInt(inv.total) - (await this.settledOf(tx, inv.id));
      if (p.amount <= 0n) throw fail('INVALID_AMOUNT', 422, 'Amounts must be above zero');
      if (p.amount > outstanding)
        throw fail(
          'OVER_ALLOCATION',
          409,
          `${inv.number} has only ${outstanding} kobo outstanding`,
        );
      await tx.query(
        `INSERT INTO allocations (id, tenant_id, invoice_id, contact_id, source_type, source_id, amount, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          randomUUID(),
          a.tenantId,
          inv.id,
          contactId,
          sourceType,
          sourceId,
          p.amount.toString(),
          a.userId,
        ],
      );
    }
  }

  // ---------------------------------------------------------------- invoices

  private async dueDate(c: { payment_terms_days: number }, issue: string, due?: string) {
    const d =
      due ??
      new Date(Date.parse(issue) + c.payment_terms_days * 86_400_000).toISOString().slice(0, 10);
    if (d < issue)
      throw fail('INVALID_DUE_DATE', 422, 'The due date cannot be before the issue date');
    return d;
  }

  async createDraft(a: Actor, i: z.infer<typeof invoiceSchema>) {
    return this.db.forTenant(a.tenantId, (tx) => this.createDraftIn(tx, a, i));
  }

  /** The same work inside a transaction the caller already holds, so it can be combined with other steps atomically. */
  async createDraftIn(
    tx: Tx,
    a: Actor,
    i: z.infer<typeof invoiceSchema>,
    opts: { skipApproval?: boolean } = {},
  ) {
    const c = await this.lockContact(tx, i.contactId);
    if (!c.is_active) throw fail('CONTACT_INACTIVE', 422, 'This customer is inactive');
    const lines = buildLines(i.lines);
    await this.checkRevenueAccounts(tx, lines);
    const t = documentTotals(lines);
    if (t.total <= 0n) throw fail('ZERO_INVOICE', 422, 'An invoice must be for more than zero');
    const due = await this.dueDate(c, i.issueDate, i.dueDate);
    const branchId = await this.branch(tx, i.branchId);
    await this.checkSaleDetails(tx, i.contactId, i);
    const id = randomUUID();
    await tx.query(
      `INSERT INTO sales_invoices (id, tenant_id, contact_id, branch_id, project_id, issue_date, due_date, gross_total, discount_total, net_total, vat_total, total, notes, created_by, sales_person_id, location_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        id,
        a.tenantId,
        i.contactId,
        branchId,
        i.projectId ?? null,
        i.issueDate,
        due,
        t.gross.toString(),
        t.discount.toString(),
        t.net.toString(),
        t.vat.toString(),
        t.total.toString(),
        i.notes ?? null,
        a.userId,
        i.salesPersonId ?? null,
        i.locationId ?? null,
      ],
    );
    await this.writeLines(tx, a.tenantId, id, lines);
    // When the company has approval on, the invoice is tracked from the start: draft, then submitted, then approved and issued.
    if (!opts.skipApproval && (await this.wf.isEnabled(tx, 'sales_invoice'))) {
      const w = await this.wf.create(tx, a, {
        docType: 'sales_invoice',
        docId: id,
        title: `Invoice for ${c.name}`,
        amount: t.total,
        currency: 'NGN',
        branchId,
      });
      await tx.query(`UPDATE sales_invoices SET workflow_id=$2 WHERE id=$1`, [id, w.id]);
    }
    await this.audit.record(tx, {
      module: 'accounting',
      action: 'invoice_drafted',
      category: 'financial',
      entityType: 'sales_invoice',
      entityId: id,
      summary: `Draft invoice for ${c.name}`,
      changes: { total: { from: null, to: t.total.toString() } },
    });
    return this.getIn(tx, id);
  }

  /** Every income account named on a line must be live, an income account, and one that can be posted to (not a heading). */
  private async checkRevenueAccounts(tx: Tx, lines: ReturnType<typeof buildLines>) {
    const ids = [...new Set(lines.map((l) => l.revenueAccountId).filter((x): x is string => !!x))];
    if (!ids.length) return;
    const ok = new Set(
      (
        await tx.query(
          `SELECT id FROM accounts WHERE id = ANY($1::uuid[]) AND type = 'income' AND is_active AND NOT COALESCE((flags->>'header')::boolean, false)`,
          [ids],
        )
      ).rows.map((r) => r.id as string),
    );
    for (const l of lines)
      if (l.revenueAccountId && !ok.has(l.revenueAccountId))
        throw fail(
          'INVALID_REVENUE_ACCOUNT',
          422,
          `Line ${l.lineNo}: choose an active income account that can be posted to`,
        );
  }

  /** How an invoice's net amount splits over its income accounts, as ledger codes (a missing code is the default account). */
  private async revenueSplit(tx: Tx, invoiceId: string) {
    const r = await tx.query(
      `SELECT a.code, SUM(l.net) AS net FROM sales_invoice_lines l LEFT JOIN accounts a ON a.id = l.revenue_account_id AND a.tenant_id = l.tenant_id
        WHERE l.invoice_id=$1 GROUP BY a.code ORDER BY a.code NULLS FIRST`,
      [invoiceId],
    );
    return r.rows.map((x) => ({
      accountCode: (x.code as string | null) ?? undefined,
      net: BigInt(x.net),
    }));
  }

  private async writeLines(
    tx: Tx,
    tenantId: string,
    invoiceId: string,
    lines: ReturnType<typeof buildLines>,
  ) {
    for (const l of lines) {
      await tx.query(
        `INSERT INTO sales_invoice_lines (id, tenant_id, invoice_id, line_no, description, quantity_milli, unit_price, discount_bp, tax_rate_bp, gross, discount, net, vat, total, item_id, unit_cost, revenue_account_id)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, it.id, it.cost_price, $16::uuid
           FROM (SELECT 1) x LEFT JOIN items it ON it.tenant_id = $2
            AND (($15::uuid IS NOT NULL AND it.id = $15::uuid) OR ($15::uuid IS NULL AND it.is_active AND lower(btrim(it.name)) = lower(btrim($5::text))))`,
        [
          randomUUID(),
          tenantId,
          invoiceId,
          l.lineNo,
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
          l.revenueAccountId ?? null,
        ],
      );
    }
  }

  async updateDraft(a: Actor, id: string, i: z.infer<typeof invoiceSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM sales_invoices WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!cur) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
      if (cur.status !== 'draft')
        throw fail(
          'NOT_A_DRAFT',
          409,
          'Only a draft can be edited. Issue a credit note to correct an issued invoice',
        );
      if (cur.workflow_id) await this.wf.assertWithAuthor(tx, cur.workflow_id, 'invoice', 'edited');
      const c = await this.lockContact(tx, i.contactId);
      const lines = buildLines(i.lines);
      await this.checkRevenueAccounts(tx, lines);
      const t = documentTotals(lines);
      if (t.total <= 0n) throw fail('ZERO_INVOICE', 422, 'An invoice must be for more than zero');
      const due = await this.dueDate(c, i.issueDate, i.dueDate);
      const branchId = await this.branch(tx, i.branchId ?? cur.branch_id ?? undefined);
      // the customer may have changed: a location kept from before must still be theirs
      const next = {
        salesPersonId: i.salesPersonId !== undefined ? i.salesPersonId : cur.sales_person_id,
        locationId:
          i.locationId !== undefined
            ? i.locationId
            : i.contactId === cur.contact_id
              ? cur.location_id
              : null,
        projectId: i.projectId !== undefined ? i.projectId : cur.project_id,
      };
      await this.checkSaleDetails(tx, i.contactId, next);
      await tx.query(`DELETE FROM sales_invoice_lines WHERE invoice_id=$1`, [id]);
      await this.writeLines(tx, a.tenantId, id, lines);
      await tx.query(
        `UPDATE sales_invoices SET contact_id=$2, branch_id=$3, issue_date=$4, due_date=$5, gross_total=$6, discount_total=$7, net_total=$8, vat_total=$9, total=$10, notes=$11, version=version+1, updated_at=$12,
                sales_person_id=$13, location_id=$14, project_id=$15 WHERE id=$1`,
        [
          id,
          i.contactId,
          branchId,
          i.issueDate,
          due,
          t.gross.toString(),
          t.discount.toString(),
          t.net.toString(),
          t.vat.toString(),
          t.total.toString(),
          i.notes ?? null,
          this.clock.now().toISOString(),
          next.salesPersonId ?? null,
          next.locationId ?? null,
          next.projectId ?? null,
        ],
      );
      if (cur.workflow_id)
        await tx.query(`UPDATE workflow_instances SET title=$2, amount=$3 WHERE id=$1`, [
          cur.workflow_id,
          `Invoice for ${c.name}`,
          t.total.toString(),
        ]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'invoice_edited',
        category: 'financial',
        entityType: 'sales_invoice',
        entityId: id,
        summary: 'Draft invoice edited',
        changes: { total: { from: String(cur.total), to: t.total.toString() } },
      });
      return this.getIn(tx, id);
    });
  }

  async deleteDraft(a: Actor, id: string) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (
        await tx.query(`SELECT status, workflow_id FROM sales_invoices WHERE id=$1 FOR UPDATE`, [
          id,
        ])
      ).rows[0];
      if (!cur) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
      if (cur.status !== 'draft')
        throw fail(
          'NOT_A_DRAFT',
          409,
          'Only a draft can be deleted. Cancel an issued invoice instead',
        );
      if (cur.workflow_id) {
        await this.wf.assertWithAuthor(tx, cur.workflow_id, 'invoice', 'deleted', [
          'draft',
          'changes_requested',
          'rejected',
          'cancelled',
        ]);
        // The request goes with it: nobody should be asked to approve a document that no longer exists.
        const open = (
          await tx.query(`SELECT state FROM workflow_instances WHERE id=$1`, [cur.workflow_id])
        ).rows[0];
        if (open && open.state !== 'cancelled')
          await this.wf.transitionSystem(
            tx,
            a.tenantId,
            cur.workflow_id,
            'cancel',
            'Draft deleted',
          );
      }
      await tx.query(`DELETE FROM sales_invoices WHERE id=$1`, [id]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'invoice_draft_deleted',
        category: 'financial',
        entityType: 'sales_invoice',
        entityId: id,
        summary: 'Draft invoice deleted',
      });
    });
  }

  /** Takes the number and posts to the ledger, in one transaction: either both happen or neither (ACC-043). */
  async issue(a: Actor, id: string) {
    return this.db.forTenant(a.tenantId, (tx) => this.issueIn(tx, a, id));
  }

  /** The same work inside a transaction the caller already holds, so it can be combined with other steps atomically. */
  async issueIn(tx: Tx, a: Actor, id: string, opts: { skipCreditLimit?: boolean } = {}) {
    const pre = (await tx.query(`SELECT contact_id FROM sales_invoices WHERE id=$1`, [id])).rows[0];
    if (!pre) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
    const c = await this.lockContact(tx, pre.contact_id);
    const inv = (
      await tx.query(
        `SELECT *, issue_date::text AS issue_d FROM sales_invoices WHERE id=$1 FOR UPDATE`,
        [id],
      )
    ).rows[0];
    if (inv.status !== 'draft') throw fail('ALREADY_ISSUED', 409, 'This invoice is already issued');
    if (inv.workflow_id) {
      // An invoice that goes through approval is issued by its approval, never by hand while it is still unapproved.
      const w = (
        await tx.query(`SELECT state FROM workflow_instances WHERE id=$1 FOR UPDATE`, [
          inv.workflow_id,
        ])
      ).rows[0];
      if (w?.state !== 'approved')
        throw fail(
          'APPROVAL_REQUIRED',
          409,
          w?.state === 'pending_approval'
            ? 'This invoice is waiting for approval. It is issued as soon as it is approved'
            : 'This invoice must be submitted for approval and approved before it is issued',
        );
    }
    const t = {
      gross: BigInt(inv.gross_total),
      discount: BigInt(inv.discount_total),
      net: BigInt(inv.net_total),
      vat: BigInt(inv.vat_total),
      total: BigInt(inv.total),
    };
    if (c.credit_limit !== null && !opts.skipCreditLimit) {
      const owed = await receivableBalance(tx, c.id);
      if (owed + t.total > BigInt(c.credit_limit))
        throw fail(
          'CREDIT_LIMIT_EXCEEDED',
          409,
          `${c.name} would owe more than the credit limit of ${c.credit_limit} kobo`,
        );
    }
    // The goods leave stock with the invoice first (blocking negative stock before consuming an invoice number),
    // returning the exact weighted-average COGS for tracked stock items so the ledger matches stock_balances to the kobo.
    const trackedCogs = await this.stock.forInvoice(
      tx,
      a.tenantId,
      a.userId,
      id,
      inv.issue_d,
      inv.warehouse_id ?? undefined,
    );
    // A branch with its own prefix numbers its invoices on its own (IKJ-00001); the rest share the company's sequence. The
    // counter belongs to the prefix, not the branch, so a prefix handed to another branch carries on and never repeats a number.
    const own = inv.branch_id
      ? ((await tx.query(`SELECT invoice_prefix FROM branches WHERE id=$1`, [inv.branch_id]))
          .rows[0]?.invoice_prefix as string | null | undefined)
      : null;
    const number = own
      ? await this.nextNumber(tx, a.tenantId, 'sales_invoice', `${own}-`, `prefix:${own}`)
      : await this.nextNumber(tx, a.tenantId, 'sales_invoice', 'INV-');
    // Any non-tracked items that still carry a static cost_price add their line cost alongside weighted-average stock COGS.
    const untrackedCost = BigInt(
      (
        await tx.query(
          `SELECT COALESCE(SUM(ROUND(l.unit_cost::numeric * l.quantity_milli / 1000)), 0) AS c
             FROM sales_invoice_lines l
             LEFT JOIN items i ON i.id = l.item_id
            WHERE l.invoice_id=$1 AND l.unit_cost IS NOT NULL AND NOT COALESCE(i.track_stock, false)`,
          [id],
        )
      ).rows[0].c,
    );
    const cost = trackedCogs + untrackedCost;
    const entry = await this.posting.post(tx, a.tenantId, {
      entryDate: inv.issue_d,
      sourceType: 'sales_invoice',
      sourceId: id,
      branchId: inv.branch_id ?? undefined,
      currency: inv.currency,
      memo: `Invoice ${number} to ${c.name}`,
      postedBy: a.userId,
      lines: invoiceLines(
        t,
        c.id,
        inv.branch_id ?? undefined,
        cost,
        await this.revenueSplit(tx, id),
      ),
    });
    await tx.query(
      `UPDATE sales_invoices SET status='issued', number=$2, entry_id=$3, issued_at=$4, issued_by=$5, version=version+1, updated_at=$4 WHERE id=$1`,
      [id, number, entry.id, this.clock.now().toISOString(), a.userId],
    );
    if (inv.workflow_id) await this.wf.transitionSystem(tx, a.tenantId, inv.workflow_id, 'issue');
    await this.audit.record(tx, {
      module: 'accounting',
      action: 'invoice_issued',
      category: 'financial',
      entityType: 'sales_invoice',
      entityId: id,
      summary: `Invoice ${number} issued to ${c.name}`,
      changes: {
        total: { from: null, to: t.total.toString() },
        number: { from: null, to: number },
      },
    });
    return this.getIn(tx, id);
  }

  /** An issued invoice is never edited or deleted. Cancelling reverses its entry, and is refused once any money is applied to it. */
  async cancel(a: Actor, id: string, reason: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const pre = (await tx.query(`SELECT contact_id FROM sales_invoices WHERE id=$1`, [id]))
        .rows[0];
      if (!pre) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
      await this.lockContact(tx, pre.contact_id, 'any');
      const inv = (await tx.query(`SELECT * FROM sales_invoices WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (inv.status === 'cancelled')
        throw fail('ALREADY_CANCELLED', 409, 'This invoice is already cancelled');
      if (inv.status !== 'issued')
        throw fail('NOT_ISSUED', 409, 'A draft is deleted, not cancelled');
      if ((await this.settledOf(tx, id)) > 0n)
        throw fail(
          'HAS_PAYMENTS',
          409,
          'A payment or credit has been applied to this invoice. Issue a credit note instead',
        );
      if (
        (await tx.query(`SELECT 1 FROM credit_notes WHERE invoice_id=$1 AND status='issued'`, [id]))
          .rowCount
      )
        throw fail('HAS_CREDIT_NOTES', 409, 'A credit note has been issued against this invoice');
      await this.posting.reverse(tx, a.tenantId, inv.entry_id, {
        entryDate: this.today(),
        memo: `Cancellation of ${inv.number}: ${reason}`,
        postedBy: a.userId,
      });
      await tx.query(
        `UPDATE sales_invoices SET status='cancelled', cancelled_at=$2, cancel_reason=$3, version=version+1, updated_at=$2 WHERE id=$1`,
        [id, this.clock.now().toISOString(), reason],
      );
      await this.stock.reverseDocument(tx, a.tenantId, a.userId, 'sales_invoice', id, this.today());
      if (inv.workflow_id)
        await this.wf.transitionSystem(tx, a.tenantId, inv.workflow_id, 'void', reason);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'invoice_cancelled',
        category: 'financial',
        entityType: 'sales_invoice',
        entityId: id,
        summary: `Invoice ${inv.number} cancelled: ${reason}`,
      });
      return this.getIn(tx, id);
    });
  }

  private async getIn(tx: Tx, id: string) {
    const i = (
      await tx.query(
        `SELECT i.*, i.issue_date::text AS issue_d, i.due_date::text AS due_d, c.name AS contact_name,
                c.phone AS contact_phone, c.email AS contact_email,
                w.state AS wf_state, w.approvals AS wf_approvals, w.required_approvals AS wf_required,
                sp.name AS sales_person_name, loc.label AS location_label, loc.address AS location_address,
                loc.phone AS location_phone, loc.contact_person AS location_person,
                b.code AS branch_code, b.name AS branch_name, p.code AS project_code, p.name AS project_name
           FROM sales_invoices i JOIN contacts c ON c.id = i.contact_id AND c.tenant_id = i.tenant_id
           LEFT JOIN workflow_instances w ON w.id = i.workflow_id AND w.tenant_id = i.tenant_id
           LEFT JOIN users sp ON sp.id = i.sales_person_id
           LEFT JOIN contact_locations loc ON loc.id = i.location_id
           LEFT JOIN branches b ON b.id = i.branch_id
           LEFT JOIN projects p ON p.id = i.project_id
          WHERE i.id=$1`,
        [id],
      )
    ).rows[0];
    if (!i) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
    const lines = (
      await tx.query(`SELECT * FROM sales_invoice_lines WHERE invoice_id=$1 ORDER BY line_no`, [id])
    ).rows;
    const allocs = (
      await tx.query(
        `SELECT source_type, source_id, amount, created_at FROM allocations WHERE invoice_id=$1 ORDER BY created_at, id`,
        [id],
      )
    ).rows;
    const ar = (
      await tx.query(
        `SELECT a.code, a.name FROM account_mappings m JOIN accounts a ON a.id = m.account_id AND a.tenant_id = m.tenant_id WHERE m.key = 'AR_CONTROL'`,
      )
    ).rows[0];
    const settled = allocs.reduce((s, x) => s + BigInt(x.amount), 0n);
    const total = BigInt(i.total);
    return {
      id: i.id,
      number: i.number,
      status: invoiceStatus({
        issued: i.status === 'issued',
        cancelled: i.status === 'cancelled',
        total,
        settled,
        dueDate: i.due_d,
        today: this.today(),
      }),
      contact: {
        id: i.contact_id,
        name: i.contact_name,
        phone: (i.contact_phone as string | null) ?? null,
        email: (i.contact_email as string | null) ?? null,
      },
      /** The account the amount owed is recorded in, against this customer. Automatic. */
      receivableAccount: ar ? { code: ar.code as string, name: ar.name as string } : null,
      /** Where the invoice stands in approval, or null when it is not subject to it. */
      workflowId: (i.workflow_id as string | null) ?? null,
      approval: (i.wf_state as string | null) ?? null,
      approvalsGiven: i.wf_approvals ? (i.wf_approvals as unknown[]).length : 0,
      approvalsRequired: (i.wf_required as number | null) ?? 0,
      branchId: i.branch_id,
      branch: i.branch_id
        ? {
            id: i.branch_id as string,
            code: i.branch_code as string,
            name: i.branch_name as string,
          }
        : null,
      salesPerson: i.sales_person_id
        ? { id: i.sales_person_id as string, name: i.sales_person_name as string }
        : null,
      location: i.location_id
        ? {
            id: i.location_id as string,
            label: i.location_label as string,
            address: (i.location_address as string | null) ?? null,
            phone: (i.location_phone as string | null) ?? null,
            contactPerson: (i.location_person as string | null) ?? null,
          }
        : null,
      project: i.project_id
        ? {
            id: i.project_id as string,
            code: i.project_code as string,
            name: i.project_name as string,
          }
        : null,
      issueDate: i.issue_d,
      dueDate: i.due_d,
      currency: i.currency,
      totals: {
        gross: String(i.gross_total),
        discount: String(i.discount_total),
        net: String(i.net_total),
        vat: String(i.vat_total),
        total: String(i.total),
      },
      settled: settled.toString(),
      outstanding: (i.status === 'issued' ? total - settled : 0n).toString(),
      notes: i.notes,
      cancelReason: i.cancel_reason,
      entryId: i.entry_id,
      lines: lines.map((l) => ({
        lineNo: l.line_no,
        description: l.description,
        revenueAccountId: l.revenue_account_id ?? null,
        itemId: l.item_id ?? null,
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
      version: i.version,
    };
  }
  get(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.getIn(tx, id));
  }

  async list(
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
        `SELECT i.id, i.number, i.contact_id, c.name AS contact_name, i.issue_date::text AS issue_d, i.due_date::text AS due_d, i.total, i.status AS stored,
                ${OUTSTANDING} AS outstanding, ${status} AS status, w.state AS approval
           FROM sales_invoices i JOIN contacts c ON c.id = i.contact_id AND c.tenant_id = i.tenant_id
           LEFT JOIN workflow_instances w ON w.id = i.workflow_id AND w.tenant_id = i.tenant_id
          WHERE ($1::text IS NULL OR ${status} = $1) AND ($2::uuid IS NULL OR i.contact_id = $2)
            AND ($3::date IS NULL OR i.issue_date >= $3) AND ($4::date IS NULL OR i.issue_date <= $4)
            AND ($8::text IS NULL OR i.number ILIKE $8 OR c.name ILIKE $8)
          ORDER BY i.issue_date DESC, i.created_at DESC, i.id LIMIT $5 OFFSET $6`,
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
        invoices: r.rows.map((x) => ({
          id: x.id,
          number: x.number,
          status: x.status,
          approval: x.approval ?? null,
          contact: { id: x.contact_id, name: x.contact_name },
          issueDate: x.issue_d,
          dueDate: x.due_d,
          total: String(x.total),
          outstanding: x.stored === 'issued' ? String(x.outstanding) : '0',
        })),
      };
    });
  }

  // ---------------------------------------------------------------- receipts

  /** Records money received. Posts cash or bank against the customer's receivable, and applies it to invoices (ACC-080, ACC-081). */
  async receipt(a: Actor, i: z.infer<typeof receiptSchema>, idempotencyKey?: string) {
    return retryOnKeyRace(idempotencyKey, () =>
      this.db.forTenant(a.tenantId, (tx) => this.receiptWithin(tx, a, i, idempotencyKey)),
    );
  }

  /** The same work inside a transaction the caller already holds, so it can be combined with other steps atomically. */
  async receiptWithin(
    tx: Tx,
    a: MoneyActor,
    i: z.infer<typeof receiptSchema>,
    idempotencyKey?: string,
  ) {
    if (idempotencyKey) {
      const again = (
        await tx.query(`SELECT id FROM receipts WHERE idempotency_key=$1`, [idempotencyKey])
      ).rows[0];
      if (again) return this.receiptIn(tx, again.id);
    }
    const c = await this.lockContact(tx, i.contactId, 'any');
    const amount = BigInt(i.amount);
    if (amount <= 0n) throw fail('INVALID_AMOUNT', 422, 'The amount must be above zero');
    const branchId = await this.branch(tx, i.branchId);
    if (
      i.salesPersonId &&
      !(
        await tx.query(
          `SELECT 1 FROM tenant_users WHERE user_id=$1 AND tenant_id=$2 AND status='active'`,
          [i.salesPersonId, a.tenantId],
        )
      ).rowCount
    )
      throw fail('SALES_PERSON_NOT_FOUND', 422, 'That sales person is not on your team');
    const id = randomUUID();
    const number = await this.nextNumber(tx, a.tenantId, 'receipt', 'RCT-');
    const entry = await this.posting.post(tx, a.tenantId, {
      entryDate: i.receivedDate,
      sourceType: 'receipt',
      sourceId: id,
      branchId: branchId ?? undefined,
      currency: 'NGN',
      memo: `Receipt ${number} from ${c.name}`,
      postedBy: a.userId ?? undefined,
      lines: receiptLines(
        amount,
        i.method as Method,
        c.id,
        branchId ?? undefined,
        await bankCodeFor(tx, i.method, i.bankAccountId),
      ),
    });
    await tx.query(
      `INSERT INTO receipts (id, tenant_id, number, contact_id, branch_id, received_date, method, amount, reference, notes, entry_id, idempotency_key, created_by, bank_account_id, sales_person_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        id,
        a.tenantId,
        number,
        c.id,
        branchId,
        i.receivedDate,
        i.method,
        amount.toString(),
        i.reference ?? null,
        i.notes ?? null,
        entry.id,
        idempotencyKey ?? null,
        a.userId,
        i.method === 'cash' ? null : (i.bankAccountId ?? null),
        i.salesPersonId ?? null,
      ],
    );
    let parts: Array<{ invoiceId: string; amount: bigint }>;
    if (i.allocations) {
      parts = i.allocations.map((p) => ({ invoiceId: p.invoiceId, amount: BigInt(p.amount) }));
      if (new Set(parts.map((p) => p.invoiceId)).size !== parts.length)
        throw fail('DUPLICATE_ALLOCATION', 422, 'An invoice appears twice');
      if (parts.reduce((s, p) => s + p.amount, 0n) > amount)
        throw fail('OVER_ALLOCATION', 422, 'More is allocated than was received');
    } else {
      const owing = (
        await tx.query(
          `SELECT i.id, i.due_date::text AS due, ${OUTSTANDING} AS outstanding FROM sales_invoices i WHERE i.contact_id=$1 AND i.status='issued' ORDER BY i.id FOR UPDATE`,
          [c.id],
        )
      ).rows;
      parts = autoAllocate(
        amount,
        owing.map((o) => ({ id: o.id, due: o.due, outstanding: BigInt(o.outstanding) })),
      ).allocations.map((x) => ({ invoiceId: x.id, amount: x.amount }));
    }
    await this.allocate(tx, a, c.id, 'receipt', id, parts);
    await this.audit.record(tx, {
      module: 'accounting',
      action: 'receipt_recorded',
      category: 'financial',
      entityType: 'receipt',
      entityId: id,
      summary: `Receipt ${number} from ${c.name}`,
      changes: {
        amount: { from: null, to: amount.toString() },
        method: { from: null, to: i.method },
      },
    });
    return this.receiptIn(tx, id);
  }

  private async receiptIn(tx: Tx, id: string) {
    const r = (
      await tx.query(
        `SELECT r.*, r.received_date::text AS d, c.name AS contact_name, c.phone AS contact_phone, c.email AS contact_email, ba.id AS bank_id, ba.name AS bank_name, su.name AS sales_person_name FROM receipts r LEFT JOIN users su ON su.id = r.sales_person_id JOIN contacts c ON c.id=r.contact_id AND c.tenant_id=r.tenant_id LEFT JOIN bank_accounts ba ON ba.tenant_id=r.tenant_id AND r.method <> 'cash' AND ((r.bank_account_id IS NOT NULL AND ba.id = r.bank_account_id) OR (r.bank_account_id IS NULL AND ba.is_default)) WHERE r.id=$1`,
        [id],
      )
    ).rows[0];
    if (!r) throw fail('RECEIPT_NOT_FOUND', 404, 'Receipt not found');
    const al = (
      await tx.query(
        `SELECT a.invoice_id, a.amount, i.number FROM allocations a JOIN sales_invoices i ON i.id=a.invoice_id WHERE a.source_type='receipt' AND a.source_id=$1 ORDER BY a.created_at, a.id`,
        [id],
      )
    ).rows;
    const applied = al.reduce((s, x) => s + BigInt(x.amount), 0n);
    return {
      id: r.id,
      number: r.number,
      contact: {
        id: r.contact_id,
        name: r.contact_name,
        phone: (r.contact_phone as string | null) ?? null,
        email: (r.contact_email as string | null) ?? null,
      },
      branchId: (r.branch_id as string | null) ?? null,
      date: r.d,
      method: r.method,
      /** The bank account the money went into (the main one when none was named); null for cash. */
      bank: r.bank_id ? { id: r.bank_id as string, name: r.bank_name as string } : null,
      /** Who made the sale, when someone was named. Printed on the receipt. */
      salesPerson: r.sales_person_id
        ? { id: r.sales_person_id as string, name: r.sales_person_name as string }
        : null,
      amount: String(r.amount),
      reference: r.reference,
      allocations: al.map((x) => ({
        invoiceId: x.invoice_id,
        invoice: x.number,
        amount: String(x.amount),
      })),
      unallocated: (BigInt(r.amount) - applied).toString(),
      entryId: r.entry_id,
    };
  }
  getReceipt(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.receiptIn(tx, id));
  }
  async listReceipts(
    tenantId: string,
    q: { contactId?: string; search?: string; limit?: number; offset?: number },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT r.id, r.number, r.received_date::text AS d, r.method, r.amount, r.contact_id, c.name AS contact_name, ba.name AS bank_name,
                r.amount - COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.source_type='receipt' AND a.source_id=r.id),0) AS unallocated
           FROM receipts r JOIN contacts c ON c.id=r.contact_id AND c.tenant_id=r.tenant_id LEFT JOIN bank_accounts ba ON ba.tenant_id=r.tenant_id AND r.method <> 'cash' AND ((r.bank_account_id IS NOT NULL AND ba.id = r.bank_account_id) OR (r.bank_account_id IS NULL AND ba.is_default)) WHERE ($1::uuid IS NULL OR r.contact_id=$1) AND ($4::text IS NULL OR r.number ILIKE $4 OR c.name ILIKE $4) ORDER BY r.received_date DESC, r.created_at DESC LIMIT $2 OFFSET $3`,
        [q.contactId ?? null, Math.min(q.limit ?? 50, 200), q.offset ?? 0, likePattern(q.search)],
      );
      return {
        receipts: r.rows.map((x) => ({
          id: x.id,
          number: x.number,
          date: x.d,
          method: x.method,
          bank: (x.bank_name as string | null) ?? null,
          amount: String(x.amount),
          unallocated: String(x.unallocated),
          contact: { id: x.contact_id, name: x.contact_name },
        })),
      };
    });
  }

  /** Applies a receipt's (or credit note's) leftover to invoices raised later: customer credit used up (ACC-081). */
  async applyCredit(
    a: Actor,
    sourceType: 'receipt' | 'credit_note',
    sourceId: string,
    allocations: z.infer<typeof allocationsSchema>,
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const src = (
        await tx.query(
          sourceType === 'receipt'
            ? `SELECT contact_id, amount FROM receipts WHERE id=$1`
            : `SELECT contact_id, total AS amount FROM credit_notes WHERE id=$1 AND status='issued'`,
          [sourceId],
        )
      ).rows[0];
      if (!src) throw fail('SOURCE_NOT_FOUND', 404, 'Nothing to apply was found');
      await this.lockContact(tx, src.contact_id, 'any');
      const used = BigInt(
        (
          await tx.query(
            `SELECT COALESCE(SUM(amount),0) AS s FROM allocations WHERE source_type=$1 AND source_id=$2`,
            [sourceType, sourceId],
          )
        ).rows[0].s,
      );
      const parts = allocations.map((p) => ({ invoiceId: p.invoiceId, amount: BigInt(p.amount) }));
      if (new Set(parts.map((p) => p.invoiceId)).size !== parts.length)
        throw fail('DUPLICATE_ALLOCATION', 422, 'An invoice appears twice');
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
        action: 'credit_applied',
        category: 'financial',
        entityType: sourceType,
        entityId: sourceId,
        summary: 'Customer credit applied to invoices',
        changes: { amount: { from: null, to: want.toString() } },
      });
      return sourceType === 'receipt'
        ? this.receiptIn(tx, sourceId)
        : this.creditNoteIn(tx, sourceId);
    });
  }

  // ------------------------------------------------------------ credit notes

  async createCreditNote(a: Actor, i: z.infer<typeof creditNoteSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const inv = (
        await tx.query(
          `SELECT id, contact_id, status, total, number FROM sales_invoices WHERE id=$1`,
          [i.invoiceId],
        )
      ).rows[0];
      if (!inv) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
      if (inv.status !== 'issued')
        throw fail('INVOICE_NOT_ISSUED', 409, 'Only an issued invoice can be credited');
      const lines = buildLines(i.lines);
      const t = documentTotals(lines);
      if (t.total <= 0n) throw fail('ZERO_CREDIT', 422, 'A credit note must be for more than zero');
      await this.assertCreditable(tx, inv, t.total);
      const id = randomUUID();
      const stored = lines.map((l, k) => ({
        lineNo: l.lineNo,
        description: l.description,
        itemId: l.itemId,
        returned: i.lines[k]!.returned === true,
        quantityMilli: l.quantityMilli.toString(),
        unitPrice: l.unitPrice.toString(),
        discountBp: l.discountBp,
        taxRateBp: l.taxRateBp,
        net: l.net.toString(),
        vat: l.vat.toString(),
        total: l.total.toString(),
      }));
      await tx.query(
        `INSERT INTO credit_notes (id, tenant_id, invoice_id, contact_id, issue_date, reason, lines, net_total, vat_total, total, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          id,
          a.tenantId,
          inv.id,
          inv.contact_id,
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
        action: 'credit_note_drafted',
        category: 'financial',
        entityType: 'credit_note',
        entityId: id,
        summary: `Draft credit note against ${inv.number}`,
        changes: { total: { from: null, to: t.total.toString() } },
      });
      return this.creditNoteIn(tx, id);
    });
  }

  private async assertCreditable(
    tx: Tx,
    inv: { id: string; total: string | bigint; number: string },
    amount: bigint,
  ) {
    const done = BigInt(
      (
        await tx.query(
          `SELECT COALESCE(SUM(total),0) AS s FROM credit_notes WHERE invoice_id=$1 AND status='issued'`,
          [inv.id],
        )
      ).rows[0].s,
    );
    if (done + amount > BigInt(inv.total))
      throw fail(
        'CREDIT_EXCEEDS_INVOICE',
        409,
        `Credit notes against ${inv.number} cannot add up to more than the invoice (${inv.total} kobo, ${done} already credited)`,
      );
  }

  async issueCreditNote(a: Actor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const pre = (await tx.query(`SELECT contact_id FROM credit_notes WHERE id=$1`, [id])).rows[0];
      if (!pre) throw fail('CREDIT_NOTE_NOT_FOUND', 404, 'Credit note not found');
      const c = await this.lockContact(tx, pre.contact_id, 'any');
      const cn = (
        await tx.query(`SELECT *, issue_date::text AS d FROM credit_notes WHERE id=$1 FOR UPDATE`, [
          id,
        ])
      ).rows[0];
      if (cn.status !== 'draft')
        throw fail('ALREADY_ISSUED', 409, 'This credit note is already issued');
      const inv = (
        await tx.query(
          `SELECT id, total, number, status, branch_id FROM sales_invoices WHERE id=$1 FOR UPDATE`,
          [cn.invoice_id],
        )
      ).rows[0];
      if (inv.status !== 'issued')
        throw fail('INVOICE_NOT_ISSUED', 409, 'The invoice is no longer open');
      const t = {
        gross: 0n,
        discount: 0n,
        net: BigInt(cn.net_total),
        vat: BigInt(cn.vat_total),
        total: BigInt(cn.total),
      };
      await this.assertCreditable(tx, inv, t.total);
      const number = await this.nextNumber(tx, a.tenantId, 'credit_note', 'CN-');
      const entry = await this.posting.post(tx, a.tenantId, {
        entryDate: cn.d,
        sourceType: 'credit_note',
        sourceId: id,
        branchId: inv.branch_id ?? undefined,
        currency: 'NGN',
        memo: `Credit note ${number} to ${c.name}`,
        postedBy: a.userId,
        lines: creditNoteLines(
          t,
          c.id,
          inv.branch_id ?? undefined,
          await this.revenueSplit(tx, inv.id),
        ),
      });
      await this.stock.forSalesReturn(
        tx,
        a.tenantId,
        a.userId,
        id,
        cn.lines as Array<{ itemId?: string; returned?: boolean; quantityMilli: string }>,
        cn.d,
      );
      await tx.query(
        `UPDATE credit_notes SET status='issued', number=$2, entry_id=$3, issued_by=$4, issued_at=$5 WHERE id=$1`,
        [id, number, entry.id, a.userId, this.clock.now().toISOString()],
      );
      // The credit first reduces what this invoice still owes. Whatever the invoice no longer needs stays as customer credit.
      const outstanding = BigInt(inv.total) - (await this.settledOf(tx, inv.id));
      const apply = t.total < outstanding ? t.total : outstanding;
      if (apply > 0n)
        await this.allocate(tx, a, c.id, 'credit_note', id, [{ invoiceId: inv.id, amount: apply }]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'credit_note_issued',
        category: 'financial',
        entityType: 'credit_note',
        entityId: id,
        summary: `Credit note ${number} issued against ${inv.number}`,
        changes: {
          total: { from: null, to: t.total.toString() },
          number: { from: null, to: number },
        },
      });
      return this.creditNoteIn(tx, id);
    });
  }

  async deleteCreditNote(a: Actor, id: string) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const cn = (await tx.query(`SELECT status FROM credit_notes WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!cn) throw fail('CREDIT_NOTE_NOT_FOUND', 404, 'Credit note not found');
      if (cn.status !== 'draft')
        throw fail('NOT_A_DRAFT', 409, 'An issued credit note cannot be deleted');
      await tx.query(`DELETE FROM credit_notes WHERE id=$1`, [id]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'credit_note_draft_deleted',
        category: 'financial',
        entityType: 'credit_note',
        entityId: id,
        summary: 'Draft credit note deleted',
      });
    });
  }

  private async creditNoteIn(tx: Tx, id: string) {
    const c = (
      await tx.query(
        `SELECT cn.*, cn.issue_date::text AS d, i.number AS invoice_number, ct.name AS contact_name FROM credit_notes cn JOIN sales_invoices i ON i.id=cn.invoice_id JOIN contacts ct ON ct.id=cn.contact_id AND ct.tenant_id=cn.tenant_id WHERE cn.id=$1`,
        [id],
      )
    ).rows[0];
    if (!c) throw fail('CREDIT_NOTE_NOT_FOUND', 404, 'Credit note not found');
    const used = BigInt(
      (
        await tx.query(
          `SELECT COALESCE(SUM(amount),0) AS s FROM allocations WHERE source_type='credit_note' AND source_id=$1`,
          [id],
        )
      ).rows[0].s,
    );
    return {
      id: c.id,
      number: c.number,
      status: c.status,
      invoice: { id: c.invoice_id, number: c.invoice_number },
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

  /** Receivables ageing (ACC-023). Each open invoice is bucketed by days past its due date; customer credit is shown separately,
   *  so the net total agrees with the receivable control account in the ledger. */
  async ageing(tenantId: string, asOf?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const date = asOf ?? this.today();
      const inv = (
        await tx.query(
          `SELECT i.id, i.number, i.issue_date::text AS issued, i.contact_id, c.name AS contact_name, i.due_date::text AS due,
                  i.total - COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.invoice_id=i.id AND a.created_at::date <= $1::date),0) AS outstanding
             FROM sales_invoices i JOIN contacts c ON c.id=i.contact_id AND c.tenant_id=i.tenant_id
            WHERE i.issued_at::date <= $1::date AND (i.status = 'issued' OR (i.status = 'cancelled' AND i.cancelled_at::date > $1::date))`,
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
      const byContact = new Map<string, Row>();
      const row = (id: string, name: string): Row => {
        let r = byContact.get(id);
        if (!r) {
          r = {
            contactId: id,
            name,
            buckets: Object.fromEntries(BUCKETS.map((b) => [b, 0n])),
            total: 0n,
            credit: 0n,
            docs: [],
          };
          byContact.set(id, r);
        }
        return r;
      };
      for (const x of inv) {
        const o = BigInt(x.outstanding);
        if (o <= 0n) continue;
        const r = row(x.contact_id, x.contact_name);
        const bucket = ageingBucket(x.due, date);
        r.buckets[bucket]! += o;
        r.total += o;
        r.docs.push({
          id: x.id,
          number: x.number,
          issued: x.issued,
          due: x.due,
          bucket,
          outstanding: o.toString(),
        });
      }
      // Customer credit: money received or credited that has not been applied to an invoice.
      const credit = (
        await tx.query(
          `SELECT s.contact_id, c.name, SUM(s.amount - s.applied) AS credit FROM (
              SELECT r.contact_id, r.amount, COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.source_type='receipt' AND a.source_id=r.id AND a.created_at::date <= $1::date),0) AS applied FROM receipts r WHERE r.received_date <= $1::date
              UNION ALL
              SELECT n.contact_id, n.total, COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.source_type='credit_note' AND a.source_id=n.id AND a.created_at::date <= $1::date),0) FROM credit_notes n WHERE n.status='issued' AND n.issued_at::date <= $1::date
           ) s JOIN contacts c ON c.id = s.contact_id GROUP BY s.contact_id, c.name HAVING SUM(s.amount - s.applied) <> 0`,
          [date],
        )
      ).rows;
      for (const x of credit) row(x.contact_id, x.name).credit += BigInt(x.credit);
      const rows = [...byContact.values()].sort((p, q) => p.name.localeCompare(q.name));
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
}
