import { Inject, Injectable } from '@nestjs/common';
import { CORE_MODULES, FREE_BOOKS, FREE_PLAN_KEY } from '../billing/plans.js';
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

  readOnly: boolean;
  /**
   * A paid plan ran out (past its grace days, or cancelled): nothing works except billing, until the business
   * renews or picks another plan. The plan itself is kept, not downgraded.
   */
  paused: boolean;
}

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
        paused: false,
      };
    const state = effectiveState(
      {
        status: row.status,
        trialEndsAt: row.trial_ends_at,
        currentPeriodEnd: row.current_period_end,
        graceDays: row.grace_days,
        cancelAtPeriodEnd: row.cancel_at_period_end,
        free: row.plan_tier === 'free',
      },
      this.clock.now(),
    );
    // A trial that has ended drops to Free Bookkeeping straight away: the billing job records the change,
    // and until it runs the company already works as if it had.
    if (row.status === 'trialing' && state.status === 'expired')
      return {
        planKey: FREE_PLAN_KEY,
        modules: new Set(FREE_BOOKS),
        features: { multi_currency: false, api_access: false, multi_branch: false },
        userLimit: 1,
        state: { status: 'active', readOnly: false, graceEndsAt: null, daysLeft: null },
        readOnly: false,
        paused: false,
      };
    const paused =
      row.plan_tier !== 'free' && (state.status === 'expired' || state.status === 'cancelled');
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
      paused,
    };
  }

  async modulesFor(tenantId: string): Promise<ReadonlySet<string>> {
    return (await this.snapshot(tenantId)).modules;
  }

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

  async userCount(tx: Tx, excludeInvitationId?: string): Promise<number> {
    const r = await tx.query(
      `SELECT (SELECT count(*) FROM tenant_users WHERE status IN ('active','invited'))::int +
              (SELECT count(*) FROM invitations WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() AND ($1::uuid IS NULL OR id <> $1))::int AS n`,
      [excludeInvitationId ?? null],
    );
    return r.rows[0].n;
  }
}

const SNAPSHOT_SQL = `SELECT s.status, s.trial_ends_at, s.current_period_end, s.grace_days, s.cancel_at_period_end, p.key AS plan_key, p.tier AS plan_tier, p.modules, p.features, p.user_limit
  FROM subscriptions s JOIN plan_versions pv ON pv.id = s.plan_version_id JOIN plans p ON p.id = pv.plan_id`;
