import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AuditQuery } from '@barakah/contracts';
import { currentContext } from '../common/request-context.js';
import { DbService, type Tx } from '../db/db.service.js';
import { redact } from './redact.js';

export interface AuditEvent {
  module: string;
  action: string;
  category?: 'security' | 'financial' | 'data' | 'access';
  entityType?: string;
  entityId?: string;
  summary?: string;
  /** {field: {from, to}}. Redacted on the way in, so callers cannot leak a secret by mistake. */
  changes?: Record<string, unknown>;
  /** Defaults to the current request's company. Pass null for events that belong to no company. */
  tenantId?: string | null;
  actorType?: 'tenant_user' | 'platform_user' | 'system' | 'anonymous';
  actorId?: string | null;
  actorRole?: string | null;
  branchId?: string | null;
  source?: 'web' | 'api' | 'system';
}

export interface AuditRow {
  id: string;
  createdAt: string;
  actorType: string;
  actorId: string | null;
  actorRole: string | null;
  module: string;
  action: string;
  category: string;
  entityType: string | null;
  entityId: string | null;
  summary: string | null;
  changes: unknown;
  ip: string | null;
  source: string;
  requestId: string | null;
}

const IPV = /^[0-9a-f:.]+$/i;
const MAP = (r: Record<string, unknown>): AuditRow => ({
  id: r.id as string,
  createdAt: r.created_at_text as string, // microsecond precision, so a cursor never skips rows that share a millisecond
  actorType: r.actor_type as string,
  actorId: (r.actor_id as string) ?? null,
  actorRole: (r.actor_role as string) ?? null,
  module: r.module as string,
  action: r.action as string,
  category: r.category as string,
  entityType: (r.entity_type as string) ?? null,
  entityId: (r.entity_id as string) ?? null,
  summary: (r.summary as string) ?? null,
  changes: r.changes ?? null,
  ip: (r.ip as string) ?? null,
  source: r.source as string,
  requestId: (r.request_id as string) ?? null,
});

@Injectable()
export class AuditService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  /**
   * Writes an entry inside the caller's transaction, so the change and its record commit together or not at all.
   * The transaction's scope decides which company the row belongs to.
   */
  async record(tx: Tx, ev: AuditEvent): Promise<string> {
    const c = currentContext();
    const id = randomUUID();
    // The company comes from the transaction's own scope unless the caller says otherwise (null means "no company").
    const explicitTenant = ev.tenantId !== undefined;
    const actorType = ev.actorType ?? (c?.userId ? 'tenant_user' : 'anonymous');
    const ip =
      c?.ip && IPV.test(c.ip.replace(/^::ffff:/, '')) ? c.ip.replace(/^::ffff:/, '') : null;
    await tx.query(
      `INSERT INTO audit_log (id, tenant_id, actor_type, actor_id, actor_role, branch_id, module, action, category, entity_type, entity_id, summary, changes, ip, source, request_id)
       VALUES ($1, CASE WHEN $17::boolean THEN $2::uuid ELSE NULLIF(current_setting('app.tenant_id', true), '')::uuid END,
               $3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        id,
        ev.tenantId ?? null,
        actorType,
        ev.actorId === undefined ? (c?.userId ?? null) : ev.actorId,
        ev.actorRole === undefined ? (c?.roleKey ?? null) : ev.actorRole,
        ev.branchId ?? null,
        ev.module,
        ev.action,
        ev.category ?? 'data',
        ev.entityType ?? null,
        ev.entityId ?? null,
        ev.summary?.slice(0, 500) ?? null,
        ev.changes ? JSON.stringify(redact(ev.changes)) : null,
        ip,
        ev.source ?? c?.source ?? 'api',
        c?.requestId ?? null,
        explicitTenant,
      ],
    );
    return id;
  }

  /** For events that are not part of a data change (sign-in, sign-out). Opens its own transaction in the right scope. */
  async recordStandalone(ev: AuditEvent): Promise<void> {
    const tenantId = ev.tenantId === undefined ? (currentContext()?.tenantId ?? null) : ev.tenantId;
    if (tenantId) await this.db.forTenant(tenantId, (tx) => this.record(tx, { ...ev, tenantId }));
    else await this.db.withoutTenant((tx) => this.record(tx, { ...ev, tenantId: null }));
  }

  /** Newest first, with keyset pagination so deep pages stay fast. The caller's transaction scopes it to one company. */
  async list(
    tx: Tx,
    q: Pick<
      AuditQuery,
      | 'from'
      | 'to'
      | 'actorId'
      | 'module'
      | 'action'
      | 'entityType'
      | 'entityId'
      | 'limit'
      | 'cursor'
    >,
  ): Promise<{ data: AuditRow[]; nextCursor: string | null }> {
    const where: string[] = [];
    const args: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      args.push(v);
      where.push(sql.replace('?', `$${args.length}`));
    };
    if (q.from) add('created_at >= ?::date', q.from);
    if (q.to) add("created_at < (?::date + interval '1 day')", q.to);
    if (q.actorId) add('actor_id = ?', q.actorId);
    if (q.module) add('module = ?', q.module);
    if (q.action) add('action = ?', q.action);
    if (q.entityType) add('entity_type = ?', q.entityType);
    if (q.entityId) add('entity_id = ?', q.entityId);
    if (q.cursor) {
      const [t, id] = Buffer.from(q.cursor, 'base64url').toString().split('|');
      if (!t || !id || Number.isNaN(Date.parse(t))) throw new Error('bad cursor');
      args.push(t, id);
      where.push(`(created_at, id) < ($${args.length - 1}::timestamptz, $${args.length}::uuid)`);
    }
    args.push(q.limit + 1);
    const r = await tx.query(
      `SELECT id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_text, actor_type, actor_id, actor_role, module, action, category, entity_type, entity_id, summary, changes, host(ip) AS ip, source, request_id
         FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT $${args.length}`,
      args,
    );
    const rows = r.rows.map(MAP);
    const more = rows.length > q.limit;
    const data = more ? rows.slice(0, q.limit) : rows;
    const last = data[data.length - 1];
    return {
      data,
      nextCursor:
        more && last ? Buffer.from(`${last.createdAt}|${last.id}`).toString('base64url') : null,
    };
  }
}
