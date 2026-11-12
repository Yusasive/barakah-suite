import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { type Env, ENV } from '../../config/env.js';
import { survivePoolErrors } from '../../db/pool-errors.js';

export type PTx = pg.PoolClient;

/**
 * The platform realm's only door to the database: its own role (barakah_platform), which can read across tenants and
 * write only the staff tables. It is a different pool from the one tenant requests use, so the two never mix.
 */
@Injectable()
export class PlatformDbService implements OnModuleDestroy {
  private readonly pool?: pg.Pool;
  constructor(@Inject(ENV) env: Env) {
    if (env.DATABASE_PLATFORM_URL && env.PLATFORM_JWT_SECRET) {
      this.pool = new pg.Pool({ connectionString: env.DATABASE_PLATFORM_URL, max: 5 });
      survivePoolErrors(this.pool, 'platform');
    }
  }

  get enabled(): boolean {
    return Boolean(this.pool);
  }

  /** One transaction on the platform connection. */
  async tx<T>(fn: (tx: PTx) => Promise<T>): Promise<T> {
    if (!this.pool) throw new Error('The platform database is not configured');
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SET LOCAL statement_timeout = '15s'`);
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
