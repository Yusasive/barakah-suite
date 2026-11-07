import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';
import type { Tx } from '../db/db.service.js';
import { redact } from '../audit/redact.js';
import { EmailQueueService } from './email.service.js';

export type Category = 'approvals' | 'security' | 'billing' | 'invoices' | 'reminders' | 'system';
/** Categories a person may switch off for e-mail. Security and billing messages always go out (PRD NOTIF-003). */
export const OPTIONAL_EMAIL = ['approvals', 'invoices', 'reminders'] as const;
const MUST_EMAIL: Category[] = ['security', 'billing'];

export interface NewNotification {
  userId: string;
  email: string;
  category: Category;
  title: string;
  body?: string;
  /** An in-app path such as /approvals. Never an external address. */
  link?: string;
  data?: Record<string, unknown>;
  sourceEventId?: number;
}

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(EmailQueueService) private readonly queue: EmailQueueService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Creates the in-app notification, and queues an e-mail when the person wants one. Safe to repeat for the same event:
   * (event, person) is unique, so handling an event twice never notifies twice. Returns false when it already existed.
   */
  async create(tx: Tx, tenantId: string, n: NewNotification): Promise<boolean> {
    if (n.link && !n.link.startsWith('/'))
      throw new Error('Notification links must be in-app paths');
    const id = randomUUID();
    const r = await tx.query(
      `INSERT INTO notifications (id, tenant_id, user_id, category, title, body, link, data, source_event_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (source_event_id, user_id) DO NOTHING RETURNING id`,
      [
        id,
        tenantId,
        n.userId,
        n.category,
        n.title,
        n.body ?? null,
        n.link ?? null,
        JSON.stringify(redact(n.data ?? {})),
        n.sourceEventId ?? null,
      ],
    );
    if (!r.rowCount) return false;
    if (await this.wantsEmail(tx, n.userId, n.category)) {
      const url = n.link ? `\n\nOpen it: ${this.env.APP_BASE_URL}${n.link}` : '';
      await this.queue.enqueue(tx, {
        tenantId,
        userId: n.userId,
        to: n.email,
        kind: 'notification',
        subject: n.title,
        body: `${n.title}${n.body ? `\n\n${n.body}` : ''}${url}`,
      });
    }
    return true;
  }

  private async wantsEmail(tx: Tx, userId: string, category: Category): Promise<boolean> {
    if (MUST_EMAIL.includes(category)) return true;
    if (category === 'system') return false;
    const r = await tx.query(
      `SELECT email FROM notification_preferences WHERE user_id=$1 AND category=$2`,
      [userId, category],
    );
    return r.rows[0]?.email ?? true;
  }

  // ------------------------------------------------------------ reading

  async list(tx: Tx, q: { unreadOnly: boolean; limit: number; cursor?: string }) {
    const args: unknown[] = [];
    const where: string[] = [];
    if (q.unreadOnly) where.push('read_at IS NULL');
    if (q.cursor) {
      const [t, id] = Buffer.from(q.cursor, 'base64url').toString().split('|');
      if (!t || !id || Number.isNaN(Date.parse(t)))
        throw new DomainError('VALIDATION_FAILED', 422, 'The page cursor is not valid');
      args.push(t, id);
      where.push(`(created_at, id) < ($${args.length - 1}::timestamptz, $${args.length}::uuid)`);
    }
    args.push(q.limit + 1);
    const r = await tx.query(
      `SELECT id, category, title, body, link, read_at, to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
         FROM notifications ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT $${args.length}`,
      args,
    );
    const more = r.rows.length > q.limit;
    const rows = more ? r.rows.slice(0, q.limit) : r.rows;
    const last = rows.at(-1);
    return {
      data: rows.map((x) => ({
        id: x.id,
        category: x.category,
        title: x.title,
        body: x.body,
        link: x.link,
        read: x.read_at !== null,
        createdAt: x.created_at,
      })),
      nextCursor:
        more && last ? Buffer.from(`${last.created_at}|${last.id}`).toString('base64url') : null,
    };
  }

  async unreadCount(tx: Tx): Promise<number> {
    return (await tx.query(`SELECT count(*)::int AS n FROM notifications WHERE read_at IS NULL`))
      .rows[0].n;
  }

  async markRead(tx: Tx, ids: string[] | 'all'): Promise<number> {
    const now = this.clock.now().toISOString();
    const r =
      ids === 'all'
        ? await tx.query(`UPDATE notifications SET read_at=$1 WHERE read_at IS NULL`, [now])
        : await tx.query(
            `UPDATE notifications SET read_at=$1 WHERE read_at IS NULL AND id = ANY($2)`,
            [now, ids],
          );
    return r.rowCount ?? 0;
  }

  // -------------------------------------------------------- preferences

  async preferences(tx: Tx, userId: string) {
    const r = await tx.query(
      `SELECT category, email FROM notification_preferences WHERE user_id=$1`,
      [userId],
    );
    const set = new Map(r.rows.map((x) => [x.category as string, x.email as boolean]));
    return {
      email: Object.fromEntries([
        ...OPTIONAL_EMAIL.map((c) => [c, set.get(c) ?? true]),
        ...MUST_EMAIL.map((c) => [c, true]),
      ]),
      alwaysOn: MUST_EMAIL,
    };
  }

  async setPreferences(tx: Tx, tenantId: string, userId: string, email: Record<string, boolean>) {
    for (const [category, on] of Object.entries(email)) {
      if (MUST_EMAIL.includes(category as Category)) {
        if (on === false)
          throw new DomainError(
            'CANNOT_DISABLE',
            422,
            'Security and billing e-mails cannot be turned off',
            [{ path: `email.${category}`, message: 'Always on', code: 'CANNOT_DISABLE' }],
          );
        continue;
      }
      if (!(OPTIONAL_EMAIL as readonly string[]).includes(category))
        throw new DomainError('VALIDATION_FAILED', 422, `Unknown category "${category}"`);
      await tx.query(
        `INSERT INTO notification_preferences (tenant_id, user_id, category, email, updated_at) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (tenant_id, user_id, category) DO UPDATE SET email=EXCLUDED.email, updated_at=EXCLUDED.updated_at`,
        [tenantId, userId, category, on, this.clock.now().toISOString()],
      );
    }
  }
}
