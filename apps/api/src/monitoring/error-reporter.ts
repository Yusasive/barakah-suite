import { randomUUID } from 'node:crypto';
import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import pg from 'pg';
import { type Env, ENV } from '../config/env.js';
import { survivePoolErrors } from '../db/pool-errors.js';
import { Logger } from '../logger/logger.js';
import { MailService } from '../notifications/email.service.js';
import { fingerprint, routeOf, scrub, topFrame } from './fingerprint.js';

export type ErrorSource = 'api' | 'worker' | 'web' | 'admin' | 'system';
export interface Captured {
  source: ErrorSource;
  error?: unknown;
  name?: string;
  message?: string;
  stack?: string;
  /** set to group by something other than the message and stack, e.g. a queue check */
  location?: string;
  method?: string;
  path?: string;
  httpStatus?: number;
  requestId?: string;
  companyId?: string;
  userId?: string;
  context?: Record<string, unknown>;
}

/** Alert again about an open error only when it keeps happening: after 6 hours and at least 25 more events. */
const REALERT_MS = 6 * 3_600_000;
const REALERT_EVENTS = 25;
/** Never more than this many alert e-mails an hour, whatever happens */
const ALERTS_PER_HOUR = 20;

/**
 * Built-in error monitoring (OPS-02). Records an error, grouped by fingerprint, and e-mails the staff who look after
 * the system when a new kind of error appears, a resolved one comes back, or one keeps happening. It has its own small
 * connection pool, so it still works when the main pools are exhausted, and it never throws: monitoring must not
 * break the request it is watching.
 */
