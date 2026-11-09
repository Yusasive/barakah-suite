import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { survivePoolErrors } from '../db/pool-errors.js';
import { type Env, ENV } from '../config/env.js';
import type { Tx } from '../db/db.service.js';

/**
 * The background worker's own connection. Its database role can see only the two cross-company queues (outbox and
 * e-mail log), so a bug in a job cannot read company data. Real company work always goes through DbService with a scope.
 */
@Injectable()
export class WorkerDbService implements OnModuleDestroy {
  private readonly pool?: pg.Pool;

  constructor(@Inject(ENV) env: Env) {
    if (env.DATABASE_WORKER_URL)
      this.pool = new pg.Pool({ connectionString: env.DATABASE_WORKER_URL, max: 4 });
    if (this.pool) survivePoolErrors(this.pool, 'worker');
  }

  get enabled(): boolean {
    return !!this.pool;
  }

  async run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!this.pool) throw new Error('The worker database is not configured');
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}
