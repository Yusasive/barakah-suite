import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../common/clock.js';
import { DbService } from '../db/db.service.js';
import { Logger } from '../logger/logger.js';
import { NotificationHandlers } from './handlers.js';
import { MAX_ATTEMPTS, RETRY_DELAYS_MS } from './email.service.js';
import { WorkerDbService } from './worker-db.service.js';

/**
 * Publishes domain events (TRD 7.14). An event is leased for 60 seconds, handled in its own company's scope, and marked
 * published in the SAME transaction as the notifications it creates, so a crash never duplicates or loses one.
 * A handler that keeps failing is retried with growing delays and finally parked as dead for a human to look at.
 */
@Injectable()
export class OutboxPublisher {
  constructor(
    @Inject(WorkerDbService) private readonly worker: WorkerDbService,
    @Inject(DbService) private readonly db: DbService,
    @Inject(NotificationHandlers) private readonly handlers: NotificationHandlers,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Logger) private readonly log: Logger,
  ) {}

  async tick(limit = 50): Promise<{ published: number; failed: number; dead: number }> {
    if (!this.worker.enabled) return { published: 0, failed: 0, dead: 0 };
    const now = this.clock.now();
    const claimed = await this.worker.run((tx) =>
      tx.query(
        `UPDATE outbox_events SET locked_until=$2, attempts=attempts+1
          WHERE id IN (SELECT id FROM outbox_events WHERE published_at IS NULL AND NOT dead AND (locked_until IS NULL OR locked_until < $1)
                        ORDER BY id LIMIT $3 FOR UPDATE SKIP LOCKED)
          RETURNING id, tenant_id, event_type, aggregate_id, payload, attempts`,
        [now.toISOString(), new Date(now.getTime() + 60_000).toISOString(), limit],
      ),
    );
    const out = { published: 0, failed: 0, dead: 0 };
    for (const e of claimed.rows) {
      try {
        await this.db.forTenant(e.tenant_id, async (tx) => {
          await this.handlers.handle(tx, {
            id: Number(e.id),
            tenantId: e.tenant_id,
            type: e.event_type,
            aggregateId: e.aggregate_id,
            payload: e.payload,
          });
          await tx.query(
            `UPDATE outbox_events SET published_at=$2, locked_until=NULL, last_error=NULL WHERE id=$1 AND published_at IS NULL`,
            [e.id, this.clock.now().toISOString()],
          );
        });
        out.published++;
      } catch (err) {
        const dead = e.attempts >= MAX_ATTEMPTS;
        const retryAt = new Date(
          this.clock.now().getTime() +
            (RETRY_DELAYS_MS[Math.min(e.attempts, MAX_ATTEMPTS) - 1] ?? RETRY_DELAYS_MS.at(-1)!),
        ).toISOString();
        await this.worker.run((tx) =>
          tx.query(`UPDATE outbox_events SET dead=$2, locked_until=$3, last_error=$4 WHERE id=$1`, [
            e.id,
            dead,
            retryAt,
            String(err instanceof Error ? err.message : err).slice(0, 300),
          ]),
        );
        this.log.error(
          { eventId: String(e.id), attempts: e.attempts },
          dead ? 'event parked as dead' : 'event handling failed, will retry',
        );
        dead ? out.dead++ : out.failed++;
      }
    }
    return out;
  }
}
