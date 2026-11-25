import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { z } from 'zod';
import type { expenseSchema, reimburseExpenseSchema } from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService, type Tx } from '../db/db.service.js';
import { WorkflowService } from '../workflow/workflow.service.js';
import {
  bankCodeFor,
  costAccount,
  ensureEmployeePayable,
  fail,
  lagosDate,
  nextNumber,
  resolveBranch,
} from './shared.js';
import { type Method, requisitionLines } from './sales.logic.js';

export interface ExpenseActor {
  tenantId: string;
  userId: string;
  /** May see and decide on other people's claims. */
  seeAll: boolean;
}

const SELECT = `SELECT e.*, e.expense_date::text AS d, a.code AS cat_code, a.name AS cat_name, u.name AS claimant_name,
    w.state, w.approvals AS wf_approvals, w.required_approvals AS wf_required
  FROM expense_claims e JOIN accounts a ON a.id = e.category_id AND a.tenant_id = e.tenant_id
  JOIN users u ON u.id = e.claimant_id JOIN workflow_instances w ON w.id = e.workflow_id`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const view = (e: any) => ({
  id: e.id as string,
  number: (e.number as string | null) ?? null,
  state: e.state as string,
  claimant: { id: e.claimant_id as string, name: e.claimant_name as string },
  category: { id: e.category_id as string, code: e.cat_code as string, name: e.cat_name as string },
  amount: String(e.amount),
  date: e.d as string,
  description: e.description as string,
  merchant: (e.merchant as string | null) ?? null,
  paidBy: e.paid_by as 'company' | 'employee',
  method: e.method as string,
  bankAccountId: (e.bank_account_id as string | null) ?? null,
  branchId: (e.branch_id as string | null) ?? null,
  workflowId: e.workflow_id as string,
  entryId: (e.entry_id as string | null) ?? null,
  approvalsGiven: e.wf_approvals ? (e.wf_approvals as unknown[]).length : 0,
  approvalsRequired: Number(e.wf_required ?? 1),
  /** Approved and in the books as owed to the employee, who has not yet been paid back. */
  awaitingReimbursement: e.status === 'posted' && e.paid_by === 'employee' && !e.reimbursed_at,
  reimbursedAt: (e.reimbursed_at as Date | null) ?? null,
});

/**
 * Expense claims: a person records a cost they incurred, attaches the receipt, and submits it. Someone else approves. A claim the
 * company paid is posted when approved; one the employee paid is reimbursed afterwards, and posted when reimbursed.
 */
@Injectable()
export class ExpensesService implements OnModuleInit {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(WorkflowService) private readonly wf: WorkflowService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  onModuleInit() {
    // Approval puts the expense in the books, whoever paid: from cash or bank if the company paid, owed to the employee if they did.
    this.wf.registerApprovedHook('expense', async (tx, d) => {
      await this.postIn(tx, { tenantId: d.tenantId, userId: d.actorId ?? '' }, d.docId);
    });
    this.wf.registerGuard('expense', 'submit', async (tx, d) => {
      const n = await tx.query(
        `SELECT 1 FROM attachments WHERE entity_type='expense' AND entity_id=$1 LIMIT 1`,
        [d.docId],
      );
      if (!n.rowCount)
        throw fail(
          'DOCUMENT_REQUIRED',
          422,
          'Attach the receipt or other proof before submitting this expense',
        );
    });
  }

  private today = () => lagosDate(this.clock.now());

  private async check(tx: Tx, i: z.infer<typeof expenseSchema>) {
    if (i.expenseDate > this.today())
      throw fail('FUTURE_DATE', 422, 'An expense cannot be dated in the future');
    const cat = await costAccount(tx, i.categoryId);
    if (i.method === 'cash' && i.bankAccountId)
      throw fail('CASH_HAS_NO_BANK', 422, 'Cash does not go through a bank account');
    return cat;
  }

