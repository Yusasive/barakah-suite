import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../../common/domain-error.js';
import { likePattern } from '../../accounting/shared.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDbService } from './platform-db.service.js';
import type { StaffProfile } from './platform-auth.service.js';

export interface EnquiryRow {
  id: string;
  kind: string;
  name: string;
  email: string;
  phone: string | null;
  business: string | null;
  message: string | null;
  createdAt: string;
  handledAt: string | null;
  handledBy: string | null;
}

/**
 * Read-only views across every business, and the one thing staff may change in M3: whether a request from the site has been dealt
 * with. Search is done by the database, so it stays fast with tens of thousands of businesses (PRD ADM-010).
 */
@Injectable()
export class PlatformDirectoryService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  async enquiries(q: {
    status: 'waiting' | 'handled' | 'all';
    search?: string;
    limit: number;
    offset: number;
  }): Promise<{ enquiries: EnquiryRow[]; more: boolean; waiting: number }> {
    const like = likePattern(q.search);
    return this.db.tx(async (tx) => {
      const r = await tx.query(
        `SELECT e.id, e.kind, e.name, e.email, e.phone, e.business, e.message, e.created_at, e.handled_at, pu.name AS handled_by
           FROM enquiries e LEFT JOIN platform_users pu ON pu.id = e.handled_by
          WHERE ($1::text = 'all' OR ($1 = 'waiting' AND e.handled_at IS NULL) OR ($1 = 'handled' AND e.handled_at IS NOT NULL))
            AND ($2::text IS NULL OR e.name ILIKE $2 OR e.email ILIKE $2 OR e.business ILIKE $2 OR e.message ILIKE $2)
          ORDER BY e.created_at DESC, e.id LIMIT $3 OFFSET $4`,
        [q.status, like, q.limit + 1, q.offset],
      );
      const waiting = Number(
        (await tx.query(`SELECT count(*)::int AS n FROM enquiries WHERE handled_at IS NULL`))
          .rows[0].n,
      );
      return {
        enquiries: r.rows.slice(0, q.limit).map((x) => ({
          id: x.id,
          kind: x.kind,
          name: x.name,
          email: x.email,
          phone: x.phone,
          business: x.business,
          message: x.message,
          createdAt: (x.created_at as Date).toISOString(),
          handledAt: x.handled_at ? (x.handled_at as Date).toISOString() : null,
          handledBy: x.handled_by,
        })),
        more: r.rows.length > q.limit,
        waiting,
      };
    });
  }

  /** Marks a request dealt with (or puts it back), recording who did it. */
  async setHandled(staff: StaffProfile, id: string, handled: boolean, ip?: string): Promise<void> {
    await this.db.tx(async (tx) => {
      const e = (
        await tx.query(`SELECT name, kind, handled_at FROM enquiries WHERE id = $1 FOR UPDATE`, [
          id,
        ])
      ).rows[0];
      if (!e) throw new DomainError('NOT_FOUND', 404, 'That request was not found');
      if (Boolean(e.handled_at) === handled) return; // already so: nothing to change, nothing to record
      await tx.query(`UPDATE enquiries SET handled_at = $2, handled_by = $3 WHERE id = $1`, [
        id,
        handled ? new Date().toISOString() : null,
        handled ? staff.id : null,
      ]);
      await this.audit.record(tx, staff, {
        action: handled ? 'request_handled' : 'request_reopened',
        entityType: 'enquiry',
        entityId: id,
        summary: `${handled ? 'Marked as dealt with' : 'Reopened'}: ${e.kind === 'demo' ? 'demo' : 'contact'} request from ${e.name}`,
        ip,
      });
    });
  }
}
