import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../../common/domain-error.js';
import { Logger } from '../../logger/logger.js';
import { MailService } from '../../notifications/email.service.js';
import { CompanyOperations, type Notice } from './company-operations.js';
import type { StaffProfile } from './platform-auth.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { type PTx, PlatformDbService } from './platform-db.service.js';
import { staffCan } from './staff-permissions.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);
const iso = (d: unknown): string | null => (d ? (d as Date).toISOString() : null);
const EXPIRES_DAYS = 7;

export type ApprovalAction = 'close_company' | 'reset_two_step';
export const ACTION_LABEL: Record<ApprovalAction, string> = {
  close_company: 'Close a business',
  reset_two_step: "Reset a person's two-step sign-in",
};

export interface ApprovalRow {
  id: string;
  action: ApprovalAction;
  companyId: string;
  companyName: string;
  userEmail: string | null;
  reason: string;
  requestedBy: string;
  requestedById: string;
  requestedAt: string;
  expiresAt: string;
  /** What it is now: a pending request past its time reads as expired. */
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired';
  decidedBy: string | null;
  decidedAt: string | null;
  note: string | null;
  mine: boolean;
  /** Whether the person asking may decide it: someone else, with the right, and still pending. */
  canDecide: boolean;
}

/**
 * Sensitive actions (closing a business, resetting someone's two-step sign-in) need a second person. One staff member asks, with a
 * reason; a different super admin approves or refuses; only then does it happen. A request lapses after a week. If the person asking
 * is the ONLY super admin there is nobody else to ask, so it is done at once and the record says so.
 */
