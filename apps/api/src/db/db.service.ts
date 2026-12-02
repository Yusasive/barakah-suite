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

/** What a transaction is allowed to see. Each value is set with set_config(..., true), so it ends with the transaction. */
export interface Scope {
  tenantId?: string;
  /** The signed-in person: lets a user list their own memberships and read their own row. */
  userId?: string;
  /** Sign-in lookup only: exposes the single user row matching this e-mail. */
  authEmail?: string;
  /** Active branch(es) for strict branch isolation (Enterprise branch switcher or branch-scoped staff). */
  branchIds?: string[];
  /** Background jobs get a longer statement timeout (5 minutes instead of 15 seconds). */
  job?: boolean;
}

/**
 * The only way application code reaches the database (TRD sections 4.1 and 5.3).
 * Every call runs in one transaction. Scope values are transaction-local, so a pooled connection can never
 * carry one request's identity into another.
 */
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

  /** Runs work for one tenant. Row-level security hides every other tenant's rows (and other branches when branch-scoped). */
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

  /** Runs work for a signed-in person with no company chosen (listing memberships, profile, sessions). */
  forUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run({ userId }, fn);
  }

  /** Sign-in lookup: the single user row with this e-mail is visible. Nothing else is. */
  forSignIn<T>(email: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run({ authEmail: email }, fn);
  }

  /** Runs work with no identity. Tenant and user tables return no rows. */
  withoutTenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run({}, fn);
  }

  /** Background jobs for a tenant. */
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
