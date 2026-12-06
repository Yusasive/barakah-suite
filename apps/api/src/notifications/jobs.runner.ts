import {
  Inject,
  Injectable,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { type Env, ENV } from '../config/env.js';
import { Logger } from '../logger/logger.js';
import { EmailDispatcher } from './email.service.js';
import { OutboxPublisher } from './outbox.publisher.js';
import { WorkerDbService } from './worker-db.service.js';
import { HealthCheck } from './health-check.js';
import { ErrorReporter } from '../monitoring/error-reporter.js';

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
    @Inject(HealthCheck) private readonly health: HealthCheck,
    @Optional() @Inject(ErrorReporter) private readonly reporter?: ErrorReporter,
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
      await this.health.maybeRun();
    } catch (err) {
      this.log.error({ err }, 'background job run failed');
      this.reporter?.capture({ source: 'worker', error: err, location: 'background jobs' });
    } finally {
      this.running = false;
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
