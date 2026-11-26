import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { Clock } from '../common/clock.js';
import { DbService, type Tx } from '../db/db.service.js';
import { type Transition, type WorkflowDef, WORKFLOWS, transitionFor } from './definitions.js';
import { EventsService } from './events.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

export interface WorkflowActor {
  userId: string;
  tenantId: string;
  permissions: ReadonlySet<string>;
  branchScope: 'all' | string[];
  roleId?: string;
  /** The role's key ('owner', 'admin', ...). The Owner may approve their own expense claims. */
  roleKey?: string;
}

/** Document types the company's Owner may approve even when they prepared them: the business is theirs, and so is the money. */
const OWNER_MAY_SELF_APPROVE = new Set(['expense']);

export interface Settings {
  steps: 1 | 2;
  threshold: bigint | null;
  approverRoleId: string | null;
  separationOfDuties: boolean;
  /** Whether documents of this type go through approval at all. Only workflows marked `optional` can be off. */
  enabled: boolean;
}
export const DEFAULT_SETTINGS: Settings = {
  steps: 1,
  threshold: null,
  approverRoleId: null,
  separationOfDuties: true,
  enabled: true,
};

export type GuardHook = (tx: Tx, doc: { tenantId: string; docId: string }) => Promise<void>;

/** Runs inside the transaction that gave a document its final approval, so what follows commits with it or not at all. */
export type ApprovedHook = (
  tx: Tx,
  doc: { tenantId: string; docId: string; actorId: string | null },
) => Promise<void>;

interface Instance {
  id: string;
  tenant_id: string;
  doc_type: string;
  doc_id: string;
  state: string;
  version: number;
  created_by: string;
  title: string;
  amount: string | null;
  currency: string;
  branch_id: string | null;
  required_approvals: number;
  approvals: Array<{ userId: string; at: string; comment?: string }>;
  created_at: Date;
  updated_at: Date;
}

/** How many approvals a document needs: two if the company asked for two steps, or the amount is above its threshold. */
export function requiredApprovals(s: Settings, amount: bigint | null): number {
  if (s.steps === 2) return 2;
  return s.threshold !== null && amount !== null && amount > s.threshold ? 2 : 1;
}

