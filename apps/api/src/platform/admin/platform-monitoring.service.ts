import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../../common/domain-error.js';
import { type Page, paged, pageSql } from './paging.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDbService } from './platform-db.service.js';

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/** System health for staff (OPS-02): the queues, and errors grouped by kind. */
@Injectable()
export class PlatformMonitoringService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  summary() {
    return this.db.tx(async (tx) => {
      const e = (
        await tx.query(
          `SELECT (SELECT count(*) FROM error_events WHERE at > now() - interval '24 hours')::int AS events_day,
                  (SELECT count(*) FROM error_groups WHERE status = 'open')::int AS open_groups,
                  (SELECT count(*) FROM error_groups WHERE first_seen > now() - interval '24 hours')::int AS new_day,
                  (SELECT count(*) FROM error_events WHERE at > now() - interval '1 hour')::int AS events_hour`,
        )
      ).rows[0];
      const trend = (
        await tx.query(
          `SELECT to_char(h, 'YYYY-MM-DD"T"HH24:00:00"Z"') AS hour, COALESCE(c.n, 0)::int AS n
             FROM generate_series(date_trunc('hour', now()) - interval '23 hours', date_trunc('hour', now()), interval '1 hour') h
             LEFT JOIN (SELECT date_trunc('hour', at) AS hr, count(*) AS n FROM error_events
                         WHERE at > now() - interval '24 hours' GROUP BY 1) c ON c.hr = h
            ORDER BY h`,
        )
      ).rows as Array<{ hour: string; n: number }>;
      const health = (
        await tx.query(`SELECT value, checked_at FROM system_health WHERE key = 'queues'`)
      ).rows[0];
      return {
        errors: {
          lastDay: e.events_day as number,
          lastHour: e.events_hour as number,
          open: e.open_groups as number,
          newToday: e.new_day as number,
          byHour: trend.map((t) => ({ hour: t.hour, count: t.n })),
        },
        queues: health ? { ...health.value, checkedAt: iso(health.checked_at) } : null,
      };
    });
  }

  list(q: { status?: string; source?: string; search?: string }, p: Page) {
    return this.db.tx(async (tx) => {
      const r = await tx.query(
        `SELECT g.id, g.source, g.name, g.message, g.location, g.status, g.event_count, g.first_seen, g.last_seen,
                (SELECT count(*) FROM error_events e WHERE e.group_id = g.id AND e.at > now() - interval '24 hours')::int AS last_day,
                (SELECT count(DISTINCT e.company_id) FROM error_events e WHERE e.group_id = g.id)::int AS companies,
                count(*) OVER() AS total_count
           FROM error_groups g
          WHERE ($1::text IS NULL OR g.status = $1) AND ($2::text IS NULL OR g.source = $2)
            AND ($3::text IS NULL OR g.name ILIKE $3 OR g.message ILIKE $3 OR g.location ILIKE $3)
          ORDER BY g.last_seen DESC ${pageSql(p)}`,
        [
          q.status ?? null,
          q.source ?? null,
          q.search ? `%${q.search.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null,
        ],
      );
      const page = paged(r.rows, p);
      return {
        ...page,
        rows: undefined,
        errors: page.rows.map((g) => ({
          id: g.id as string,
          source: g.source as string,
          name: g.name as string,
          message: g.message as string,
          location: (g.location as string | null) ?? null,
          status: g.status as string,
          count: Number(g.event_count),
          lastDay: g.last_day as number,
          companies: g.companies as number,
          firstSeen: iso(g.first_seen as Date),
          lastSeen: iso(g.last_seen as Date),
        })),
      };
    });
  }

  get(id: string) {
    return this.db.tx(async (tx) => {
      const g = (
        await tx.query(
          `SELECT g.*, u.name AS resolved_by_name FROM error_groups g
             LEFT JOIN platform_users u ON u.id = g.resolved_by WHERE g.id = $1`,
          [id],
        )
      ).rows[0];
      if (!g) throw new DomainError('NOT_FOUND', 404, 'That error was not found');
      const events = (
        await tx.query(
          `SELECT e.id, e.at, e.method, e.path, e.http_status, e.request_id, e.company_id, t.name AS company,
                  e.message, e.stack, e.context
             FROM error_events e LEFT JOIN tenants t ON t.id = e.company_id
            WHERE e.group_id = $1 ORDER BY e.at DESC LIMIT 20`,
          [id],
        )
      ).rows;
      return {
        id: g.id as string,
        source: g.source as string,
        name: g.name as string,
        message: g.message as string,
        location: (g.location as string | null) ?? null,
        status: g.status as string,
        count: Number(g.event_count),
        firstSeen: iso(g.first_seen),
        lastSeen: iso(g.last_seen),
        resolvedAt: iso(g.resolved_at),
        resolvedBy: (g.resolved_by_name as string | null) ?? null,
        events: events.map((e) => ({
          id: String(e.id),
          at: iso(e.at),
          method: (e.method as string | null) ?? null,
          path: (e.path as string | null) ?? null,
          httpStatus: (e.http_status as number | null) ?? null,
          requestId: (e.request_id as string | null) ?? null,
          company: e.company_id
            ? { id: e.company_id as string, name: (e.company as string) ?? '' }
            : null,
          message: e.message as string,
          stack: (e.stack as string | null) ?? null,
          context: e.context as Record<string, unknown>,
        })),
      };
    });
  }

  setStatus(
    staff: { id: string; name: string },
    id: string,
    status: 'open' | 'resolved' | 'muted',
    ip?: string,
  ) {
    return this.db.tx(async (tx) => {
      const g = (
        await tx.query<{ name: string; location: string | null }>(
          `UPDATE error_groups SET status = $2,
                  resolved_at = CASE WHEN $2 = 'resolved' THEN now() ELSE NULL END,
                  resolved_by = CASE WHEN $2 = 'resolved' THEN $3::uuid ELSE NULL END
            WHERE id = $1 RETURNING name, location`,
          [id, status, staff.id],
        )
      ).rows[0];
      if (!g) throw new DomainError('NOT_FOUND', 404, 'That error was not found');
      const verb = { open: 'Reopened', resolved: 'Resolved', muted: 'Muted' }[status];
      await this.audit.record(tx, staff, {
        action: `error_${status}`,
        entityType: 'error_group',
        entityId: id,
        summary: `${verb} error ${g.name}${g.location ? ` at ${g.location}` : ''}`,
        ip,
      });
      return { status };
    });
  }
}