  async create(a: ExpenseActor, i: z.infer<typeof expenseSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.check(tx, i);
      const branchId = await resolveBranch(tx, i.branchId);
      const id = randomUUID();
      const w = await this.wf.create(tx, a, {
        docType: 'expense',
        docId: id,
        title: i.description,
        amount: BigInt(i.amount),
        branchId,
      });
      await tx.query(
        `INSERT INTO expense_claims (id, tenant_id, claimant_id, category_id, amount, expense_date, description, merchant, paid_by, method, bank_account_id, branch_id, project_id, workflow_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          id,
          a.tenantId,
          a.userId,
          i.categoryId,
          i.amount,
          i.expenseDate,
          i.description,
          i.merchant || null,
          i.paidBy,
          i.method,
          i.bankAccountId ?? null,
          branchId,
          i.projectId ?? null,
          w.id,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'expense_drafted',
        category: 'financial',
        entityType: 'expense',
        entityId: id,
        summary: `Expense drafted: ${i.description}`,
        changes: { amount: { from: null, to: i.amount } },
      });
      return this.getIn(tx, a, id);
    });
  }

  /** Only the claimant, and only while the claim is with them. */
  async update(a: ExpenseActor, id: string, i: z.infer<typeof expenseSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM expense_claims WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!cur) throw fail('EXPENSE_NOT_FOUND', 404, 'Expense not found');
      if (cur.claimant_id !== a.userId)
        throw fail('NOT_YOURS', 403, 'Only the person who made this claim can change it');
      await this.wf.assertWithAuthor(tx, cur.workflow_id, 'expense', 'edited');
      await this.check(tx, i);
      const branchId = await resolveBranch(tx, i.branchId ?? cur.branch_id ?? undefined);
      await tx.query(
        `UPDATE expense_claims SET category_id=$2, amount=$3, expense_date=$4, description=$5, merchant=$6, paid_by=$7, method=$8, bank_account_id=$9, branch_id=$10, updated_at=$11 WHERE id=$1`,
        [
          id,
          i.categoryId,
          i.amount,
          i.expenseDate,
          i.description,
          i.merchant || null,
          i.paidBy,
          i.method,
          i.bankAccountId ?? null,
          branchId,
          this.clock.now().toISOString(),
        ],
      );
      await tx.query(`UPDATE workflow_instances SET title=$2, amount=$3 WHERE id=$1`, [
        cur.workflow_id,
        i.description,
        i.amount,
      ]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'expense_edited',
        category: 'financial',
        entityType: 'expense',
        entityId: id,
        summary: `Expense edited: ${i.description}`,
        changes: { amount: { from: String(cur.amount), to: i.amount } },
      });
      return this.getIn(tx, a, id);
    });
  }

  async remove(a: ExpenseActor, id: string) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM expense_claims WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!cur) throw fail('EXPENSE_NOT_FOUND', 404, 'Expense not found');
      if (cur.claimant_id !== a.userId)
        throw fail('NOT_YOURS', 403, 'Only the person who made this claim can delete it');
      if (cur.status !== 'draft')
        throw fail('NOT_A_DRAFT', 409, 'A posted expense stays on record');
      await this.wf.assertWithAuthor(tx, cur.workflow_id, 'expense', 'deleted', [
        'draft',
        'changes_requested',
        'rejected',
        'cancelled',
      ]);
      const w = (
        await tx.query(`SELECT state FROM workflow_instances WHERE id=$1`, [cur.workflow_id])
      ).rows[0];
      if (w && w.state !== 'cancelled')
        await this.wf.transitionSystem(tx, a.tenantId, cur.workflow_id, 'cancel', 'Draft deleted');
      await tx.query(`DELETE FROM attachments WHERE entity_type='expense' AND entity_id=$1`, [id]);
      await tx.query(`DELETE FROM expense_claims WHERE id=$1`, [id]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'expense_draft_deleted',
        category: 'financial',
        entityType: 'expense',
        entityId: id,
        summary: `Expense draft deleted: ${cur.description}`,
      });
    });
  }

  /** Posts to the books: the expense up, and cash or bank down (company paid) or the employee's reimbursement owed (employee paid). */
  private async postIn(tx: Tx, a: { tenantId: string; userId: string }, id: string) {
    const e = (
      await tx.query(
        `SELECT *, expense_date::text AS d FROM expense_claims WHERE id=$1 FOR UPDATE`,
        [id],
      )
    ).rows[0];
    if (!e) throw fail('EXPENSE_NOT_FOUND', 404, 'Expense not found');
    if (e.status !== 'draft') throw fail('ALREADY_POSTED', 409, 'This expense is already posted');
    const cat = await costAccount(tx, e.category_id); // the account may have been closed since the claim was written
    const number = await nextNumber(tx, a.tenantId, 'expense', 'EXP-');
    const owed = e.paid_by === 'employee';
    if (owed) await ensureEmployeePayable(tx, a.tenantId);
    const lines = requisitionLines(
      BigInt(e.amount),
      cat.code,
      e.method as Method,
      e.branch_id ?? undefined,
      owed ? undefined : await bankCodeFor(tx, e.method, e.bank_account_id ?? undefined),
    );
    if (owed)
      lines[1] = {
        accountKey: 'EMP_PAYABLE',
        credit: BigInt(e.amount),
        branchId: e.branch_id ?? undefined,
      };
    const entry = await this.posting.post(tx, a.tenantId, {
      entryDate: e.d,
      sourceType: 'expense',
      sourceId: id,
      branchId: e.branch_id ?? undefined,
      currency: 'NGN',
      memo: `Expense ${number}: ${e.description}`,
      postedBy: a.userId,
      lines,
    });
    await tx.query(
      `UPDATE expense_claims SET status='posted', number=$2, entry_id=$3, posted_at=$4, posted_by=$5, updated_at=$4 WHERE id=$1`,
      [id, number, entry.id, this.clock.now().toISOString(), a.userId],
    );
    await this.wf.transitionSystem(tx, a.tenantId, e.workflow_id, 'post');
    await this.audit.record(tx, {
      module: 'accounting',
      action: 'expense_posted',
      category: 'financial',
      entityType: 'expense',
      entityId: id,
      summary: `Expense ${number} posted: ${e.description}`,
      changes: {
        amount: { from: null, to: String(e.amount) },
        account: { from: null, to: cat.code },
      },
    });
  }

  /** Pays an employee back for an expense they paid out of pocket: what is owed to them goes down, cash or bank goes down. */
  async reimburse(a: ExpenseActor, id: string, i: z.infer<typeof reimburseExpenseSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const e = (await tx.query(`SELECT * FROM expense_claims WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!e) throw fail('EXPENSE_NOT_FOUND', 404, 'Expense not found');
      if (e.paid_by !== 'employee')
        throw fail(
          'NOT_REIMBURSABLE',
          409,
          'The company paid this expense, so there is nothing to pay back',
        );
      if (e.status !== 'posted')
        throw fail('APPROVAL_REQUIRED', 409, 'Only an approved claim can be reimbursed');
      if (e.reimbursed_at)
        throw fail('ALREADY_REIMBURSED', 409, 'This claim has already been paid back');
      if (i.paidDate > this.today())
        throw fail('FUTURE_DATE', 422, 'A payment cannot be dated in the future');
      const lines = requisitionLines(
        BigInt(e.amount),
        'unused',
        i.method as Method,
        e.branch_id ?? undefined,
        await bankCodeFor(tx, i.method, i.bankAccountId),
      );
      lines[0] = {
        accountKey: 'EMP_PAYABLE',
        debit: BigInt(e.amount),
        branchId: e.branch_id ?? undefined,
      };
      const entry = await this.posting.post(tx, a.tenantId, {
        entryDate: i.paidDate,
        sourceType: 'expense_reimbursement',
        sourceId: id,
        branchId: e.branch_id ?? undefined,
        currency: 'NGN',
        memo: `Reimbursement of expense ${e.number}`,
        postedBy: a.userId,
        lines,
      });
      await tx.query(
        `UPDATE expense_claims SET reimbursed_at=$2, reimbursed_entry_id=$3, reimbursed_by=$4, updated_at=$2 WHERE id=$1`,
        [id, this.clock.now().toISOString(), entry.id, a.userId],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'expense_reimbursed',
        category: 'financial',
        entityType: 'expense',
        entityId: id,
        summary: `Expense ${e.number} reimbursed`,
        changes: { amount: { from: null, to: String(e.amount) } },
      });
      return this.getIn(tx, a, id);
    });
  }

  /** The expense accounts a claim can be filed under. People who claim expenses may not be allowed to read the chart of accounts. */
  async categories(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT id, code, name FROM accounts WHERE type='expense' AND is_active AND subtype IS DISTINCT FROM 'header' ORDER BY code`,
      );
      return {
        categories: r.rows.map((x) => ({
          id: x.id as string,
          code: x.code as string,
          name: x.name as string,
        })),
      };
    });
  }

  private async getIn(tx: Tx, a: ExpenseActor, id: string) {
    const e = (await tx.query(`${SELECT} WHERE e.id=$1`, [id])).rows[0];
    // Someone else's claim is "not found" to a person who cannot decide on claims.
    if (!e || (!a.seeAll && e.claimant_id !== a.userId))
      throw fail('EXPENSE_NOT_FOUND', 404, 'Expense not found');
    return view(e);
  }
  get(a: ExpenseActor, id: string) {
    return this.db.forTenant(a.tenantId, (tx) => this.getIn(tx, a, id));
  }

  async list(a: ExpenseActor, q: { state?: string; limit?: number; offset?: number }) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `${SELECT} WHERE ($1::boolean OR e.claimant_id = $2) AND ($3::text IS NULL OR w.state = $3) ORDER BY e.created_at DESC, e.id LIMIT $4 OFFSET $5`,
        [a.seeAll, a.userId, q.state ?? null, Math.min(q.limit ?? 50, 200), q.offset ?? 0],
      );
      return { expenses: r.rows.map(view) };
    });
  }
}
