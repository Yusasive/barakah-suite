import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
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
    this.pool = new pg.Pool({ connectionString: env.DATABASE_APP_URL, max: 10 });
    survivePoolErrors(this.pool, 'app');
  }

  /** Runs work for one tenant. Row-level security hides every other tenant's rows. */
  forTenant<T>(
    tenantId: string,
    fn: (tx: Tx) => Promise<T>,
    extra: Omit<Scope, 'tenantId'> = {},
  ): Promise<T> {
    return this.run({ ...extra, tenantId }, fn);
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
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('statement_timeout', $1, true)`, [
        scope.job ? '300000' : '15000',
      ]);
      if (scope.tenantId)
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [scope.tenantId]);
      if (scope.userId)
        await client.query(`SELECT set_config('app.user_id', $1, true)`, [scope.userId]);
      if (scope.authEmail)
        await client.query(`SELECT set_config('app.auth_email', $1, true)`, [
          scope.authEmail.toLowerCase(),
        ]);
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
