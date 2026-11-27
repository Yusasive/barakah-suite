import { Inject, Injectable } from '@nestjs/common';
import { CORE_MODULES } from '../billing/plans.js';
import { effectiveState, type Effective } from '../billing/subscription.logic.js';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';

export interface Entitlements {
  planKey: string | null;
  modules: ReadonlySet<string>;
  features: { multi_currency: boolean; api_access: boolean; multi_branch: boolean };
  userLimit: number | null;
  state: Effective | null;
  /** View and export only: the trial or subscription has lapsed (PRD BILL-009). */
  readOnly: boolean;
}

/**
 * What a company's plan allows (PRD BILL-002, RBAC-005): the modules it includes, its user limit, and whether it may still
 * write. Read from the database on every request, with the state worked out from dates so a late background job cannot grant access.
 */
@Injectable()
export class EntitlementsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async snapshot(tenantId: string): Promise<Entitlements> {
    const row = await this.db.forTenant(
      tenantId,
      async (tx) => (await tx.query(SNAPSHOT_SQL)).rows[0],
    );
    return this.fromRow(row);
  }

  /** Same as snapshot(), but reuses an existing tenant-scoped transaction so guards pay one transaction instead of two. */
  async snapshotInTx(tx: Tx): Promise<Entitlements> {
    const row = (await tx.query(SNAPSHOT_SQL)).rows[0];
    return this.fromRow(row);
  }

  fromRow(row: Record<string, any> | undefined): Entitlements {
    // No subscription at all should never happen. If it does, the company gets the core screens and nothing it can write to.
    if (!row)
      return {
        planKey: null,
        modules: new Set(CORE_MODULES),
        features: { multi_currency: false, api_access: false, multi_branch: false },
        userLimit: null,
        state: null,
        readOnly: true,
      };
    const state = effectiveState(
      {
        status: row.status,
        trialEndsAt: row.trial_ends_at,
        currentPeriodEnd: row.current_period_end,
        graceDays: row.grace_days,
        cancelAtPeriodEnd: row.cancel_at_period_end,
      },
      this.clock.now(),
    );
    return {
      planKey: row.plan_key,
      modules: new Set([...CORE_MODULES, ...(row.modules as string[])]),
      features: {
        multi_currency: !!row.features?.multi_currency,
        api_access: !!row.features?.api_access,
        multi_branch:
          !!row.features?.multi_branch ||
          (typeof row.plan_key === 'string' && row.plan_key.startsWith('enterprise')),
      },
      userLimit: row.user_limit,
      state,
      readOnly: state.readOnly,
    };
  }

  async modulesFor(tenantId: string): Promise<ReadonlySet<string>> {
    return (await this.snapshot(tenantId)).modules;
  }

  /** Counts people and open invitations against the plan's user limit (PRD BILL-002). Runs in the caller's transaction. */
  async assertCanAddUser(tx: Tx, opts: { excludeInvitationId?: string } = {}): Promise<void> {
    // Serialises concurrent invitations for one company, so two at once cannot both take the last seat.
    await tx.query(`SELECT id FROM subscriptions FOR UPDATE`);
    const e = this.fromRow((await tx.query(SNAPSHOT_SQL)).rows[0]);
    if (e.userLimit === null) return;
    const used = await this.userCount(tx, opts.excludeInvitationId);
    if (used >= e.userLimit) {
      throw new DomainError(
        'USER_LIMIT_REACHED',
        402,
        `Your plan allows ${e.userLimit} user${e.userLimit === 1 ? '' : 's'} and all are in use. Upgrade to add more people`,
      );
    }
  }

  /** Active and invited members, plus invitations still waiting. */
  async userCount(tx: Tx, excludeInvitationId?: string): Promise<number> {
    const r = await tx.query(
      `SELECT (SELECT count(*) FROM tenant_users WHERE status IN ('active','invited'))::int +
              (SELECT count(*) FROM invitations WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() AND ($1::uuid IS NULL OR id <> $1))::int AS n`,
      [excludeInvitationId ?? null],
    );
    return r.rows[0].n;
  }
}

const SNAPSHOT_SQL = `SELECT s.status, s.trial_ends_at, s.current_period_end, s.grace_days, s.cancel_at_period_end, p.key AS plan_key, p.modules, p.features, p.user_limit
  FROM subscriptions s JOIN plan_versions pv ON pv.id = s.plan_version_id JOIN plans p ON p.id = pv.plan_id`;