@Injectable()
export class PlatformApprovalsService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(CompanyOperations) private readonly ops: CompanyOperations,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(Logger) private readonly log: Logger,
  ) {}

  private async send(n: Notice | null) {
    if (!n) return;
    try {
      await this.mail.send(
        { to: n.to, kind: 'notification', token: '', subject: n.subject, text: n.text },
        { tenantId: n.tenantId },
      );
    } catch (e) {
      this.log.error({ err: e }, 'could not send a staff-action notice');
    }
  }

  private async execute(
    tx: PTx,
    staff: StaffProfile,
    a: { action: string; company_id: string; user_id: string | null; reason: string },
    ip?: string,
  ): Promise<Notice | null> {
    if (a.action === 'close_company')
      return this.ops.setStatus(tx, staff, a.company_id, 'closed', a.reason, ip);
    return this.ops.resetTwoStep(tx, staff, a.company_id, a.user_id!, a.reason, ip);
  }

  async request(
    staff: StaffProfile,
    input: { action: ApprovalAction; companyId: string; userId?: string; reason: string },
    ip?: string,
  ): Promise<{ id: string; done: boolean }> {
    const out = await this.db.tx(async (tx) => {
      // check the target now, so a request that could never work is refused to the person asking, not discovered by the approver
      const t = (
        await tx.query(`SELECT name, status FROM tenants WHERE id = $1`, [input.companyId])
      ).rows[0];
      if (!t) throw fail('NOT_FOUND', 404, 'That business was not found');
      if (input.action === 'close_company' && t.status === 'closed')
        throw fail('ALREADY_CLOSED', 409, 'This business is already closed');
      if (input.action === 'reset_two_step') {
        const who = await this.ops.member(tx, input.companyId, input.userId!);
        const on = (await tx.query(`SELECT totp_enabled_at FROM users WHERE id = $1`, [who.id]))
          .rows[0];
        if (!on?.totp_enabled_at)
          throw fail('NOT_ENABLED', 409, 'This person has not turned on two-step sign-in');
      }
      const others = Number(
        (
          await tx.query(
            `SELECT count(*)::int AS n FROM platform_users WHERE role = 'super_admin' AND status = 'active' AND id <> $1`,
            [staff.id],
          )
        ).rows[0].n,
      );
      const alone = staff.role === 'super_admin' && others === 0;
      const id = randomUUID();
      try {
        await tx.query(
          `INSERT INTO platform_approvals (id, action, company_id, user_id, reason, requested_by, requested_by_name, expires_at, status, decided_by, decided_by_name, decided_at, decision_note)
           VALUES ($1,$2,$3,$4,$5,$6,$7, now() + make_interval(days => $8), $9, $10, $11, $12, $13)`,
          [
            id,
            input.action,
            input.companyId,
            input.userId ?? null,
            input.reason,
            staff.id,
            staff.name,
            EXPIRES_DAYS,
            alone ? 'approved' : 'pending',
            alone ? staff.id : null,
            alone ? staff.name : null,
            alone ? new Date() : null,
            alone ? 'Done at once: there is no other super admin to approve it' : null,
          ],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw fail(
            'ALREADY_REQUESTED',
            409,
            'This has already been asked for and is waiting for a decision',
          );
        throw e;
      }
      await this.audit.record(tx, staff, {
        action: alone ? 'approval_self_approved' : 'approval_requested',
        entityType: 'approval',
        entityId: id,
        summary: `${alone ? 'Did at once (only super admin)' : 'Asked for'}: ${ACTION_LABEL[input.action]} for ${t.name}. Reason: ${input.reason}`,
        ip,
      });
      const notice = alone
        ? await this.execute(
            tx,
            staff,
            {
              action: input.action,
              company_id: input.companyId,
              user_id: input.userId ?? null,
              reason: input.reason,
            },
            ip,
          )
        : null;
      return { id, done: alone, notice };
    });
    await this.send(out.notice);
    return { id: out.id, done: out.done };
  }

  async list(
    staff: StaffProfile,
    q: { status: 'pending' | 'all'; limit: number; offset: number },
  ): Promise<{ approvals: ApprovalRow[]; more: boolean; pending: number }> {
    const decider = staffCan(staff.role, 'approvals:decide');
    return this.db.tx(async (tx) => {
      // a person who can only ASK sees their own requests; a super admin sees all
      const scope = decider ? '' : `AND a.requested_by = $3`;
      const params: unknown[] = [q.limit + 1, q.offset];
      if (!decider) params.push(staff.id);
      const r = await tx.query(
        `SELECT a.*, t.name AS company_name, u.email AS user_email,
                CASE WHEN a.status = 'pending' AND a.expires_at <= now() THEN 'expired' ELSE a.status END AS shown
           FROM platform_approvals a JOIN tenants t ON t.id = a.company_id LEFT JOIN users u ON u.id = a.user_id
          WHERE ${q.status === 'pending' ? `a.status = 'pending' AND a.expires_at > now()` : 'true'} ${scope}
          ORDER BY (a.status = 'pending' AND a.expires_at > now()) DESC, a.requested_at DESC LIMIT $1 OFFSET $2`,
        params,
      );
      const pending = Number(
        (
          await tx.query(
            `SELECT count(*)::int AS n FROM platform_approvals WHERE status = 'pending' AND expires_at > now() ${decider ? '' : 'AND requested_by = $1'}`,
            decider ? [] : [staff.id],
          )
        ).rows[0].n,
      );
      return {
        approvals: r.rows.slice(0, q.limit).map((x) => ({
          id: x.id as string,
          action: x.action as ApprovalAction,
          companyId: x.company_id as string,
          companyName: x.company_name as string,
          userEmail: (x.user_email as string | null) ?? null,
          reason: x.reason as string,
          requestedBy: x.requested_by_name as string,
          requestedById: x.requested_by as string,
          requestedAt: iso(x.requested_at)!,
          expiresAt: iso(x.expires_at)!,
          status: x.shown as ApprovalRow['status'],
          decidedBy: (x.decided_by_name as string | null) ?? null,
          decidedAt: iso(x.decided_at),
          note: (x.decision_note as string | null) ?? null,
          mine: x.requested_by === staff.id,
          canDecide: decider && x.shown === 'pending' && x.requested_by !== staff.id,
        })),
        more: r.rows.length > q.limit,
        pending,
      };
    });
  }

  /** Approve (and do it) or refuse. Never the person who asked. */
  async decide(
    staff: StaffProfile,
    id: string,
    decision: 'approved' | 'rejected',
    note: string | undefined,
    ip?: string,
  ): Promise<void> {
    const notice = await this.db.tx(async (tx) => {
      const a = (await tx.query(`SELECT * FROM platform_approvals WHERE id = $1 FOR UPDATE`, [id]))
        .rows[0];
      if (!a) throw fail('NOT_FOUND', 404, 'That request was not found');
      if (a.status !== 'pending')
        throw fail('ALREADY_DECIDED', 409, 'That request has already been dealt with');
      if ((a.expires_at as Date).getTime() <= Date.now())
        throw fail(
          'EXPIRED',
          409,
          'That request has expired. Ask for it again if it is still needed',
        );
      if (a.requested_by === staff.id)
        throw fail('SAME_PERSON', 403, 'Someone else has to decide a request you made');
      const company = (await tx.query(`SELECT name FROM tenants WHERE id = $1`, [a.company_id]))
        .rows[0].name as string;
      let notice: Notice | null = null;
      if (decision === 'approved') notice = await this.execute(tx, staff, a, ip);
      await tx.query(
        `UPDATE platform_approvals SET status = $2, decided_by = $3, decided_by_name = $4, decided_at = now(), decision_note = $5 WHERE id = $1`,
        [id, decision, staff.id, staff.name, note ?? null],
      );
      await this.audit.record(tx, staff, {
        action: decision === 'approved' ? 'approval_granted' : 'approval_refused',
        entityType: 'approval',
        entityId: id,
        summary: `${decision === 'approved' ? 'Approved' : 'Refused'}: ${ACTION_LABEL[a.action as ApprovalAction]} for ${company}, asked for by ${a.requested_by_name}${note ? `. Note: ${note}` : ''}`,
        ip,
      });
      return notice;
    });
    await this.send(notice);
  }

  /** Withdraws a request that is still waiting: by the person who made it, or any super admin. */
  async cancel(staff: StaffProfile, id: string, ip?: string): Promise<void> {
    await this.db.tx(async (tx) => {
      const a = (await tx.query(`SELECT * FROM platform_approvals WHERE id = $1 FOR UPDATE`, [id]))
        .rows[0];
      if (!a) throw fail('NOT_FOUND', 404, 'That request was not found');
      if (a.status !== 'pending')
        throw fail('ALREADY_DECIDED', 409, 'That request has already been dealt with');
      if (a.requested_by !== staff.id && !staffCan(staff.role, 'approvals:decide'))
        throw fail(
          'FORBIDDEN',
          403,
          'Only the person who asked, or a super admin, can withdraw a request',
        );
      await tx.query(
        `UPDATE platform_approvals SET status = 'cancelled', decided_by = $2, decided_by_name = $3, decided_at = now() WHERE id = $1`,
        [id, staff.id, staff.name],
      );
      await this.audit.record(tx, staff, {
        action: 'approval_withdrawn',
        entityType: 'approval',
        entityId: id,
        summary: `Withdrew the request: ${ACTION_LABEL[a.action as ApprovalAction]}`,
        ip,
      });
    });
  }
}
