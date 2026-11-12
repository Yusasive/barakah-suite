import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type PTx, PlatformDbService } from './platform-db.service.js';

export interface StaffAuditEntry {
  id: string;
  at: string;
  staffName: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  summary: string;
  ip: string | null;
}

/** The staff action record. Entries are only ever added: the staff database role cannot change or delete one. */
@Injectable()
export class PlatformAuditService {
  constructor(@Inject(PlatformDbService) private readonly db: PlatformDbService) {}

  async record(
    tx: PTx,
    who: { id: string | null; name: string },
    e: { action: string; entityType?: string; entityId?: string; summary: string; ip?: string },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO platform_audit (id, staff_id, staff_name, action, entity_type, entity_id, summary, ip) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        randomUUID(),
        who.id,
        who.name,
        e.action,
        e.entityType ?? null,
        e.entityId ?? null,
        e.summary,
        e.ip ?? null,
      ],
    );
  }

  async list(q: {
    limit: number;
    offset: number;
  }): Promise<{ entries: StaffAuditEntry[]; more: boolean }> {
    return this.db.tx(async (tx) => {
      const r = await tx.query(
        `SELECT id, at, staff_name, action, entity_type, entity_id, summary, ip FROM platform_audit ORDER BY at DESC, id DESC LIMIT $1 OFFSET $2`,
        [q.limit + 1, q.offset],
      );
      return {
        entries: r.rows.slice(0, q.limit).map((x) => ({
          id: x.id,
          at: (x.at as Date).toISOString(),
          staffName: x.staff_name,
          action: x.action,
          entityType: x.entity_type,
          entityId: x.entity_id,
          summary: x.summary,
          ip: x.ip,
        })),
        more: r.rows.length > q.limit,
      };
    });
  }
}