@Injectable()
export class WorkflowService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EventsService) private readonly events: EventsService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  private readonly onApproved = new Map<string, ApprovedHook>();
  private readonly guards = new Map<string, GuardHook>();

  /** A check an action must pass first, in the same transaction: for example a bill cannot be submitted without its supplier's invoice attached. */
  registerGuard(docType: string, action: string, guard: GuardHook) {
    this.guards.set(`${docType}.${action}`, guard);
  }

  /** The module that owns a document type says what happens when its approval completes (for an invoice: it is issued). */
  registerApprovedHook(docType: string, hook: ApprovedHook) {
    this.onApproved.set(docType, hook);
  }

  private def(docType: string): WorkflowDef {
    const d = WORKFLOWS[docType];
    if (!d) throw fail('UNKNOWN_WORKFLOW', 422, `There is no workflow for "${docType}"`);
    return d;
  }

  // ------------------------------------------------------------- settings

  async settingsFor(tx: Tx, docType: string): Promise<Settings> {
    const r = await tx.query(
      `SELECT steps, threshold, approver_role_id, separation_of_duties, enabled FROM workflow_settings WHERE doc_type=$1`,
      [docType],
    );
    const x = r.rows[0];
    const optional = WORKFLOWS[docType]?.optional;
    const defaultEnabled = optional ? optional.defaultOn : true;
    if (!x) {
      // a company that has not chosen: the workflow's own default approver, if it names one (requisitions: the Owner)
      const role = WORKFLOWS[docType]?.defaultApproverRole;
      const roleId = role
        ? ((await tx.query(`SELECT id FROM roles WHERE key=$1`, [role])).rows[0]?.id ?? null)
        : null;
      return { ...DEFAULT_SETTINGS, approverRoleId: roleId, enabled: defaultEnabled };
    }
    return {
      enabled: optional ? (x.enabled ?? defaultEnabled) : true,
      steps: x.steps,
      threshold: x.threshold === null ? null : BigInt(x.threshold),
      approverRoleId: x.approver_role_id,
      separationOfDuties: x.separation_of_duties,
    };
  }

  /** Whether new documents of this type are to be approved. Always true unless the workflow is optional and the company turned it off. */
  async isEnabled(tx: Tx, docType: string): Promise<boolean> {
    return (await this.settingsFor(tx, docType)).enabled;
  }

  /**
   * A document in approval can be changed only while it is with its author. Says why not, in the reader's words, otherwise.
   * `what` is how the document is called ("invoice", "bill").
   */
  async assertWithAuthor(
    tx: Tx,
    workflowId: string,
    what: string,
    verb: string,
    allowed: string[] = ['draft', 'changes_requested'],
  ) {
    const w = (await tx.query(`SELECT state FROM workflow_instances WHERE id=$1`, [workflowId]))
      .rows[0];
    if (!w || allowed.includes(w.state)) return;
    if (w.state === 'rejected')
      throw fail(
        'NOT_A_DRAFT',
        409,
        `This ${what} was rejected. Reopen it from the approval request to change it`,
      );
    const why =
      w.state === 'pending_approval' || w.state === 'under_review'
        ? 'waiting for approval'
        : w.state === 'cancelled'
          ? 'withdrawn from approval'
          : 'already approved';
    throw fail('IN_APPROVAL', 409, `This ${what} is ${why} and cannot be ${verb}`);
  }

  // -------------------------------------------------------------- create

  /** Starts tracking a document. Called by the module that owns the document, inside its transaction. */
  async create(
    tx: Tx,
    a: Pick<WorkflowActor, 'userId' | 'tenantId'>,
    input: {
      docType: string;
      docId: string;
      title: string;
      amount?: bigint | null;
      currency?: string;
      branchId?: string | null;
    },
  ) {
    const def = this.def(input.docType);
    const id = randomUUID();
    await tx.query(
      `INSERT INTO workflow_instances (id, tenant_id, doc_type, doc_id, state, created_by, title, amount, currency, branch_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        id,
        a.tenantId,
        input.docType,
        input.docId,
        def.initial,
        a.userId,
        input.title,
        input.amount?.toString() ?? null,
        input.currency ?? 'NGN',
        input.branchId ?? null,
      ],
    );
    await tx.query(
      `INSERT INTO workflow_history (id, tenant_id, instance_id, from_state, to_state, action, actor_id) VALUES ($1,$2,$3,NULL,$4,'create',$5)`,
      [randomUUID(), a.tenantId, id, def.initial, a.userId],
    );
    return { id, state: def.initial, version: 1 };
  }

  // ----------------------------------------------------------- transition

  private async load(tx: Tx, id: string, lock: boolean): Promise<Instance> {
    const r = await tx.query<Instance>(
      `SELECT * FROM workflow_instances WHERE id=$1 ${lock ? 'FOR UPDATE' : ''}`,
      [id],
    );
    if (!r.rows[0]) throw fail('WORKFLOW_NOT_FOUND', 404, 'Document not found');
    return r.rows[0];
  }

  /** What this person could do to this document right now, with the reason when they cannot. Drives the buttons. */
  async availableActions(tx: Tx, inst: Instance, a: WorkflowActor, settings: Settings) {
    const def = this.def(inst.doc_type);
    const out: Array<{
      action: string;
      allowed: boolean;
      reason?: string;
      requireComment: boolean;
    }> = [];
    for (const t of def.transitions) {
      if (
        t.system ||
        !(Array.isArray(t.from) ? t.from.includes(inst.state) : t.from === inst.state)
      )
        continue;
      const reason = this.refusal(t, inst, a, settings);
      out.push({
        action: t.action,
        allowed: !reason,
        reason: reason?.message,
        requireComment: !!t.requireComment,
      });
    }
    return out;
  }

  /** The reason a person may not take a transition, or undefined when they may. Pure, so the UI can explain it. */
  private refusal(
    t: Transition,
    inst: Instance,
    a: WorkflowActor,
    s: Settings,
  ): DomainError | undefined {
    if (t.permission && !a.permissions.has(t.permission))
      return fail('FORBIDDEN', 403, 'You do not have permission to do this');
    if (t.creatorOnly && inst.created_by !== a.userId)
      return fail('NOT_CREATOR', 403, 'Only the person who created this can do that');
    if (inst.branch_id && a.branchScope !== 'all' && !a.branchScope.includes(inst.branch_id))
      return fail('BRANCH_RESTRICTED', 403, 'This belongs to a branch you cannot access');
    if (t.approval) {
      if (s.approverRoleId && a.roleId !== s.approverRoleId)
        return fail(
          'NOT_AN_APPROVER',
          403,
          'Only the role your company chose for approvals can approve this',
        );
      if (s.separationOfDuties && inst.created_by === a.userId && !ownerSelfApproves(inst, a))
        return fail(
          'SEPARATION_OF_DUTIES',
          403,
          'The person who prepared this cannot approve it. Ask someone else',
        );
      if (inst.approvals.some((x) => x.userId === a.userId))
        return fail(
          'ALREADY_APPROVED',
          409,
          'You have already approved this. A second, different approver is needed',
        );
    }
    if (
      (t.action === 'reject' || t.action === 'request_changes' || t.action === 'start_review') &&
      s.separationOfDuties &&
      inst.created_by === a.userId &&
      !ownerSelfApproves(inst, a)
    )
      return fail(
        'SEPARATION_OF_DUTIES',
        403,
        'You cannot review your own request. Cancel it instead',
      );
    return undefined;
  }

  /**
   * Takes a person's action on a document. One transaction: the row is locked, the rules are checked, the state moves, and the
   * history, audit entry and event are written together. Two people acting at once are queued by the lock.
   */
  async transition(
    tx: Tx,
    a: WorkflowActor,
    id: string,
    action: string,
    opts: { comment?: string; expectedVersion?: number } = {},
  ) {
    const inst = await this.load(tx, id, true);
    const def = this.def(inst.doc_type);
    const t = transitionFor(def, inst.state, action);
    if (!t) {
      const allowed = def.transitions
        .filter(
          (x) =>
            !x.system &&
            (Array.isArray(x.from) ? x.from.includes(inst.state) : x.from === inst.state),
        )
        .map((x) => x.action);
      throw fail(
        'INVALID_TRANSITION',
        409,
        `You cannot "${action}" a document that is ${inst.state.replace(/_/g, ' ')}${allowed.length ? `. You can: ${allowed.join(', ')}` : ''}`,
      );
    }
    if (t.system) throw fail('SYSTEM_TRANSITION', 403, 'This step happens automatically');
    if (opts.expectedVersion !== undefined && opts.expectedVersion !== inst.version)
      throw fail(
        'VERSION_CONFLICT',
        409,
        'Someone else changed this document. Reload and try again',
      );
    const settings = await this.settingsFor(tx, inst.doc_type);
    const refusal = this.refusal(t, inst, a, settings);
    if (refusal) throw refusal;
    const comment = opts.comment?.trim() || undefined;
    if (t.requireComment && !comment)
      throw new DomainError('COMMENT_REQUIRED', 422, 'Please say why', [
        { path: 'comment', message: 'Required', code: 'required' },
      ]);

    await this.guards.get(`${inst.doc_type}.${t.action}`)?.(tx, {
      tenantId: a.tenantId,
      docId: inst.doc_id,
    });
    const done = await this.apply(tx, a.tenantId, inst, def, t, a.userId, comment, settings);
    const hook = done.state === 'approved' ? this.onApproved.get(inst.doc_type) : undefined;
    if (!hook) return done;
    // The last approval has been given: let the document's owner act on it (an invoice is issued) in this same transaction.
    await hook(tx, { tenantId: a.tenantId, docId: inst.doc_id, actorId: a.userId });
    const now = await this.load(tx, inst.id, false);
    return { ...done, state: now.state, version: now.version };
  }

  /** For code, not people: a posting or a payment moving a document on. Checks the transition exists, nothing else. */
  async transitionSystem(tx: Tx, tenantId: string, id: string, action: string, comment?: string) {
    const inst = await this.load(tx, id, true);
    const def = this.def(inst.doc_type);
    const t = transitionFor(def, inst.state, action);
    if (!t)
      throw fail(
        'INVALID_TRANSITION',
        409,
        `Cannot "${action}" a document that is ${inst.state.replace(/_/g, ' ')}`,
      );
    return this.apply(
      tx,
      tenantId,
      inst,
      def,
      t,
      null,
      comment,
      await this.settingsFor(tx, inst.doc_type),
    );
  }

  private async apply(
    tx: Tx,
    tenantId: string,
    inst: Instance,
    def: WorkflowDef,
    t: Transition,
    actorId: string | null,
    comment: string | undefined,
    settings: Settings,
  ) {
    let to = t.to;
    let approvals = inst.approvals;
    let required = inst.required_approvals;

    if (t.action === 'submit' || t.action === 'reopen') {
      approvals = [];
      required = requiredApprovals(settings, inst.amount === null ? null : BigInt(inst.amount));
    }
    if (t.approval) {
      approvals = [
        ...approvals,
        { userId: actorId!, at: this.clock.now().toISOString(), ...(comment ? { comment } : {}) },
      ];
      if (approvals.length < required) to = inst.state; // still waiting for the next approver
    }
    if (t.action === 'reject') approvals = [];

    const updated = await tx.query(
      `UPDATE workflow_instances SET state=$2, version=version+1, approvals=$3, required_approvals=$4, updated_at=$5 WHERE id=$1 AND version=$6 RETURNING version`,
      [
        inst.id,
        to,
        JSON.stringify(approvals),
        required,
        this.clock.now().toISOString(),
        inst.version,
      ],
    );
    if (!updated.rowCount)
      throw fail(
        'VERSION_CONFLICT',
        409,
        'Someone else changed this document. Reload and try again',
      );
    await tx.query(
      `INSERT INTO workflow_history (id, tenant_id, instance_id, from_state, to_state, action, actor_id, comment) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [randomUUID(), tenantId, inst.id, inst.state, to, t.action, actorId, comment ?? null],
    );

    const financial = ['approve', 'reject', 'post', 'pay'].includes(t.action);
    await this.audit.record(tx, {
      tenantId,
      actorType: actorId ? 'tenant_user' : 'system',
      actorId,
      module: 'workflow',
      action: `${inst.doc_type}.${t.action}`,
      category: financial ? 'financial' : 'data',
      entityType: inst.doc_type,
      entityId: inst.doc_id,
      summary: `${def.label} "${inst.title}": ${t.action}${t.approval ? ` (${approvals.length} of ${required})` : ''}`,
      changes: {
        state: { from: inst.state, to },
        ...(comment ? { comment: { from: null, to: comment } } : {}),
      },
    });
    await this.events.emit(tx, {
      type: `workflow.${inst.doc_type}.${t.action}`,
      aggregateType: inst.doc_type,
      aggregateId: inst.doc_id,
      payload: {
        instanceId: inst.id,
        title: inst.title,
        amount: inst.amount,
        from: inst.state,
        to,
        actorId,
        createdBy: inst.created_by,
        approvals: approvals.length,
        required,
        comment,
      },
    });
    return {
      id: inst.id,
      state: to,
      version: inst.version + 1,
      approvals: approvals.length,
      required,
    };
  }

  // --------------------------------------------------------------- queries

  /** Documents waiting for this person: in an approval state, of a type they can approve, not their own (when separation applies), not already approved by them. */
  async inbox(tx: Tx, a: WorkflowActor) {
    const approvable = Object.values(WORKFLOWS)
      .filter((d) =>
        d.transitions.some((t) => t.approval && t.permission && a.permissions.has(t.permission)),
      )
      .map((d) => d.docType);
    if (!approvable.length) return { items: [] };
    const rows = await tx.query<Instance & { requester_name: string }>(
      `SELECT i.*, u.name AS requester_name FROM workflow_instances i JOIN users u ON u.id = i.created_by
        WHERE i.state IN ('pending_approval','under_review') AND i.doc_type = ANY($1) ORDER BY i.updated_at LIMIT 500`,
      [approvable],
    );
    const settings = new Map<string, Settings>();
    const items = [];
    for (const inst of rows.rows) {
      if (!settings.has(inst.doc_type))
        settings.set(inst.doc_type, await this.settingsFor(tx, inst.doc_type));
      const def = this.def(inst.doc_type);
      const approve = def.transitions.find((t) => t.approval)!;
      if (this.refusal(approve, inst, a, settings.get(inst.doc_type)!)) continue;
      items.push({
        id: inst.id,
        docType: inst.doc_type,
        label: def.label,
        title: inst.title,
        amount: inst.amount,
        currency: inst.currency,
        requestedBy: { id: inst.created_by, name: inst.requester_name },
        waitingSeconds: Math.max(
          0,
          Math.floor((this.clock.now().getTime() - inst.updated_at.getTime()) / 1000),
        ),
        approvalsGiven: inst.approvals.length,
        approvalsRequired: inst.required_approvals,
      });
    }
    return { items };
  }

  async mine(tx: Tx, a: WorkflowActor) {
    const r = await tx.query<Instance>(
      `SELECT * FROM workflow_instances WHERE created_by=$1 ORDER BY updated_at DESC LIMIT 200`,
      [a.userId],
    );
    return {
      items: r.rows.map((i) => ({
        id: i.id,
        docType: i.doc_type,
        label: this.def(i.doc_type).label,
        title: i.title,
        state: i.state,
        amount: i.amount,
        approvalsGiven: i.approvals.length,
        approvalsRequired: i.required_approvals,
        updatedAt: i.updated_at,
      })),
    };
  }

  /** A document, its history, and what the caller may do. People unrelated to the document get a plain "not found". */
  async get(tx: Tx, a: WorkflowActor, id: string) {
    const inst = await this.load(tx, id, false);
    const def = this.def(inst.doc_type);
    // The author, or someone who holds a permission that acts on other people's documents (approve, pay). The permission to
    // create is not enough: where every employee may create, that would let anyone read anyone's request.
    const involved =
      inst.created_by === a.userId ||
      def.transitions.some(
        (t) =>
          t.permission && !/:(create|edit)$/.test(t.permission) && a.permissions.has(t.permission),
      );
    if (!involved) throw fail('WORKFLOW_NOT_FOUND', 404, 'Document not found');
    const history = await tx.query(
      `SELECT h.from_state, h.to_state, h.action, h.comment, h.created_at, h.actor_id, u.name AS actor_name FROM workflow_history h LEFT JOIN users u ON u.id = h.actor_id WHERE h.instance_id=$1 ORDER BY h.created_at, h.id`,
      [id],
    );
    const settings = await this.settingsFor(tx, inst.doc_type);
    return {
      id: inst.id,
      docType: inst.doc_type,
      label: def.label,
      docId: inst.doc_id,
      title: inst.title,
      state: inst.state,
      version: inst.version,
      amount: inst.amount,
      approvalsGiven: inst.approvals.length,
      approvalsRequired: inst.required_approvals,
      actions: await this.availableActions(tx, inst, a, settings),
      history: history.rows.map((h) => ({
        from: h.from_state,
        to: h.to_state,
        action: h.action,
        comment: h.comment,
        at: h.created_at,
        by: h.actor_id ? { id: h.actor_id, name: h.actor_name } : null,
      })),
    };
  }

  // --------------------------------------------------- per-company settings

  async listSettings(tx: Tx) {
    const out = [];
    for (const d of Object.values(WORKFLOWS).filter((x) => x.configurable)) {
      const s = await this.settingsFor(tx, d.docType);
      out.push({
        docType: d.docType,
        label: d.label,
        steps: s.steps,
        threshold: s.threshold?.toString() ?? null,
        approverRoleId: s.approverRoleId,
        separationOfDuties: s.separationOfDuties,
        /** Null when approval is always required, so the screen shows no switch. */
        enabled: d.optional ? s.enabled : null,
      });
    }
    return { settings: out };
  }

  async updateSettings(
    tx: Tx,
    a: WorkflowActor,
    docType: string,
    input: {
      steps?: 1 | 2;
      threshold?: string | null;
      approverRoleId?: string | null;
      separationOfDuties?: boolean;
      enabled?: boolean;
    },
  ) {
    const def = this.def(docType);
    if (!def.configurable)
      throw fail('NOT_CONFIGURABLE', 409, 'This workflow cannot be configured');
    if (input.separationOfDuties === false && !a.permissions.has('org:user:approve')) {
      throw fail('FORBIDDEN', 403, 'Only an Owner can allow people to approve their own work');
    }
    if (input.enabled !== undefined && !def.optional)
      throw fail('NOT_OPTIONAL', 409, 'Approval is always required for this kind of document');
    if (input.enabled === false && !a.permissions.has('org:user:approve'))
      throw fail('FORBIDDEN', 403, 'Only an Owner can turn approval off');
    if (input.enabled === true && def.optional) {
      // Someone other than the author must approve. In a company of one, switching approval on would stop every invoice at the door.
      const sod =
        input.separationOfDuties ?? (await this.settingsFor(tx, docType)).separationOfDuties;
      const people = Number(
        (
          await tx.query(
            `SELECT count(*) AS n FROM tenant_users WHERE status='active' AND deactivated_at IS NULL`,
          )
        ).rows[0].n,
      );
      if (sod && people < 2)
        throw fail(
          'NEEDS_SECOND_PERSON',
          409,
          'Approval needs a second person to approve. Invite a colleague first, then turn it on',
        );
    }
    if (input.approverRoleId) {
      const role = await tx.query(`SELECT 1 FROM roles WHERE id=$1`, [input.approverRoleId]);
      if (!role.rowCount) throw fail('ROLE_NOT_FOUND', 422, 'That role does not exist');
    }
    const before = await this.settingsFor(tx, docType);
    const next: Settings = {
      steps: input.steps ?? before.steps,
      threshold:
        input.threshold === undefined
          ? before.threshold
          : input.threshold === null
            ? null
            : BigInt(input.threshold),
      approverRoleId:
        input.approverRoleId === undefined ? before.approverRoleId : input.approverRoleId,
      separationOfDuties: input.separationOfDuties ?? before.separationOfDuties,
      enabled: input.enabled ?? before.enabled,
    };
    await tx.query(
      `INSERT INTO workflow_settings (tenant_id, doc_type, steps, threshold, approver_role_id, separation_of_duties, updated_at, enabled) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (tenant_id, doc_type) DO UPDATE SET steps=EXCLUDED.steps, threshold=EXCLUDED.threshold, approver_role_id=EXCLUDED.approver_role_id, separation_of_duties=EXCLUDED.separation_of_duties, updated_at=EXCLUDED.updated_at, enabled=EXCLUDED.enabled`,
      [
        a.tenantId,
        docType,
        next.steps,
        next.threshold?.toString() ?? null,
        next.approverRoleId,
        next.separationOfDuties,
        this.clock.now().toISOString(),
        def.optional ? next.enabled : null,
      ],
    );
    const changes: Record<string, unknown> = {};
    if (before.steps !== next.steps) changes.steps = { from: before.steps, to: next.steps };
    if (before.threshold !== next.threshold)
      changes.threshold = {
        from: before.threshold?.toString() ?? null,
        to: next.threshold?.toString() ?? null,
      };
    if (before.approverRoleId !== next.approverRoleId)
      changes.approverRoleId = { from: before.approverRoleId, to: next.approverRoleId };
    if (before.separationOfDuties !== next.separationOfDuties)
      changes.separationOfDuties = { from: before.separationOfDuties, to: next.separationOfDuties };
    if (before.enabled !== next.enabled)
      changes.enabled = { from: before.enabled, to: next.enabled };
    if (Object.keys(changes).length) {
      await this.audit.record(tx, {
        actorId: a.userId,
        module: 'workflow',
        action: 'settings_changed',
        category: 'security',
        entityType: docType,
        summary: `Approval rules for ${def.label.toLowerCase()} changed`,
        changes,
      });
    }
  }
}

/** The Owner acting on their own document, of a type where that is allowed. */
function ownerSelfApproves(inst: { doc_type: string }, a: WorkflowActor): boolean {
  return a.roleKey === 'owner' && OWNER_MAY_SELF_APPROVE.has(inst.doc_type);
}
