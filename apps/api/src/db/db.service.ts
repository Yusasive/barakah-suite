import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { currentContext } from '../common/request-context.js';
import { survivePoolErrors } from './pool-errors.js';
import { type Env, ENV } from '../config/env.js';

export type Tx = pg.PoolClient;

const UUID = /^[0-9a-f-]{36}$/i;
const need = (v: string, what: string) => {
  if (!UUID.test(v)) throw new Error(`Invalid ${what}`);
  return v;
};

export interface Scope {
  tenantId?: string;

  userId?: string;

  authEmail?: string;

  branchIds?: string[];

  job?: boolean;
}

@Injectable()
export class DbService implements OnModuleDestroy {
  private readonly pool: pg.Pool;

  constructor(@Inject(ENV) env: Env) {
    this.pool = new pg.Pool({
      connectionString: env.DATABASE_APP_URL,
      max: env.DB_POOL_MAX ?? 25,
      idleTimeoutMillis: 30_000,
    });
    survivePoolErrors(this.pool, 'app');
  }

  forTenant<T>(
    tenantId: string,
    fn: (tx: Tx) => Promise<T>,
    extra: Omit<Scope, 'tenantId'> = {},
  ): Promise<T> {
    const rc = currentContext();
    const branchIds =
      extra.branchIds !== undefined
        ? extra.branchIds
        : !extra.job && rc?.branchScope && rc.branchScope !== 'all' && rc.branchScope.length > 0
          ? rc.branchScope
          : undefined;
    const userId = extra.userId ?? (branchIds ? rc?.userId : undefined);
    return this.run({ ...extra, tenantId, userId, branchIds }, fn);
  }

  forUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run({ userId }, fn);
  }

  forSignIn<T>(email: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run({ authEmail: email }, fn);
  }

  withoutTenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run({}, fn);
  }

  forTenantJob<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run({ tenantId, job: true }, fn);
  }

  async run<T>(scope: Scope, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (scope.tenantId) need(scope.tenantId, 'tenant id');
    if (scope.userId) need(scope.userId, 'user id');
    if (scope.branchIds) {
      for (const b of scope.branchIds) need(b, 'branch id');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Batch all transaction-local GUC settings into a single round-trip instead of 2–4 sequential queries.
      const cfg: Array<[string, string]> = [['statement_timeout', scope.job ? '300000' : '15000']];
      if (scope.tenantId) cfg.push(['app.tenant_id', scope.tenantId]);
      if (scope.userId) cfg.push(['app.user_id', scope.userId]);
      if (scope.authEmail) cfg.push(['app.auth_email', scope.authEmail.toLowerCase()]);
      if (scope.branchIds && scope.branchIds.length > 0) {
        cfg.push(['app.branch_ids', scope.branchIds.join(',')]);
      }
      const exprs = cfg.map((_, i) => `set_config($${i * 2 + 1}, $${i * 2 + 2}, true)`).join(', ');
      await client.query(`SELECT ${exprs}`, cfg.flat());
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

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
