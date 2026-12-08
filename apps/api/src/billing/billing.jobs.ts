import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { type Env, ENV } from '../config/env.js';
import { DbService } from '../db/db.service.js';
import { Logger } from '../logger/logger.js';
import { WorkerDbService } from '../notifications/worker-db.service.js';
import { EventsService } from '../workflow/events.service.js';
import { BillingService } from './billing.service.js';
import { FREE_PLAN_KEY } from './plans.js';
import { effectiveState, reminderKind } from './subscription.logic.js';

const DAY = 86_400_000;
const RECONCILE_AFTER_MS = 15 * 60_000; // give the webhook time to arrive first
const VOID_AFTER_MS = 7 * DAY;
const STALE_REMINDER_MS = 30 * DAY; // a long-dead anchor (an old trial) gets no reminders

export interface BillingTickResult {
  transitions: number;
  reminders: number;
  reconciled: number;
  voided: number;
}

@Injectable()
export class BillingJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(WorkerDbService) private readonly worker: WorkerDbService,
    @Inject(DbService) private readonly db: DbService,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EventsService) private readonly events: EventsService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Logger) private readonly log: Logger,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.JOBS_ENABLED !== 'true' || !this.worker.enabled) return;
    this.timer = setInterval(
      () => void this.tick().catch((err) => this.log.error({ err }, 'billing job failed')),
      60_000,
    );
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<BillingTickResult> {
    const out: BillingTickResult = { transitions: 0, reminders: 0, reconciled: 0, voided: 0 };
    if (this.running) return out;
    this.running = true;
    try {
      const now = this.clock.now();
      const { subs, open } = await this.worker.run(async (tx) => ({
        subs: (
          await tx.query(
            `SELECT s.tenant_id, s.id, s.status, s.trial_ends_at, s.current_period_end, s.grace_days, s.cancel_at_period_end, p.tier AS plan_tier
               FROM subscriptions s JOIN plan_versions pv ON pv.id = s.plan_version_id JOIN plans p ON p.id = pv.plan_id`,
          )
        ).rows,
        open: (
          await tx.query(
            `SELECT tenant_id, reference, created_at FROM billing_invoices WHERE status = 'open'`,
          )
        ).rows,
      }));

      for (const s of subs) {
        try {
          const state = {
            status: s.status,
            trialEndsAt: s.trial_ends_at,
            currentPeriodEnd: s.current_period_end,
            graceDays: s.grace_days,
            cancelAtPeriodEnd: s.cancel_at_period_end,
            free: s.plan_tier === 'free',
          };
          const eff = effectiveState(state, now);
          // a trial that has ended becomes Free Bookkeeping rather than locking the company out
          if (s.status === 'trialing' && eff.status === 'expired') {
            if (await this.downgradeToFree(s.tenant_id, s.id)) out.transitions++;
            continue;
          }
          if (eff.status !== s.status && eff.status !== 'active' && eff.status !== 'trialing') {
            if (
              await this.persistTransition(s.tenant_id, s.id, s.status, eff.status, eff.graceEndsAt)
            )
              out.transitions++;
          }
          const anchor = s.status === 'trialing' ? s.trial_ends_at : s.current_period_end;
          if (
            anchor &&
            now.getTime() - new Date(anchor).getTime() < STALE_REMINDER_MS &&
            eff.status !== 'cancelled'
          ) {
            const kind = reminderKind(now, new Date(anchor));
            if (
              kind &&
              (await this.remind(s.tenant_id, kind, new Date(anchor), s.status === 'trialing'))
            )
              out.reminders++;
          }
        } catch (err) {
          this.log.error({ err, tenantId: s.tenant_id }, 'billing job failed for one company');
        }
      }

      for (const inv of open) {
        const age = now.getTime() - new Date(inv.created_at).getTime();
        try {
          if (age >= VOID_AFTER_MS) {
            await this.db.forTenantJob(inv.tenant_id, (tx) =>
              tx.query(
                `UPDATE billing_invoices SET status='void' WHERE reference=$1 AND status='open'`,
                [inv.reference],
              ),
            );
            out.voided++;
          } else if (age >= RECONCILE_AFTER_MS) {
            const r = await this.billing.settle(inv.reference);
            if (r.outcome === 'applied') out.reconciled++;
          }
        } catch (err) {
          this.log.warn(
            { err, reference: inv.reference },
            'could not reconcile an invoice; will try again',
          );
        }
      }
      return out;
    } finally {
      this.running = false;
    }
  }

  private downgradeToFree(tenantId: string, id: string): Promise<boolean> {
    return this.db.forTenantJob(tenantId, async (tx) => {
      const free = (
        await tx.query(
          `SELECT pv.id, p.name FROM plans p JOIN plan_versions pv ON pv.plan_id = p.id AND pv.is_current
            WHERE p.key = $1 AND p.is_active`,
          [FREE_PLAN_KEY],
        )
      ).rows[0];
      if (!free) {
        this.log.warn({ tenantId }, 'no free plan to move an ended trial to');
        return false;
      }
      const now = this.clock.now().toISOString();
      const r = await tx.query(
        `UPDATE subscriptions
            SET plan_version_id=$2, status='active', billing_period='monthly',
                current_period_start=$3, current_period_end=NULL,
                pending_plan_version_id=NULL, pending_billing_period=NULL,
                cancel_at_period_end=false, version=version+1, updated_at=$3
          WHERE id=$1 AND status='trialing' RETURNING id`,
        [id, free.id, now],
      );
      if (!r.rowCount) return false; // a payment got there first
      await this.audit.record(tx, {
        actorType: 'system',
        actorId: null,
        module: 'billing',
        action: 'trial_ended_downgraded',
        category: 'financial',
        entityType: 'subscription',
        entityId: id,
        summary: `Trial ended; moved to ${free.name as string}`,
        changes: { status: { from: 'trialing', to: 'active' }, plan: { to: free.name } },
      });
      await this.events.emit(tx, {
        type: 'billing.status_changed',
        aggregateType: 'subscription',
        aggregateId: id,
        payload: { from: 'trialing', to: 'active', downgradedTo: FREE_PLAN_KEY, graceEndsAt: null },
      });
      return true;
    });
  }

  private persistTransition(
    tenantId: string,
    id: string,
    from: string,
    to: string,
    graceEndsAt: Date | null,
  ): Promise<boolean> {
    return this.db.forTenantJob(tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE subscriptions SET status=$2, version=version+1, updated_at=$3 WHERE id=$1 AND status=$4 RETURNING id`,
        [id, to, this.clock.now().toISOString(), from],
      );
      if (!r.rowCount) return false; // someone else (a payment) changed it first
      await this.audit.record(tx, {
        actorType: 'system',
        actorId: null,
        module: 'billing',
        action: 'status_changed',
        category: 'financial',
        entityType: 'subscription',
        entityId: id,
        summary: `Subscription is now ${to}`,
        changes: { status: { from, to } },
      });
      await this.events.emit(tx, {
        type: 'billing.status_changed',
        aggregateType: 'subscription',
        aggregateId: id,
        payload: { from, to, graceEndsAt: graceEndsAt?.toISOString() ?? null },
      });
      return true;
    });
  }

  private remind(tenantId: string, kind: string, anchor: Date, trial: boolean): Promise<boolean> {
    return this.db.forTenantJob(tenantId, async (tx) => {
      const day = anchor.toISOString().slice(0, 10);
      const r = await tx.query(
        `INSERT INTO billing_reminders (tenant_id, kind, anchor) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING kind`,
        [tenantId, kind, day],
      );
      if (!r.rowCount) return false;
      await this.events.emit(tx, {
        type: 'billing.reminder',
        aggregateType: 'subscription',
        aggregateId: tenantId,
        payload: { kind, anchor: day, trial },
      });
      return true;
    });
  }
}
