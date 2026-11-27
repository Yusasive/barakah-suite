import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type {
  payRequisitionSchema,
  requisitionSchema,
  updateRequisitionSchema,
} from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { currentContext } from '../common/request-context.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService } from '../db/db.service.js';
import { type WorkflowActor, WorkflowService } from '../workflow/workflow.service.js';
import { bankCodeFor, costAccount, fail, nextNumber, resolveBranch } from './shared.js';
import { type Method, requisitionLines } from './sales.logic.js';
import type { Actor } from './sales.service.js';

const SELECT = `SELECT r.*, r.needed_by::text AS needed_d, u.name AS requester_name, ef.name AS for_name, c.name AS payee_name, w.state, w.version AS wf_version
  FROM requisitions r JOIN users u ON u.id = r.requester_id LEFT JOIN users ef ON ef.id = r.requested_for_id LEFT JOIN contacts c ON c.id = r.payee_contact_id AND c.tenant_id = r.tenant_id JOIN workflow_instances w ON w.id = r.workflow_id`;
const view = (r: any) => ({
  id: r.id,
  number: r.number,
  title: r.title,
  purpose: r.purpose,
  amount: String(r.amount),
  state: r.state,
  requester: { id: r.requester_id, name: r.requester_name },
  employee: r.requested_for_id ? { id: r.requested_for_id, name: r.for_name } : null,
  payee: r.payee_contact_id ? { id: r.payee_contact_id, name: r.payee_name } : null,
  neededBy: r.needed_d,
  branchId: r.branch_id,
  workflowId: r.workflow_id,
  paidAt: r.paid_at,
  paidEntryId: r.paid_entry_id,
  createdAt: r.created_at,
});

