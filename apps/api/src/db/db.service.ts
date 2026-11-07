import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { type Env, ENV } from '../config/env.js';

export type Tx = pg.PoolClient;

/**
 * The only way application code reaches the database (TRD sections 4.1 and 5.3).
 * Every call runs in one transaction. A tenant call sets app.tenant_id for that transaction only, so a pooled
 * connection can never carry one tenant's context into another request.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  private readonly pool: pg.Pool;

  constructor(@Inject(ENV) env: Env) {
    this.pool = new pg.Pool({ connectionString: env.DATABASE_APP_URL, max: 10 });
  }

  /** Runs work for one tenant. Row-level security hides every other tenant's rows. */
  async forTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error('Invalid tenant id');
    return this.run(fn, tenantId, 15_000);
  }

  /** Runs work with no tenant (sign-in lookups and global tables). Tenant tables return no rows. */
  async withoutTenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run(fn, undefined, 15_000);
  }

  /** Background jobs get a longer statement timeout (5 minutes). */
  async forTenantJob<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error('Invalid tenant id');
    return this.run(fn, tenantId, 300_000);
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  private async run<T>(
    fn: (tx: Tx) => Promise<T>,
    tenantId: string | undefined,
    timeoutMs: number,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('statement_timeout', $1, true)`, [String(timeoutMs)]);
      if (tenantId) await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
