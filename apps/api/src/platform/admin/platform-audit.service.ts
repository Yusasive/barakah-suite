import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { csvRow } from '../../common/csv.js';
import { type PTx, PlatformDbService } from './platform-db.service.js';

export interface AuditFilters {
  staff?: string;
  action?: string;
  q?: string;
  from?: string;
  to?: string;
}

const toEntry = (x: Record<string, unknown>): StaffAuditEntry => ({
  id: x.id as string,
  at: (x.at as Date).toISOString(),
  staffName: x.staff_name as string,
  action: x.action as string,
  entityType: (x.entity_type as string | null) ?? null,
  entityId: (x.entity_id as string | null) ?? null,
  summary: x.summary as string,
  ip: (x.ip as string | null) ?? null,
});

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

  /** Narrows the trail by who, what, words in the summary and when (ADM-06). Dates are whole days, Lagos time. */
  private where(f: AuditFilters): { sql: string; args: unknown[] } {
    const conds: string[] = [];
    const args: unknown[] = [];
    const arg = (v: unknown) => {
      args.push(v);
      return `$${args.length}`;
    };
    if (f.staff) conds.push(`staff_name ILIKE ${arg(`%${f.staff}%`)}`);
    if (f.action) conds.push(`action ILIKE ${arg(`${f.action}%`)}`);
    if (f.q) conds.push(`(summary ILIKE ${arg(`%${f.q}%`)} OR entity_id = ${arg(f.q)})`);
    if (f.from) conds.push(`at >= (${arg(f.from)}::date AT TIME ZONE 'Africa/Lagos')`);
    if (f.to) conds.push(`at < ((${arg(f.to)}::date + 1) AT TIME ZONE 'Africa/Lagos')`);
    return { sql: conds.length ? `WHERE ${conds.join(' AND ')}` : '', args };
  }

  async list(
    q: { limit: number; offset: number } & AuditFilters,
  ): Promise<{ entries: StaffAuditEntry[]; more: boolean; total: number; actions: string[] }> {
    return this.db.tx(async (tx) => {
      const w = this.where(q);
      const n = w.args.length;
      const r = await tx.query(
        `SELECT id, at, staff_name, action, entity_type, entity_id, summary, ip, count(*) OVER()::int AS total_count
           FROM platform_audit ${w.sql} ORDER BY at DESC, id DESC LIMIT $${n + 1} OFFSET $${n + 2}`,
        [...w.args, q.limit + 1, q.offset],
      );
      const actions = (
        await tx.query<{ action: string }>(
          `SELECT DISTINCT action FROM platform_audit ORDER BY action LIMIT 300`,
        )
      ).rows.map((x) => x.action);
      return {
        entries: r.rows.slice(0, q.limit).map(toEntry),
        more: r.rows.length > q.limit,
        total: r.rows.length ? Number(r.rows[0].total_count) : 0,
        actions,
      };
    });
  }

  /** The filtered trail as a spreadsheet, newest first, up to 10,000 rows. Exporting is itself recorded. */
  async exportCsv(
    staff: { id: string; name: string },
    f: AuditFilters,
    ip?: string,
  ): Promise<string> {
    return this.db.tx(async (tx) => {
      const w = this.where(f);
      const r = await tx.query(
        `SELECT id, at, staff_name, action, entity_type, entity_id, summary, ip
           FROM platform_audit ${w.sql} ORDER BY at DESC, id DESC LIMIT 10000`,
        w.args,
      );
      await this.record(tx, staff, {
        action: 'audit.exported',
        summary: `Exported ${r.rowCount} entries of the staff audit trail`,
        ip,
      });
      const head = [
        'When (UTC)',
        'Staff',
        'Action',
        'Record type',
        'Record',
        'What happened',
        'IP',
      ];
      return (
        '\ufeff' +
        csvRow(head) +
        r.rows
          .map((x) =>
            csvRow([
              (x.at as Date).toISOString(),
              x.staff_name,
              x.action,
              x.entity_type,
              x.entity_id,
              x.summary,
              x.ip,
            ]),
          )
          .join('')
      );
    });
  }
}