/** Requisitions (ACC-063): a staff member asks for money for a stated purpose. Approval is the workflow engine's; paying posts to the ledger. */
@Injectable()
export class RequisitionsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(WorkflowService) private readonly wf: WorkflowService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  private wfActor(a: Actor): WorkflowActor {
    const c = currentContext();
    return {
      userId: a.userId,
      tenantId: a.tenantId,
      permissions: c?.permissions ?? new Set(),
      branchScope: c?.branchScope ?? 'all',
      roleId: c?.roleId,
      roleKey: c?.roleKey,
    };
  }

  /** The people a requisition can be made for: everyone active in the company. */
  /** Everyone for the Owner, who may choose; only the person themselves for anyone else. */
  async employees(tenantId: string, viewer: { userId: string; isOwner: boolean }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT u.id, u.name FROM tenant_users tu JOIN users u ON u.id = tu.user_id WHERE tu.tenant_id=$1 AND tu.status='active' AND ($2::boolean OR u.id = $3) ORDER BY lower(u.name)`,
        [tenantId, viewer.isOwner, viewer.userId],
      );
      return { employees: r.rows.map((x) => ({ id: x.id as string, name: x.name as string })) };
    });
  }

  /** Only the Owner may raise or change a requisition on behalf of someone else. Everyone else's are their own. */
  private assertOwnOrOwner(a: Actor, requestedForId?: string | null) {
    if (!requestedForId || requestedForId === a.userId) return;
    if (!currentContext()?.permissions?.has('org:user:approve'))
      throw fail('OWNER_ONLY', 403, 'Only the Owner can raise a requisition for another employee');
  }

  async create(a: Actor, i: z.infer<typeof requisitionSchema>) {
    this.assertOwnOrOwner(a, i.requestedForId);
    return this.db.forTenant(a.tenantId, async (tx) => {
      if (
        i.payeeContactId &&
        !(await tx.query(`SELECT 1 FROM contacts WHERE id=$1`, [i.payeeContactId])).rowCount
      )
        throw fail('CONTACT_NOT_FOUND', 404, 'Payee not found');
      const amount = BigInt(i.amount);
      if (amount <= 0n) throw fail('INVALID_AMOUNT', 422, 'The amount must be above zero');
      if (
        i.requestedForId &&
        !(
          await tx.query(
            `SELECT 1 FROM tenant_users WHERE user_id=$1 AND tenant_id=$2 AND status='active'`,
            [i.requestedForId, a.tenantId],
          )
        ).rowCount
      )
        throw fail('EMPLOYEE_NOT_FOUND', 404, 'That employee was not found');
      const branchId = await resolveBranch(tx, i.branchId);
      const id = randomUUID();
      const number = await nextNumber(tx, a.tenantId, 'requisition', 'REQ-');
      const w = await this.wf.create(tx, a, {
        docType: 'requisition',
        docId: id,
        title: i.title,
        amount,
        branchId,
      });
      await tx.query(
        `INSERT INTO requisitions (id, tenant_id, number, title, purpose, amount, requester_id, payee_contact_id, needed_by, branch_id, project_id, workflow_id, requested_for_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          id,
          a.tenantId,
          number,
          i.title,
          i.purpose ?? null,
          amount.toString(),
          a.userId,
          i.payeeContactId ?? null,
          i.neededBy ?? null,
          branchId,
          i.projectId ?? null,
          w.id,
          i.requestedForId ?? null,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'requisition_created',
        category: 'financial',
        entityType: 'requisition',
        entityId: id,
        summary: `Requisition ${number}: ${i.title}`,
        changes: { amount: { from: null, to: amount.toString() } },
      });
      return this.getIn(tx, id);
    });
  }

  /** Only the requester may change it, and only while it is a draft (the workflow sends a rejected one back to draft). */
  async update(a: Actor, id: string, i: z.infer<typeof updateRequisitionSchema>) {
    this.assertOwnOrOwner(a, i.requestedForId);
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = (await tx.query(`${SELECT} WHERE r.id=$1 FOR UPDATE OF r`, [id])).rows[0];
      if (!r) throw fail('REQUISITION_NOT_FOUND', 404, 'Requisition not found');
      if (r.requester_id !== a.userId)
        throw fail('NOT_YOURS', 403, 'Only the person who raised a requisition can change it');
      if (r.state !== 'draft')
        throw fail('NOT_A_DRAFT', 409, 'A requisition can only be changed while it is a draft');
      const amount = i.amount ? BigInt(i.amount) : BigInt(r.amount);
      if (amount <= 0n) throw fail('INVALID_AMOUNT', 422, 'The amount must be above zero');
      const branchId = i.branchId ? await resolveBranch(tx, i.branchId) : r.branch_id;
      await tx.query(
        `UPDATE requisitions SET title=$2, purpose=$3, amount=$4, payee_contact_id=$5, needed_by=$6, branch_id=$7, updated_at=$8, requested_for_id=$9 WHERE id=$1`,
        [
          id,
          i.title ?? r.title,
          i.purpose ?? r.purpose,
          amount.toString(),
          i.payeeContactId ?? r.payee_contact_id,
          i.neededBy ?? r.needed_d,
          branchId,
          this.clock.now().toISOString(),
          i.requestedForId ?? r.requested_for_id,
        ],
      );
      await tx.query(`UPDATE workflow_instances SET title=$2, amount=$3 WHERE id=$1`, [
        r.workflow_id,
        i.title ?? r.title,
        amount.toString(),
      ]);
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'requisition_edited',
        category: 'financial',
        entityType: 'requisition',
        entityId: id,
        summary: `Requisition ${r.number} edited`,
        changes: { amount: { from: String(r.amount), to: amount.toString() } },
      });
      return this.getIn(tx, id);
    });
  }

  /** One click from approved to paid: the workflow moves to paid and the expense is posted, in one transaction (ACC-063). */
  async pay(a: Actor, id: string, i: z.infer<typeof payRequisitionSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = (await tx.query(`${SELECT} WHERE r.id=$1 FOR UPDATE OF r`, [id])).rows[0];
      if (!r) throw fail('REQUISITION_NOT_FOUND', 404, 'Requisition not found');
      const acct = await costAccount(tx, i.accountId);
      await this.wf.transition(tx, this.wfActor(a), r.workflow_id, 'pay'); // refuses unless approved, and unless this person may pay
      const entry = await this.posting.post(tx, a.tenantId, {
        entryDate: i.paidDate,
        sourceType: 'requisition',
        sourceId: id,
        branchId: r.branch_id ?? undefined,
        currency: 'NGN',
        memo: `Requisition ${r.number}: ${r.title}`,
        postedBy: a.userId,
        lines: requisitionLines(
          BigInt(r.amount),
          acct.code,
          i.method as Method,
          r.branch_id ?? undefined,
          await bankCodeFor(tx, i.method, i.bankAccountId),
        ),
      });
      await tx.query(
        `UPDATE requisitions SET paid_entry_id=$2, paid_at=$3, paid_by=$4, updated_at=$3 WHERE id=$1`,
        [id, entry.id, this.clock.now().toISOString(), a.userId],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'requisition_paid',
        category: 'financial',
        entityType: 'requisition',
        entityId: id,
        summary: `Requisition ${r.number} paid`,
        changes: {
          amount: { from: null, to: String(r.amount) },
          account: { from: null, to: acct.code },
        },
      });
      return this.getIn(tx, id);
    });
  }

  private async getIn(tx: import('../db/db.service.js').Tx, id: string) {
    const r = (await tx.query(`${SELECT} WHERE r.id=$1`, [id])).rows[0];
    if (!r) throw fail('REQUISITION_NOT_FOUND', 404, 'Requisition not found');
    return view(r);
  }
  get(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, (tx) => this.getIn(tx, id));
  }

  /** Everyone sees their own; people who may read requisitions see all. */
  async list(
    tenantId: string,
    viewer: { userId: string; seeAll: boolean },
    q: { state?: string; limit?: number; offset?: number },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `${SELECT} WHERE ($1::boolean OR r.requester_id = $2) AND ($3::text IS NULL OR w.state = $3) ORDER BY r.created_at DESC, r.id LIMIT $4 OFFSET $5`,
        [
          viewer.seeAll,
          viewer.userId,
          q.state ?? null,
          Math.min(q.limit ?? 50, 200),
          q.offset ?? 0,
        ],
      );
      return { requisitions: r.rows.map(view) };
    });
  }
}
