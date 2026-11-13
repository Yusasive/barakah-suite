import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { DbService, type Tx } from '../db/db.service.js';
import { EmailSender, type EmailMessage } from '../auth/email-sender.js';
import { Logger } from '../logger/logger.js';
import { WorkerDbService } from './worker-db.service.js';

/** Delay before each retry (PRD NOTIF-002, TRD 7.13): five attempts in all, then the message is parked as dead. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 12 * 3_600_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length;
const clip = (s: string) => s.replace(/https?:\/\/\S+/g, '[link]').slice(0, 300);

/**
 * Sends e-mails that carry a secret link (verification, reset, invitation) straight away and records only that it happened.
 * The body, which holds the secret, is never stored. Failure never breaks the caller; the person can ask for another.
 */
@Injectable()
export class MailService {
  constructor(
    @Inject(EmailSender) private readonly sender: EmailSender,
    @Inject(DbService) private readonly db: DbService,
    @Inject(Logger) private readonly log: Logger,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** The company this message is sent for, named in its footer. The logo in the header is always Barakah Suite's own. */
  private async brandOf(tenantId: string): Promise<EmailMessage['brand'] | undefined> {
    try {
      return await this.db.forTenant(tenantId, async (tx) => {
        const r = (await tx.query(`SELECT name FROM tenants WHERE id=$1`, [tenantId])).rows[0];
        return r ? { name: r.name as string } : undefined;
      });
    } catch {
      return undefined; // branding is decoration: never stop a message for it
    }
  }

  async send(
    msg: EmailMessage,
    scope: { tenantId?: string | null; userId?: string | null } = {},
  ): Promise<boolean> {
    let status: 'sent' | 'failed' = 'sent';
    let messageId: string | undefined;
    let error: string | undefined;
    try {
      const brand = msg.brand ?? (scope.tenantId ? await this.brandOf(scope.tenantId) : undefined);
      messageId = (await this.sender.send(brand ? { ...msg, brand } : msg))?.messageId;
    } catch (e) {
      status = 'failed';
      error = clip(e instanceof Error ? e.message : String(e));
      this.log.error({ kind: msg.kind, to: msg.to, err: error }, 'e-mail could not be sent');
    }
    try {
      const now = this.clock.now().toISOString();
      const insert = (tx: Tx) =>
        tx.query(
          `INSERT INTO email_log (id, tenant_id, user_id, to_email, kind, subject, status, attempts, next_attempt_at, provider_message_id, last_error, sent_at)
           VALUES ($1, CASE WHEN $2::boolean THEN $3::uuid ELSE NULLIF(current_setting('app.tenant_id', true), '')::uuid END, $4,$5,$6,$7,$8,1,$9,$10,$11,$12)`,
          [
            randomUUID(),
            scope.tenantId !== undefined,
            scope.tenantId ?? null,
            scope.userId ?? null,
            msg.to,
            msg.kind,
            msg.subject,
            status,
            now,
            messageId ?? null,
            error ?? null,
            status === 'sent' ? now : null,
          ],
        );
      if (scope.tenantId) await this.db.forTenant(scope.tenantId, insert);
      else await this.db.withoutTenant(insert);
    } catch (e) {
      this.log.error({ err: e }, 'could not record e-mail delivery');
    }
    return status === 'sent';
  }
}

/** Queued notification e-mails (no secrets in them). The dispatcher sends them with retries. */
@Injectable()
export class EmailQueueService {
  constructor(@Inject(Clock) private readonly clock: Clock) {}

  async enqueue(
    tx: Tx,
    e: {
      tenantId: string;
      userId?: string;
      to: string;
      kind: string;
      subject: string;
      body: string;
    },
  ): Promise<string> {
    const id = randomUUID();
    await tx.query(
      `INSERT INTO email_log (id, tenant_id, user_id, to_email, kind, subject, body, status, next_attempt_at) VALUES ($1,$2,$3,$4,$5,$6,$7,'queued',$8)`,
      [
        id,
        e.tenantId,
        e.userId ?? null,
        e.to,
        e.kind,
        e.subject,
        e.body,
        this.clock.now().toISOString(),
      ],
    );
    return id;
  }
}

@Injectable()
export class EmailDispatcher {
  constructor(
    @Inject(WorkerDbService) private readonly worker: WorkerDbService,
    @Inject(EmailSender) private readonly sender: EmailSender,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Logger) private readonly log: Logger,
  ) {}

  /** Claims due messages with a short lease (so two workers never send the same one), sends them, and records the outcome. */
  async tick(limit = 20): Promise<{ sent: number; failed: number; dead: number }> {
    if (!this.worker.enabled) return { sent: 0, failed: 0, dead: 0 };
    const now = this.clock.now();
    const lease = new Date(now.getTime() + 60_000).toISOString();
    const claimed = await this.worker.run((tx) =>
      tx.query(
        `UPDATE email_log SET locked_until=$2, attempts=attempts+1
          WHERE id IN (SELECT id FROM email_log WHERE status IN ('queued','failed') AND next_attempt_at <= $1 AND (locked_until IS NULL OR locked_until < $1)
                        ORDER BY next_attempt_at LIMIT $3 FOR UPDATE SKIP LOCKED)
          RETURNING id, to_email, kind, subject, body, attempts`,
        [now.toISOString(), lease, limit],
      ),
    );
    const out = { sent: 0, failed: 0, dead: 0 };
    for (const m of claimed.rows) {
      try {
        const res = await this.sender.send({
          to: m.to_email,
          kind: 'notification',
          token: '',
          subject: m.subject,
          text: m.body,
        });
        await this.worker.run((tx) =>
          tx.query(
            `UPDATE email_log SET status='sent', sent_at=$2, body=NULL, locked_until=NULL, last_error=NULL, provider_message_id=$3 WHERE id=$1`,
            [
              m.id,
              this.clock.now().toISOString(),
              (res as { messageId?: string } | undefined)?.messageId ?? null,
            ],
          ),
        );
        out.sent++;
      } catch (e) {
        const dead = m.attempts >= MAX_ATTEMPTS;
        const next = new Date(
          this.clock.now().getTime() +
            (RETRY_DELAYS_MS[Math.min(m.attempts, MAX_ATTEMPTS) - 1] ?? RETRY_DELAYS_MS.at(-1)!),
        ).toISOString();
        await this.worker.run((tx) =>
          tx.query(
            `UPDATE email_log SET status=$2, next_attempt_at=$3, locked_until=NULL, last_error=$4 WHERE id=$1`,
            [
              m.id,
              dead ? 'dead' : 'failed',
              next,
              clip(e instanceof Error ? e.message : String(e)),
            ],
          ),
        );
        this.log.warn(
          { id: m.id, attempts: m.attempts, err: e instanceof Error ? e.message : String(e) },
          'e-mail delivery failed',
        );
        dead ? out.dead++ : out.failed++;
      }
    }
    return out;
  }

  /** A provider reports a bounce: flag the message so nobody keeps mailing a dead address (PRD NOTIF-002). */
  async markBounced(providerMessageId: string): Promise<boolean> {
    const r = await this.worker.run((tx) =>
      tx.query(`UPDATE email_log SET status='bounced' WHERE provider_message_id=$1 RETURNING id`, [
        providerMessageId,
      ]),
    );
    return (r.rowCount ?? 0) > 0;
  }
}
