import { Inject, Injectable } from '@nestjs/common';
import { ErrorReporter } from '../monitoring/error-reporter.js';
import { WorkerDbService } from './worker-db.service.js';

/** Background events waiting longer than this mean the queue is stuck */
const STUCK_MINUTES = 10;

/**
 * Checks the background queues once a minute (OPS-02): how many events and e-mails are waiting, how long the oldest
 * has waited, and how many have failed for good. Saves the figures for the console and reports a problem as an
 * error, so the usual grouping and alerts apply.
 */
@Injectable()
export class HealthCheck {
  private last = 0;
  constructor(
    @Inject(WorkerDbService) private readonly worker: WorkerDbService,
    @Inject(ErrorReporter) private readonly reporter: ErrorReporter,
  ) {}

  async maybeRun(everyMs = 60_000): Promise<void> {
    if (Date.now() - this.last < everyMs) return;
    this.last = Date.now();
    await this.run();
  }

  async run() {
    if (!this.worker.enabled) return null;
    const q = await this.worker.run(async (tx) => {
      const o = (
        await tx.query(
          `SELECT count(*) FILTER (WHERE published_at IS NULL AND NOT dead)::int AS waiting,
                  COALESCE(extract(epoch FROM now() - min(created_at) FILTER (WHERE published_at IS NULL AND NOT dead)) / 60, 0)::int AS oldest_minutes,
                  count(*) FILTER (WHERE dead AND created_at > now() - interval '24 hours')::int AS dead_day,
                  count(*) FILTER (WHERE dead AND created_at > now() - interval '1 hour')::int AS dead_hour
             FROM outbox_events WHERE published_at IS NULL OR created_at > now() - interval '24 hours'`,
        )
      ).rows[0];
      const m = (
        await tx.query(
          `SELECT count(*) FILTER (WHERE status IN ('queued', 'failed'))::int AS waiting,
                  count(*) FILTER (WHERE status = 'dead' AND created_at > now() - interval '24 hours')::int AS dead_day,
                  count(*) FILTER (WHERE status = 'dead' AND created_at > now() - interval '1 hour')::int AS dead_hour
             FROM email_log WHERE status IN ('queued', 'failed', 'dead')`,
        )
      ).rows[0];
      return { outbox: o, email: m };
    });
    const figures = {
      events: {
        waiting: q.outbox.waiting as number,
        oldestMinutes: q.outbox.oldest_minutes as number,
        failedToday: q.outbox.dead_day as number,
      },
      emails: { waiting: q.email.waiting as number, failedToday: q.email.dead_day as number },
    };
    await this.reporter.saveHealth('queues', figures);
    if (figures.events.oldestMinutes >= STUCK_MINUTES)
      await this.reporter.record({
        source: 'system',
        name: 'QueueStuck',
        message: `Background events have waited ${figures.events.oldestMinutes} minutes (${figures.events.waiting} waiting)`,
        location: 'background events queue',
      });
    if (q.email.dead_hour > 0)
      await this.reporter.record({
        source: 'system',
        name: 'EmailFailed',
        message: `${q.email.dead_hour} e-mails could not be delivered after every retry in the last hour`,
        location: 'e-mail queue',
      });
    await this.reporter.prune();
    return figures;
  }
}
