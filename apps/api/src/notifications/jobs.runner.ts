import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { type Env, ENV } from '../config/env.js';
import { Logger } from '../logger/logger.js';
import { EmailDispatcher } from './email.service.js';
import { OutboxPublisher } from './outbox.publisher.js';
import { WorkerDbService } from './worker-db.service.js';

/** Polls the queues in the worker process only (JOBS_ENABLED=true). Overlapping runs are skipped, not stacked. */
@Injectable()
export class JobsRunner implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(WorkerDbService) private readonly worker: WorkerDbService,
    @Inject(OutboxPublisher) private readonly publisher: OutboxPublisher,
    @Inject(EmailDispatcher) private readonly dispatcher: EmailDispatcher,
    @Inject(Logger) private readonly log: Logger,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.JOBS_ENABLED !== 'true' || !this.worker.enabled) return;
    this.timer = setInterval(() => void this.runOnce(), 1000);
    this.log.info({}, 'background jobs started');
  }

  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.publisher.tick();
      await this.dispatcher.tick();
    } catch (err) {
      this.log.error({ err }, 'background job run failed');
    } finally {
      this.running = false;
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
