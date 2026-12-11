import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../common/domain-error.js';
import { AuditService } from '../audit/audit.service.js';
import { DbService } from '../db/db.service.js';
import { actor } from './org.guards.js';

@Injectable()
export class SupportService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audits: AuditService,
  ) {}

  async listTickets() {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const ticketsRes = await tx.query<{
        id: string;
        ticket_no: string;
        subject: string;
        category: string;
        priority: string;
        status: string;
        resolved_at: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT id, ticket_no, subject, category, priority, status,
                resolved_at::text, created_at::text, updated_at::text,
                satisfaction_rating, satisfaction_comment
           FROM support_tickets
          WHERE tenant_id = $1
          ORDER BY updated_at DESC
          LIMIT 100`,
        [a.tenantId],
      );

      const grantsRes = await tx.query<{
        id: string;
        staff_name: string;
        reason: string;
        scope: string;
        expires_at: string;
        revoked_at: string | null;
        created_at: string;
      }>(
        `SELECT id, staff_name, reason, scope, expires_at::text, revoked_at::text, created_at::text,
                duration_minutes, decided_at::text, last_session_at::text,
                CASE WHEN status = 'requested' AND expires_at <= now() THEN 'lapsed' ELSE status END AS status,
                (status = 'approved' AND revoked_at IS NULL AND expires_at > now()) AS is_active
           FROM support_access_grants
          WHERE tenant_id = $1
          ORDER BY created_at DESC
          LIMIT 20`,
        [a.tenantId],
      );

      return { tickets: ticketsRes.rows, accessGrants: grantsRes.rows };
    });
  }

  /**
   * The business answers a support access request, or ends access it gave (SEC-06). Approval starts the clock:
   * access lasts the requested number of minutes from now.
   */
  async decideAccess(grantId: string, decision: 'approve' | 'deny' | 'revoke') {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const g = (
        await tx.query<{
          status: string;
          staff_name: string;
          duration_minutes: number;
          live: boolean;
          revoked: boolean;
        }>(
          `SELECT status, staff_name, duration_minutes, (expires_at > now()) AS live, (revoked_at IS NOT NULL) AS revoked
             FROM support_access_grants WHERE id = $1 FOR UPDATE`,
          [grantId],
        )
      ).rows[0];
      if (!g) throw new DomainError('NOT_FOUND', 404, 'That request was not found');
      if (decision === 'revoke') {
        if (g.status !== 'approved' || g.revoked || !g.live)
          throw new DomainError('INVALID_STATE', 409, 'This access is not active');
        await tx.query(
          `UPDATE support_access_grants SET revoked_at = now(), revoked_by_user = $2 WHERE id = $1`,
          [grantId, a.userId],
        );
      } else {
        if (g.status !== 'requested' || !g.live)
          throw new DomainError(
            'INVALID_STATE',
            409,
            'This request was already answered or has lapsed',
          );
        await tx.query(
          decision === 'approve'
            ? `UPDATE support_access_grants SET status = 'approved', decided_at = now(), decided_by = $2,
                      expires_at = now() + make_interval(mins => duration_minutes) WHERE id = $1`
            : `UPDATE support_access_grants SET status = 'denied', decided_at = now(), decided_by = $2 WHERE id = $1`,
          [grantId, a.userId],
        );
      }
      const verb =
        decision === 'approve'
          ? `Allowed ${g.staff_name} (Barakah support) ${g.duration_minutes} minutes of read-only access`
          : decision === 'deny'
            ? `Refused ${g.staff_name} (Barakah support) access`
            : `Ended ${g.staff_name}'s (Barakah support) access early`;
      await this.audits.record(tx, {
        tenantId: a.tenantId,
        module: 'support',
        action: `support_access_${decision === 'approve' ? 'approved' : decision === 'deny' ? 'denied' : 'revoked'}`,
        category: 'access',
        entityType: 'support_access_grant',
        entityId: grantId,
        summary: verb,
      });
      return { id: grantId, decision };
    });
  }

  async createTicket(input: {
    subject: string;
    category: 'general' | 'billing' | 'technical' | 'kyc' | 'funding' | 'vendor';
    priority: 'low' | 'normal' | 'high' | 'urgent';
    message: string;
  }) {
    const a = actor();
    const ticketNo = `SUP-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`;

    return this.db.forTenant(a.tenantId, async (tx) => {
      const uRes = await tx.query<{ name: string }>(`SELECT name FROM users WHERE id = $1`, [
        a.userId,
      ]);
      const senderName = uRes.rows[0]?.name ?? 'Company User';

      const tRes = await tx.query<{ id: string; ticket_no: string; status: string }>(
        `INSERT INTO support_tickets (ticket_no, tenant_id, subject, category, priority, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, ticket_no, status`,
        [ticketNo, a.tenantId, input.subject.trim(), input.category, input.priority, a.userId],
      );
      const ticket = tRes.rows[0]!;

      await tx.query(
        `INSERT INTO support_ticket_messages (
           ticket_id, tenant_id, sender_type, sender_name, sender_user_id, body, is_internal
         ) VALUES ($1, $2, 'tenant', $3, $4, $5, false)`,
        [ticket.id, a.tenantId, senderName, a.userId, input.message.trim()],
      );

      return ticket;
    });
  }

  async getTicket(ticketId: string) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const tRes = await tx.query<{
        id: string;
        ticket_no: string;
        subject: string;
        category: string;
        priority: string;
        status: string;
        resolved_at: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT id, ticket_no, subject, category, priority, status,
                resolved_at::text, created_at::text, updated_at::text,
                satisfaction_rating, satisfaction_comment
           FROM support_tickets
          WHERE id = $1 AND tenant_id = $2`,
        [ticketId, a.tenantId],
      );
      const ticket = tRes.rows[0];
      if (!ticket) throw new DomainError('NOT_FOUND', 404, 'Support ticket not found.');

      // RLS automatically hides is_internal = true notes from barakah_app!
      const mRes = await tx.query<{
        id: string;
        sender_type: string;
        sender_name: string;
        body: string;
        created_at: string;
      }>(
        `SELECT id, sender_type, sender_name, body, created_at::text
           FROM support_ticket_messages
          WHERE ticket_id = $1 AND tenant_id = $2
          ORDER BY created_at ASC`,
        [ticketId, a.tenantId],
      );

      return { ticket, messages: mRes.rows };
    });
  }

  async replyTicket(ticketId: string, body: string) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const tRes = await tx.query<{ id: string; status: string }>(
        `SELECT id, status FROM support_tickets WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [ticketId, a.tenantId],
      );
      const ticket = tRes.rows[0];
      if (!ticket) throw new DomainError('NOT_FOUND', 404, 'Support ticket not found.');
      if (ticket.status === 'closed') {
        throw new DomainError('INVALID_STATE', 409, 'Closed tickets cannot receive replies.');
      }

      const uRes = await tx.query<{ name: string }>(`SELECT name FROM users WHERE id = $1`, [
        a.userId,
      ]);
      const senderName = uRes.rows[0]?.name ?? 'Company User';

      const ins = await tx.query<{ id: string; created_at: string }>(
        `INSERT INTO support_ticket_messages (
           ticket_id, tenant_id, sender_type, sender_name, sender_user_id, body, is_internal
         ) VALUES ($1, $2, 'tenant', $3, $4, $5, false)
         RETURNING id, created_at::text`,
        [ticketId, a.tenantId, senderName, a.userId, body.trim()],
      );

      await tx.query(
        `UPDATE support_tickets
            SET status = CASE WHEN status = 'waiting_customer' THEN 'in_progress' ELSE status END,
                updated_at = now()
          WHERE id = $1`,
        [ticketId],
      );

      return { id: ins.rows[0]!.id, createdAt: ins.rows[0]!.created_at };
    });
  }

  /** rate a resolved or closed ticket; the rating can be changed while it stays resolved */
  async rateTicket(ticketId: string, rating: number, comment?: string) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const t = (
        await tx.query<{ status: string }>(
          `SELECT status FROM support_tickets WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
          [ticketId, a.tenantId],
        )
      ).rows[0];
      if (!t) throw new DomainError('NOT_FOUND', 404, 'Support ticket not found.');
      if (t.status !== 'resolved' && t.status !== 'closed')
        throw new DomainError(
          'NOT_RESOLVED',
          409,
          'You can rate a ticket once it has been resolved.',
        );
      await tx.query(
        `UPDATE support_tickets
            SET satisfaction_rating = $2, satisfaction_comment = $3, rated_at = now(), rated_by = $4
          WHERE id = $1`,
        [ticketId, rating, comment?.trim() || null, a.userId],
      );
      return { rating, comment: comment?.trim() || null };
    });
  }
}