@Injectable()
export class ErrorReporter implements OnModuleDestroy {
  private readonly pool?: pg.Pool;
  private readonly extraRecipients: string[];
  private alertsThisHour = { hour: -1, n: 0 };
  private recent = new Map<string, number>();

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(Logger) private readonly log: Logger,
    @Inject(ModuleRef) private readonly refs: ModuleRef,
  ) {
    if (env.DATABASE_PLATFORM_URL) {
      this.pool = new pg.Pool({ connectionString: env.DATABASE_PLATFORM_URL, max: 2 });
      survivePoolErrors(this.pool, 'monitoring');
    }
    this.extraRecipients = (env.ALERT_EMAILS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  get enabled(): boolean {
    return Boolean(this.pool);
  }

  /** Fire and forget. */
  capture(c: Captured): void {
    void this.record(c).catch((err) => this.log.error({ err }, 'could not record an error'));
  }

  /** Records the error; resolves to its group id (null when monitoring is off or the error is a repeat burst). */
  async record(c: Captured): Promise<string | null> {
    const e = c.error instanceof Error ? c.error : undefined;
    const name = (c.name ?? e?.name ?? 'Error').slice(0, 100);
    const message = scrub(String(c.message ?? e?.message ?? c.error ?? 'Unknown error')).slice(
      0,
      1000,
    );
    const stack = c.stack ?? e?.stack;
    const path = routeOf(c.path);
    const location =
      c.location ?? topFrame(stack) ?? (path ? `${c.method ?? ''} ${path}`.trim() : null);
    const fp = fingerprint({ source: c.source, name, message, location });
    if (!this.pool) {
      this.log.error({ name, message, location }, 'error (monitoring is not configured)');
      return null;
    }
    // a burst of the same error is recorded once a second at most
    const now = Date.now();
    if ((this.recent.get(fp) ?? 0) > now - 1000) return null;
    this.recent.set(fp, now);
    if (this.recent.size > 500) this.recent.clear();

    const client = await this.pool.connect();
    let alert: { id: string; reason: string; count: number } | null = null;
    let groupId: string;
    try {
      await client.query('BEGIN');
      const was = (
        await client.query(
          `SELECT id, status, event_count, last_alerted_at, alerted_count FROM error_groups WHERE fingerprint = $1 FOR UPDATE`,
          [fp],
        )
      ).rows[0];
      if (!was) {
        groupId = randomUUID();
        await client.query(
          `INSERT INTO error_groups (id, fingerprint, source, name, message, location, event_count)
           VALUES ($1, $2, $3, $4, $5, $6, 1)
           ON CONFLICT (fingerprint) DO UPDATE SET event_count = error_groups.event_count + 1, last_seen = now()`,
          [groupId, fp, c.source, name, message, location],
        );
        alert = { id: groupId, reason: 'A new error', count: 1 };
      } else {
        groupId = was.id;
        const count = Number(was.event_count) + 1;
        const regressed = was.status === 'resolved';
        await client.query(
          `UPDATE error_groups SET event_count = $2, last_seen = now(), message = $3,
                  status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END,
                  resolved_at = CASE WHEN status = 'resolved' THEN NULL ELSE resolved_at END
            WHERE id = $1`,
          [groupId, count, message],
        );
        if (regressed) alert = { id: groupId, reason: 'A resolved error came back', count };
        else if (
          was.status === 'open' &&
          count - Number(was.alerted_count) >= REALERT_EVENTS &&
          (!was.last_alerted_at || now - new Date(was.last_alerted_at).getTime() > REALERT_MS)
        )
          alert = { id: groupId, reason: 'An error keeps happening', count };
      }
      await client.query(
        `INSERT INTO error_events (group_id, source, method, path, http_status, request_id, company_id, user_id, message, stack, context)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          groupId,
          c.source,
          c.method ?? null,
          path ?? null,
          c.httpStatus ?? null,
          c.requestId ?? null,
          c.companyId ?? null,
          c.userId ?? null,
          message,
          stack ? scrub(stack).slice(0, 8000) : null,
          JSON.stringify(c.context ?? {}),
        ],
      );
      if (alert)
        await client.query(
          `UPDATE error_groups SET last_alerted_at = now(), alerted_count = event_count WHERE id = $1`,
          [groupId],
        );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
    if (alert) await this.alert(alert, { source: c.source, name, message, location });
    return groupId;
  }

  private async alert(
    a: { id: string; reason: string; count: number },
    e: { source: string; name: string; message: string; location: string | null },
  ) {
    const hour = Math.floor(Date.now() / 3_600_000);
    if (this.alertsThisHour.hour !== hour) this.alertsThisHour = { hour, n: 0 };
    if (++this.alertsThisHour.n > ALERTS_PER_HOUR) return;
    const staff = (
      await this.pool!.query<{ email: string }>(
        `SELECT u.email FROM platform_users u JOIN platform_roles r ON r.key = u.role
          WHERE u.status = 'active' AND r.is_active AND 'system:read' = ANY(r.permissions)`,
      )
    ).rows.map((r) => r.email);
    const to = [...new Set([...staff, ...this.extraRecipients])];
    if (!to.length) return;
    const mail = this.refs.get(MailService, { strict: false });
    const link = `${this.env.ADMIN_BASE_URL}/monitoring?error=${a.id}`;
    for (const addr of to)
      await mail
        .send({
          to: addr,
          kind: 'notification',
          token: '',
          subject: `[Barakah ${this.env.NODE_ENV}] ${a.reason}: ${e.name} in ${e.source}`,
          text: [
            `${a.reason} (${a.count} ${a.count === 1 ? 'time' : 'times'} so far).`,
            '',
            `${e.name}: ${e.message}`,
            e.location ? `Where: ${e.location}` : '',
            '',
            `See it in the console: ${link}`,
          ]
            .filter((l) => l !== null)
            .join('\n'),
        })
        .catch((err) => this.log.error({ err }, 'could not send an error alert'));
  }

  /** Writes the latest health figures for the console. */
  async saveHealth(key: string, value: Record<string, unknown>): Promise<void> {
    if (!this.pool) return;
    await this.pool.query(
      `INSERT INTO system_health (key, value, checked_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, checked_at = now()`,
      [key, JSON.stringify(value)],
    );
  }

  /** Events older than 30 days are deleted; groups stay, so a returning error is still known. */
  async prune(): Promise<number> {
    if (!this.pool) return 0;
    const r = await this.pool.query(
      `DELETE FROM error_events WHERE at < now() - interval '30 days'`,
    );
    return r.rowCount ?? 0;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}
