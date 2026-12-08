import { FREE_PLAN_KEY } from './plans.js';
import { ErrorReporter } from '../monitoring/error-reporter.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { redact } from '../audit/redact.js';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';
import { DbService, type Tx } from '../db/db.service.js';
import { Logger } from '../logger/logger.js';
import { EventsService } from '../workflow/events.service.js';
import { EntitlementsService } from '../access/entitlements.service.js';
import { GatewayError, PaymentGateway, type VerifiedTransaction } from './payment-gateway.js';
import {
  effectiveState,
  type Period,
  periodEnd,
  planChange,
  priceFor,
  type SubState,
} from './subscription.logic.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

export interface BillingActor {
  userId: string;
  tenantId: string;
}

interface VersionRow {
  version_id: string;
  plan_id: string;
  key: string;
  name: string;
  tier: string;
  description: string | null;
  user_limit: number | null;
  modules: string[];
  features: Record<string, boolean>;
  monthly_price: string;
  yearly_price: string;
  partner_monthly_price: string;
  partner_yearly_price: string;
}
const VERSION_SQL = `SELECT pv.id AS version_id, p.id AS plan_id, p.key, p.name, p.tier, p.description, p.user_limit, p.modules, p.features,
    pv.monthly_price, pv.yearly_price, pv.partner_monthly_price, pv.partner_yearly_price
  FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id`;
const prices = (v: VersionRow) => ({
  monthly: BigInt(v.monthly_price),
  yearly: BigInt(v.yearly_price),
});
const partnerPrices = (v: VersionRow) => ({
  monthly: BigInt(v.partner_monthly_price),
  yearly: BigInt(v.partner_yearly_price),
});

export const newReference = (tenantId: string) =>
  `bsb-${tenantId}-${randomBytes(6).toString('hex')}`;
export function tenantOfReference(ref: string): string | null {
  const m =
    /^bsb-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-[0-9a-f]{12}$/i.exec(ref);
  return m ? m[1]!.toLowerCase() : null;
}

export type SettleOutcome =
  | { outcome: 'applied'; invoiceId: string }
  | { outcome: 'already_paid' | 'ignored' | 'pending' | 'not_paid'; note?: string }
  | { outcome: 'rejected'; note: string };

@Injectable()
export class BillingService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PaymentGateway) private readonly gateway: PaymentGateway,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EventsService) private readonly events: EventsService,
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Logger) private readonly log: Logger,
    @Inject(ENV) private readonly env: Env,
    @Optional() @Inject(ErrorReporter) private readonly reporter?: ErrorReporter,
  ) {}

  // ================================================================== plans

  async listPlans() {
    const r = await this.db.withoutTenant((tx) =>
      tx.query<VersionRow & { sort_order: number }>(
        `${VERSION_SQL} WHERE pv.is_current AND p.is_active ORDER BY p.sort_order`,
      ),
    );
    return {
      plans: r.rows.map((v) => ({
        key: v.key,
        name: v.name,
        tier: v.tier,
        description: v.description,
        userLimit: v.user_limit,
        modules: v.modules,
        features: v.features,
        monthlyPrice: v.monthly_price,
        yearlyPrice: v.yearly_price,
        yearlySavings: (BigInt(v.monthly_price) * 12n - BigInt(v.yearly_price)).toString(),
        currency: 'NGN',
      })),
    };
  }

  private async currentVersion(tx: Tx, planKey: string): Promise<VersionRow> {
    const r = await tx.query<VersionRow>(
      `${VERSION_SQL} WHERE p.key=$1 AND p.is_active AND pv.is_current`,
      [planKey],
    );
    if (!r.rows[0]) throw fail('PLAN_NOT_FOUND', 404, 'That plan does not exist or is not on sale');
    return r.rows[0];
  }
  private async versionById(tx: Tx, id: string): Promise<VersionRow> {
    return (await tx.query<VersionRow>(`${VERSION_SQL} WHERE pv.id=$1`, [id])).rows[0]!;
  }

  // ============================================================ subscription

  async getSubscription(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const s = (
        await tx.query(
          `SELECT s.*, (SELECT p.tier FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id WHERE pv.id = s.plan_version_id) AS plan_tier FROM subscriptions s`,
        )
      ).rows[0];
      if (!s) throw fail('NO_SUBSCRIPTION', 404, 'This company has no subscription');
      let eff = effectiveState(this.subState(s), this.clock.now());
      // A trial that has ended is on Free Bookkeeping, even before the billing job records the move.
      const trialOver = s.status === 'trialing' && eff.status === 'expired';
      const v = trialOver
        ? await this.currentVersion(tx, FREE_PLAN_KEY)
        : await this.versionById(tx, s.plan_version_id);
      if (trialOver) eff = { status: 'active', readOnly: false, graceEndsAt: null, daysLeft: null };
      const pending = s.pending_plan_version_id
        ? await this.versionById(tx, s.pending_plan_version_id)
        : null;
      return {
        status: eff.status,
        readOnly: eff.readOnly,
        // a lapsed paid plan: everything but billing is paused until it is renewed or changed
        paused: v.tier !== 'free' && (eff.status === 'expired' || eff.status === 'cancelled'),
        trialEnded: trialOver,
        daysLeft: eff.daysLeft,
        graceEndsAt: eff.graceEndsAt,
        plan: {
          key: v.key,
          name: v.name,
          tier: v.tier,
          userLimit: v.user_limit,
          modules: v.modules,
          features: v.features,
        },
        billingPeriod: s.billing_period,
        trialEndsAt: s.trial_ends_at,
        currentPeriodStart: s.current_period_start,
        currentPeriodEnd: s.current_period_end,
        cancelAtPeriodEnd: s.cancel_at_period_end,
        pendingChange: pending && {
          planKey: pending.key,
          planName: pending.name,
          billingPeriod: s.pending_billing_period,
          effectiveAt: s.current_period_end,
        },
        usage: { users: await this.entitlements.userCount(tx), userLimit: v.user_limit },
      };
    });
  }

  private subState = (s: Record<string, any>): SubState => ({
    status: s.status,
    trialEndsAt: s.trial_ends_at,
    currentPeriodEnd: s.current_period_end,
    graceDays: s.grace_days,
    cancelAtPeriodEnd: s.cancel_at_period_end,
    free: s.plan_tier === 'free',
  });

  // ============================================================== checkout

  async checkout(
    a: BillingActor,
    input: { planKey: string; period: Period },
    idempotencyKey?: string,
  ) {
    const raised = await this.db.forTenant(a.tenantId, async (tx) => {
      if (idempotencyKey) {
        const again = (
          await tx.query(`SELECT * FROM billing_invoices WHERE idempotency_key=$1`, [
            idempotencyKey,
          ])
        ).rows[0];
        if (again) return { kind: 'replay' as const, invoice: again };
      }
      const sub = (
        await tx.query(
          `SELECT s.*, (SELECT p.tier FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id WHERE pv.id = s.plan_version_id) AS plan_tier FROM subscriptions s FOR UPDATE`,
        )
      ).rows[0];
      if (!sub) throw fail('NO_SUBSCRIPTION', 404, 'This company has no subscription');
      const target = await this.currentVersion(tx, input.planKey);
      const now = this.clock.now();
      const eff = effectiveState(this.subState(sub), now);
      const users = await this.entitlements.userCount(tx);
      if (target.user_limit !== null && users > target.user_limit) {
        throw fail(
          'OVER_PLAN_LIMIT',
          409,
          `This plan allows ${target.user_limit} user${target.user_limit === 1 ? '' : 's'} but you have ${users}. Remove people or choose a larger plan`,
        );
      }

      const current = await this.versionById(tx, sub.plan_version_id);
      const paying =
        eff.status === 'active' && sub.current_period_end !== null && sub.status !== 'trialing';
      let kind: 'initial' | 'renewal' | 'upgrade' | 'period_change';
      let amount: bigint;
      let partner: bigint;

      if (paying) {
        const change = planChange(
          {
            prices: prices(current),
            period: sub.billing_period,
            sameVersion: current.version_id === target.version_id,
          },
          { prices: prices(target), period: input.period },
        );
        if (change.atRenewal) {
          await tx.query(
            `UPDATE subscriptions SET pending_plan_version_id=$1, pending_billing_period=$2, version=version+1, updated_at=$3`,
            [target.version_id, input.period, now.toISOString()],
          );
          await this.audit.record(tx, {
            actorId: a.userId,
            module: 'billing',
            action: 'downgrade_scheduled',
            category: 'financial',
            entityType: 'subscription',
            entityId: sub.id,
            summary: `Change to ${target.name} (${input.period}) scheduled for renewal`,
            changes: {
              plan: { from: current.name, to: target.name },
              period: { from: sub.billing_period, to: input.period },
            },
          });
          return {
            kind: 'scheduled' as const,
            planName: target.name,
            effectiveAt: sub.current_period_end,
          };
        }
        if (change.kind === 'same') {
          kind = 'renewal'; // paying again before the end extends the period
          amount = priceFor(prices(target), input.period);
          partner = priceFor(partnerPrices(target), input.period);
        } else if (change.kind === 'upgrade') {
          if (change.amount === 0n) {
            await tx.query(
              `UPDATE subscriptions SET plan_version_id=$1, pending_plan_version_id=NULL, pending_billing_period=NULL, version=version+1, updated_at=$2`,
              [target.version_id, now.toISOString()],
            );
            await this.audit.record(tx, {
              actorId: a.userId,
              module: 'billing',
              action: 'plan_changed',
              category: 'financial',
              entityType: 'subscription',
              entityId: sub.id,
              summary: `Changed to ${target.name} at no charge`,
              changes: { plan: { from: current.name, to: target.name } },
            });
            return { kind: 'applied' as const, planName: target.name };
          }
          kind = 'upgrade';
          amount = change.amount;
          const gap =
            priceFor(partnerPrices(target), input.period) -
            priceFor(partnerPrices(current), input.period);
          partner = gap > 0n ? gap : 0n;
        } else {
          kind = 'period_change';
          amount = change.amount;
          partner = priceFor(partnerPrices(target), input.period);
        }
      } else {
        // First payment after a trial, or paying again after a lapse: the full price of what was chosen.
        kind = sub.current_period_end ? 'renewal' : 'initial';
        amount = priceFor(prices(target), input.period);
        partner = priceFor(partnerPrices(target), input.period);
      }

      if (amount === 0n) {
        await tx.query(
          `UPDATE subscriptions
              SET plan_version_id=$1, status='active', billing_period=$2,
                  current_period_start=$3, current_period_end=$4,
                  pending_plan_version_id=NULL, pending_billing_period=NULL,
                  cancel_at_period_end=false, version=version+1, updated_at=$3`,
          [
            target.version_id,
            input.period,
            now.toISOString(),
            // the free plan never runs out, so it has no end
            target.tier === 'free' ? null : periodEnd(now, input.period).toISOString(),
          ],
        );
        await this.audit.record(tx, {
          actorId: a.userId,
          module: 'billing',
          action: 'plan_changed',
          category: 'financial',
          entityType: 'subscription',
          entityId: sub.id,
          summary: `Activated ${target.name} (${input.period}) at no charge`,
          changes: { plan: { from: current.name, to: target.name } },
        });
        return { kind: 'applied' as const, planName: target.name };
      }

      const number = await this.nextInvoiceNumber(tx);
      const id = randomUUID();
      const reference = newReference(a.tenantId);
      await tx.query(
        `INSERT INTO billing_invoices (id, tenant_id, number, subscription_id, plan_version_id, kind, billing_period, amount, vat, partner_amount, total, currency, status, reference, idempotency_key, created_by, due_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$8,'NGN','open',$10,$11,$12,$13)`,
        [
          id,
          a.tenantId,
          number,
          sub.id,
          target.version_id,
          kind,
          input.period,
          amount.toString(),
          partner.toString(),
          reference,
          idempotencyKey ?? null,
          a.userId,
          new Date(now.getTime() + 86_400_000).toISOString(),
        ],
      );
      await this.audit.record(tx, {
        actorId: a.userId,
        module: 'billing',
        action: 'invoice_raised',
        category: 'financial',
        entityType: 'billing_invoice',
        entityId: id,
        summary: `Invoice ${number} for ${target.name} (${input.period}) raised`,
        changes: { total: { from: null, to: amount.toString() }, kind: { from: null, to: kind } },
      });
      const email = (await tx.query(`SELECT u.email FROM users u WHERE u.id = $1`, [a.userId]))
        .rows[0]?.email as string;
      return {
        kind: 'invoice' as const,
        id,
        number,
        reference,
        total: amount,
        planName: target.name,
        email,
      };
    });

    if (raised.kind === 'scheduled')
      return {
        scheduled: true as const,
        planName: raised.planName,
        effectiveAt: raised.effectiveAt,
      };
    if (raised.kind === 'applied') return { applied: true as const, planName: raised.planName };
    if (raised.kind === 'replay') {
      const i = raised.invoice;
      return {
        invoice: {
          id: i.id,
          number: i.number,
          total: String(i.total),
          currency: i.currency,
          status: i.status,
          reference: i.reference,
        },
        authorizationUrl: i.authorization_url as string | null,
      };
    }

    // The provider is called after the invoice is saved and the lock released: a slow provider must not hold a database lock.
    try {
      const init = await this.gateway.initialize({
        reference: raised.reference,
        amountKobo: raised.total,
        currency: 'NGN',
        email: raised.email,
        callbackUrl: `${this.env.APP_BASE_URL}/billing/callback`,
        metadata: { tenantId: a.tenantId, invoice: raised.number },
      });
      await this.db.forTenant(a.tenantId, (tx) =>
        tx.query(`UPDATE billing_invoices SET authorization_url=$2 WHERE id=$1`, [
          raised.id,
          init.authorizationUrl,
        ]),
      );
      return {
        invoice: {
          id: raised.id,
          number: raised.number,
          total: raised.total.toString(),
          currency: 'NGN',
          status: 'open',
          reference: raised.reference,
        },
        authorizationUrl: init.authorizationUrl,
      };
    } catch (e) {
      await this.db.forTenant(a.tenantId, (tx) =>
        tx.query(`UPDATE billing_invoices SET status='void' WHERE id=$1 AND status='open'`, [
          raised.id,
        ]),
      );
      this.log.error({ err: e }, 'payment provider could not start a payment');
      throw fail(
        'PAYMENT_UNAVAILABLE',
        502,
        'We could not reach the payment provider. Nothing was charged. Please try again',
      );
    }
  }

  private async nextInvoiceNumber(tx: Tx): Promise<string> {
    const r = await tx.query(
      `UPDATE platform_counters SET value = value + 1 WHERE name='billing_invoice' RETURNING value`,
    );
    return `BSB-${String(r.rows[0].value).padStart(6, '0')}`;
  }

  // ============================================================== settlement

  private readonly settlers: Array<{
    prefix: string;
    run: (ref: string) => Promise<SettleOutcome>;
  }> = [];
  private readonly paymentListeners: Array<
    (ev: {
      tenantId: string;
      paymentId: string;
      grossAmountKobo: bigint;
      referralCode: string | null;
    }) => Promise<unknown>
  > = [];
  registerSettler(prefix: string, run: (ref: string) => Promise<SettleOutcome>) {
    this.settlers.push({ prefix, run });
  }
  registerPaymentListener(
    fn: (ev: {
      tenantId: string;
      paymentId: string;
      grossAmountKobo: bigint;
      referralCode: string | null;
    }) => Promise<unknown>,
  ) {
    this.paymentListeners.push(fn);
  }

  async settle(reference: string): Promise<SettleOutcome> {
    const other = this.settlers.find((x) => reference.startsWith(x.prefix));
    if (other) return other.run(reference);
    const tenantId = tenantOfReference(reference);
    if (!tenantId) return { outcome: 'ignored', note: 'not one of our references' };
    const peek = await this.db.forTenant(
      tenantId,
      async (tx) =>
        (await tx.query(`SELECT status FROM billing_invoices WHERE reference=$1`, [reference]))
          .rows[0],
    );
    if (!peek) return { outcome: 'ignored', note: 'no such invoice' };
    if (peek.status === 'paid') return { outcome: 'already_paid' };
    if (peek.status === 'void') return { outcome: 'ignored', note: 'invoice is void' };

    const v = await this.gateway.verify(reference); // may throw GatewayError: the caller decides whether to retry
    if (!v) return { outcome: 'ignored', note: 'the provider does not know this reference' };
    if (v.status === 'pending') return { outcome: 'pending' };
    if (v.status !== 'success') return { outcome: 'not_paid', note: v.status };
    let settledEv: {
      tenantId: string;
      paymentId: string;
      grossAmountKobo: bigint;
      referralCode: string | null;
    } | null = null;
    const outcome = await this.db.forTenant(tenantId, async (tx) => {
      const res = await this.apply(tx, tenantId, reference, v, this.gateway.name, (ev) => {
        settledEv = ev;
      });
      return res;
    });
    if (outcome.outcome === 'applied' && settledEv) {
      for (const listener of this.paymentListeners) {
        // a listener (commissions, partner ledgers) must never fail the payment, but its failure must be seen
        await listener(settledEv).catch((e: unknown) => {
          this.log.error({ err: e, tenantId }, 'payment listener failed');
          this.reporter?.capture({
            source: 'api',
            error: e,
            location: 'billing payment listener',
            companyId: tenantId,
          });
        });
      }
    }
    return outcome;
  }

  private async apply(
    tx: Tx,
    tenantId: string,
    reference: string,
    v: VerifiedTransaction,
    provider: string = this.gateway.name,
    onApplied?: (ev: {
      tenantId: string;
      paymentId: string;
      grossAmountKobo: bigint;
      referralCode: string | null;
    }) => void,
  ): Promise<SettleOutcome> {
    const inv = (
      await tx.query(`SELECT * FROM billing_invoices WHERE reference=$1 FOR UPDATE`, [reference])
    ).rows[0];
    if (!inv) return { outcome: 'ignored', note: 'no such invoice' };
    if (inv.status === 'paid') return { outcome: 'already_paid' };
    if (inv.status === 'void') return { outcome: 'ignored', note: 'invoice is void' };

    if (
      v.amountKobo !== BigInt(inv.total) ||
      v.currency !== inv.currency ||
      v.reference !== reference
    ) {
      // Wrong amount or currency: money moved but it is not what we billed. Nothing is activated, and a human is told.
      await this.audit.record(tx, {
        actorType: 'system',
        actorId: null,
        module: 'billing',
        action: 'payment_mismatch',
        category: 'security',
        entityType: 'billing_invoice',
        entityId: inv.id,
        summary: `Payment for ${inv.number} did not match the invoice`,
        changes: {
          expected: { from: null, to: `${inv.total} ${inv.currency}` },
          received: { from: null, to: `${v.amountKobo} ${v.currency}` },
        },
      });
      return { outcome: 'rejected', note: 'amount or currency does not match the invoice' };
    }

    const now = this.clock.now();
    const paidAt = v.paidAt ?? now;
    const sub = (
      await tx.query(
        `SELECT s.*, (SELECT p.tier FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id WHERE pv.id = s.plan_version_id) AS plan_tier FROM subscriptions s WHERE id=$1 FOR UPDATE`,
        [inv.subscription_id],
      )
    ).rows[0];
    const eff = effectiveState(this.subState(sub), now);

    const payment = randomUUID();
    await tx.query(
      `INSERT INTO billing_payments (id, tenant_id, invoice_id, provider, provider_ref, amount, currency, method, paid_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        payment,
        tenantId,
        inv.id,
        provider,
        v.providerId,
        inv.total,
        inv.currency,
        v.channel ?? null,
        paidAt.toISOString(),
      ],
    );
    await tx.query(`UPDATE billing_invoices SET status='paid', paid_at=$2 WHERE id=$1`, [
      inv.id,
      paidAt.toISOString(),
    ]);

    let start: Date | null = null;
    let end: Date | null = null;
    if (inv.kind === 'upgrade') {
      await tx.query(
        `UPDATE subscriptions SET plan_version_id=$2, pending_plan_version_id=NULL, pending_billing_period=NULL, version=version+1, updated_at=$3 WHERE id=$1`,
        [sub.id, inv.plan_version_id, now.toISOString()],
      );
    } else {
      // A renewal paid before the end extends the period; anything else starts a fresh one now.
      const extending = inv.kind === 'renewal' && eff.status === 'active' && sub.current_period_end;
      start = extending ? new Date(sub.current_period_end) : now;
      end = periodEnd(start, inv.billing_period);
      await tx.query(
        `UPDATE subscriptions SET status='active', plan_version_id=$2, billing_period=$3, current_period_start=$4, current_period_end=$5, cancel_at_period_end=false,
                pending_plan_version_id=NULL, pending_billing_period=NULL, version=version+1, updated_at=$6 WHERE id=$1`,
        [
          sub.id,
          inv.plan_version_id,
          inv.billing_period,
          start.toISOString(),
          end.toISOString(),
          now.toISOString(),
        ],
      );
    }

    // Partner commissions are tracked per partner profile in agent_commissions / partner_commission_ledger
    // (no flat 1/3 deduction on subscription settlements).
    const referral =
      (await tx.query(`SELECT referral_code FROM tenants WHERE id=$1`, [tenantId])).rows[0]
        ?.referral_code ?? null;
    await tx.query(
      `INSERT INTO settlements (id, tenant_id, payment_id, plan_version_id, amount_paid, partner_amount, net_amount, referral_code) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [randomUUID(), tenantId, payment, inv.plan_version_id, inv.total, '0', inv.total, referral],
    );

    const plan = await this.versionById(tx, inv.plan_version_id);
    await this.audit.record(tx, {
      actorType: 'system',
      actorId: null,
      module: 'billing',
      action: 'payment_succeeded',
      category: 'financial',
      entityType: 'billing_invoice',
      entityId: inv.id,
      summary: `Payment for ${inv.number} confirmed: ${plan.name} (${inv.billing_period})`,
      changes: { total: { from: null, to: String(inv.total) }, kind: { from: null, to: inv.kind } },
    });
    await this.events.emit(tx, {
      type: 'billing.payment_succeeded',
      aggregateType: 'billing_invoice',
      aggregateId: inv.id,
      payload: {
        number: inv.number,
        total: String(inv.total),
        planName: plan.name,
        billingPeriod: inv.billing_period,
        kind: inv.kind,
        periodEnd: end?.toISOString() ?? sub.current_period_end,
      },
    });
    onApplied?.({
      tenantId,
      paymentId: payment,
      grossAmountKobo: BigInt(inv.total),
      referralCode: referral,
    });
    return { outcome: 'applied', invoiceId: inv.id };
  }

  // =============================================================== webhooks

  async handleWebhook(
    raw: Buffer,
    signature: string | undefined,
    body: unknown,
  ): Promise<{ status: string }> {
    if (!this.gateway.verifyWebhookSignature(raw, signature))
      throw fail('INVALID_SIGNATURE', 401, 'The signature is not valid');
    const event = this.gateway.parseWebhook(body);
    if (!event) return { status: 'ignored' };

    const id = randomUUID();
    const stored = await this.db.withoutTenant(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO payment_provider_events (id, provider, event_key, event_type, payload) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (provider, event_key) DO NOTHING RETURNING id`,
        [id, this.gateway.name, event.eventKey, event.type, JSON.stringify(redact(body))],
      );
      if (ins.rowCount) return { id, repeat: false };
      const prior = (
        await tx.query(
          `SELECT id, status FROM payment_provider_events WHERE provider=$1 AND event_key=$2`,
          [this.gateway.name, event.eventKey],
        )
      ).rows[0];
      return { id: prior.id as string, repeat: true, status: prior.status as string };
    });
    // A delivery already dealt with is acknowledged and left alone. One that crashed half-way is tried again: settling is idempotent.
    if (stored.repeat && ['processed', 'ignored', 'rejected'].includes(stored.status!))
      return { status: 'duplicate' };

    const finish = (status: string, note?: string) =>
      this.db.withoutTenant((tx) =>
        tx.query(
          `UPDATE payment_provider_events SET status=$2, note=$3, processed_at=$4 WHERE id=$1`,
          [stored.id, status, note ?? null, this.clock.now().toISOString()],
        ),
      );
    if (event.type !== 'charge.success' || !event.reference) {
      await finish('ignored', 'not a payment confirmation');
      return { status: 'ignored' };
    }
    try {
      const r = await this.settle(event.reference);
      await finish(
        r.outcome === 'rejected'
          ? 'rejected'
          : r.outcome === 'ignored'
            ? 'ignored'
            : r.outcome === 'pending' || r.outcome === 'not_paid'
              ? 'failed' // not final: the provider said "paid" but asking it says otherwise, so a redelivery must be tried again
              : 'processed',
        'note' in r ? r.note : r.outcome,
      );
      return { status: r.outcome };
    } catch (e) {
      await finish('failed', e instanceof Error ? e.message.slice(0, 200) : 'error');
      if (e instanceof GatewayError)
        throw fail(
          'TEMPORARILY_UNAVAILABLE',
          503,
          'Could not confirm the payment right now. Please retry',
        ); // the provider will redeliver
      throw e;
    }
  }

  // ======================================================= cancel and resume

  async cancel(a: BillingActor) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const sub = (
        await tx.query(
          `SELECT s.*, (SELECT p.tier FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id WHERE pv.id = s.plan_version_id) AS plan_tier FROM subscriptions s FOR UPDATE`,
        )
      ).rows[0];
      const eff = effectiveState(this.subState(sub), this.clock.now());
      if (eff.status !== 'active' || sub.status === 'trialing')
        throw fail(
          'NOT_CANCELLABLE',
          409,
          'Only a paid, running subscription can be cancelled. A trial simply ends',
        );
      if (sub.cancel_at_period_end) return;
      await tx.query(
        `UPDATE subscriptions SET cancel_at_period_end=true, version=version+1, updated_at=$1`,
        [this.clock.now().toISOString()],
      );
      await this.audit.record(tx, {
        actorId: a.userId,
        module: 'billing',
        action: 'cancel_scheduled',
        category: 'financial',
        entityType: 'subscription',
        entityId: sub.id,
        summary: 'Subscription will end at the end of the paid period',
      });
    });
  }

  async resume(a: BillingActor) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const sub = (
        await tx.query(
          `SELECT s.*, (SELECT p.tier FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id WHERE pv.id = s.plan_version_id) AS plan_tier FROM subscriptions s FOR UPDATE`,
        )
      ).rows[0];
      const eff = effectiveState(this.subState(sub), this.clock.now());
      if (!sub.cancel_at_period_end) return;
      if (eff.status !== 'active')
        throw fail(
          'ALREADY_ENDED',
          409,
          'The subscription has already ended. Choose a plan to start again',
        );
      await tx.query(
        `UPDATE subscriptions SET cancel_at_period_end=false, version=version+1, updated_at=$1`,
        [this.clock.now().toISOString()],
      );
      await this.audit.record(tx, {
        actorId: a.userId,
        module: 'billing',
        action: 'cancel_withdrawn',
        category: 'financial',
        entityType: 'subscription',
        entityId: sub.id,
        summary: 'Cancellation withdrawn',
      });
    });
  }

  // ====================================================== staff-run changes

  private staffAudit(
    tx: Tx,
    staffId: string,
    subId: string,
    action: string,
    summary: string,
    changes?: Record<string, { from: unknown; to: unknown }>,
  ) {
    return this.audit.record(tx, {
      actorType: 'platform_user',
      actorId: staffId,
      module: 'billing',
      action,
      category: 'financial',
      entityType: 'subscription',
      entityId: subId,
      summary,
      changes,
    });
  }

  private async lockSubscription(tx: Tx) {
    const sub = (
      await tx.query(
        `SELECT s.*, (SELECT p.tier FROM plan_versions pv JOIN plans p ON p.id = pv.plan_id WHERE pv.id = s.plan_version_id) AS plan_tier FROM subscriptions s FOR UPDATE`,
      )
    ).rows[0];
    if (!sub) throw fail('NO_SUBSCRIPTION', 404, 'This company has no subscription');
    return sub;
  }

  async staffExtendTrial(staffId: string, tenantId: string, days: number) {
    return this.db.forTenant(tenantId, async (tx) => {
      const sub = await this.lockSubscription(tx);
      if (sub.current_period_end)
        throw fail(
          'NOT_ON_TRIAL',
          409,
          'This business has already paid for a plan, so there is no trial to extend. Grant a free period instead',
        );
      const now = this.clock.now();
      const from = sub.trial_ends_at && sub.trial_ends_at > now ? sub.trial_ends_at : now;
      const ends = new Date(from.getTime() + days * 86_400_000);
      await tx.query(
        `UPDATE subscriptions SET status='trialing', trial_ends_at=$2, version=version+1, updated_at=$3 WHERE id=$1`,
        [sub.id, ends.toISOString(), now.toISOString()],
      );
      await this.staffAudit(
        tx,
        staffId,
        sub.id,
        'trial_extended',
        `Trial extended by ${days} day${days === 1 ? '' : 's'} by Barakah Suite staff`,
        {
          trialEndsAt: { from: sub.trial_ends_at, to: ends.toISOString() },
        },
      );
      return { trialEndsAt: ends };
    });
  }

  async staffGrantFreePeriod(staffId: string, tenantId: string, days: number) {
    return this.db.forTenant(tenantId, async (tx) => {
      const sub = await this.lockSubscription(tx);
      const now = this.clock.now();
      const eff = effectiveState(this.subState(sub), now);
      const running =
        eff.status === 'active' && sub.status !== 'trialing' && sub.current_period_end;
      const start = running ? new Date(sub.current_period_start) : now;
      const end = new Date(
        (running ? new Date(sub.current_period_end) : now).getTime() + days * 86_400_000,
      );
      await tx.query(
        `UPDATE subscriptions SET status='active', current_period_start=$2, current_period_end=$3, cancel_at_period_end=false,
                pending_plan_version_id=NULL, pending_billing_period=NULL, version=version+1, updated_at=$4 WHERE id=$1`,
        [sub.id, start.toISOString(), end.toISOString(), now.toISOString()],
      );
      await this.staffAudit(
        tx,
        staffId,
        sub.id,
        'free_period_granted',
        `${days} free day${days === 1 ? '' : 's'} granted by Barakah Suite staff`,
        {
          periodEnd: { from: sub.current_period_end, to: end.toISOString() },
        },
      );
      return { periodEnd: end };
    });
  }

  async staffChangePlan(
    staffId: string,
    tenantId: string,
    planKey: string,
    when: 'now' | 'renewal',
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const sub = await this.lockSubscription(tx);
      const target = await this.currentVersion(tx, planKey);
      const current = await this.versionById(tx, sub.plan_version_id);
      const users = await this.entitlements.userCount(tx);
      if (target.user_limit !== null && users > target.user_limit)
        throw fail(
          'OVER_PLAN_LIMIT',
          409,
          `${target.name} allows ${target.user_limit} user${target.user_limit === 1 ? '' : 's'} but this business has ${users}`,
        );
      const now = this.clock.now().toISOString();
      if (when === 'now') {
        await tx.query(
          `UPDATE subscriptions SET plan_version_id=$2, pending_plan_version_id=NULL, pending_billing_period=NULL, version=version+1, updated_at=$3 WHERE id=$1`,
          [sub.id, target.version_id, now],
        );
      } else {
        await tx.query(
          `UPDATE subscriptions SET pending_plan_version_id=$2, pending_billing_period=$3, version=version+1, updated_at=$4 WHERE id=$1`,
          [sub.id, target.version_id, sub.billing_period, now],
        );
      }
      await this.staffAudit(
        tx,
        staffId,
        sub.id,
        when === 'now' ? 'plan_changed' : 'plan_change_scheduled',
        `Plan ${when === 'now' ? 'changed' : 'change scheduled for renewal'} to ${target.name} by Barakah Suite staff`,
        { plan: { from: current.name, to: target.name } },
      );
      return { planName: target.name, from: current.name };
    });
  }

  async staffCancel(staffId: string, tenantId: string, when: 'now' | 'period_end') {
    return this.db.forTenant(tenantId, async (tx) => {
      const sub = await this.lockSubscription(tx);
      const now = this.clock.now();
      const eff = effectiveState(this.subState(sub), now);
      if (eff.status === 'cancelled' || eff.status === 'expired')
        throw fail('ALREADY_ENDED', 409, 'This subscription has already ended');
      const paidAndRunning = eff.status === 'active' && sub.status !== 'trialing';
      if (when === 'period_end' && paidAndRunning) {
        await tx.query(
          `UPDATE subscriptions SET cancel_at_period_end=true, version=version+1, updated_at=$2 WHERE id=$1`,
          [sub.id, now.toISOString()],
        );
      } else {
        await tx.query(
          `UPDATE subscriptions SET status='cancelled', cancel_at_period_end=false, version=version+1, updated_at=$2 WHERE id=$1`,
          [sub.id, now.toISOString()],
        );
      }
      const immediate = !(when === 'period_end' && paidAndRunning);
      await this.staffAudit(
        tx,
        staffId,
        sub.id,
        'cancelled_by_staff',
        immediate
          ? 'Subscription cancelled now by Barakah Suite staff'
          : 'Subscription set to end with the paid period by Barakah Suite staff',
      );
      return { immediate };
    });
  }

  async staffReactivate(staffId: string, tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const sub = await this.lockSubscription(tx);
      const now = this.clock.now();
      const stillPaid = sub.current_period_end && sub.current_period_end > now;
      if (sub.status === 'cancelled' && !stillPaid)
        throw fail(
          'NEEDS_PERIOD',
          409,
          'There is no paid time left. Record a payment or grant a free period to start it again',
        );
      if (sub.status !== 'cancelled' && !sub.cancel_at_period_end)
        throw fail('NOTHING_TO_UNDO', 409, 'This subscription is not cancelled');
      await tx.query(
        `UPDATE subscriptions SET status = CASE WHEN status='cancelled' THEN 'active' ELSE status END, cancel_at_period_end=false, version=version+1, updated_at=$2 WHERE id=$1`,
        [sub.id, now.toISOString()],
      );
      await this.staffAudit(
        tx,
        staffId,
        sub.id,
        'reactivated_by_staff',
        'Cancellation undone by Barakah Suite staff',
      );
    });
  }

  async staffRecordOfflinePayment(
    staffId: string,
    tenantId: string,
    input: {
      planKey: string;
      period: Period;
      amountKobo?: bigint;
      bankReference: string;
      paidAt?: Date;
    },
  ) {
    try {
      return await this.db.forTenant(tenantId, async (tx) => {
        const sub = await this.lockSubscription(tx);
        const target = await this.currentVersion(tx, input.planKey);
        const now = this.clock.now();
        const list = priceFor(prices(target), input.period);
        const amount = input.amountKobo ?? list;
        const partner = (() => {
          const p = priceFor(partnerPrices(target), input.period);
          return p > amount ? amount : p;
        })();
        const number = await this.nextInvoiceNumber(tx);
        const id = randomUUID();
        const reference = newReference(tenantId);
        await tx.query(
          `INSERT INTO billing_invoices (id, tenant_id, number, subscription_id, plan_version_id, kind, billing_period, amount, vat, partner_amount, total, currency, status, reference, created_by, due_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$8,'NGN','open',$10,NULL,$11)`,
          [
            id,
            tenantId,
            number,
            sub.id,
            target.version_id,
            sub.current_period_end ? 'renewal' : 'initial',
            input.period,
            amount.toString(),
            partner.toString(),
            reference,
            now.toISOString(),
          ],
        );
        const out = await this.apply(
          tx,
          tenantId,
          reference,
          {
            status: 'success',
            reference,
            amountKobo: amount,
            currency: 'NGN',
            paidAt: input.paidAt ?? now,
            providerId: `offline-${input.bankReference}`,
            channel: 'bank_transfer',
          },
          'offline',
        );
        if (out.outcome !== 'applied')
          throw fail('NOT_APPLIED', 409, 'The payment could not be applied');
        await this.staffAudit(
          tx,
          staffId,
          sub.id,
          'offline_payment_recorded',
          `Payment of ${amount} kobo recorded by Barakah Suite staff (${number}, bank transfer)`,
          {
            plan: { from: null, to: target.name },
            total: { from: null, to: amount.toString() },
          },
        );
        const after = (
          await tx.query(`SELECT current_period_end FROM subscriptions WHERE id=$1`, [sub.id])
        ).rows[0];
        return {
          invoiceNumber: number,
          total: amount.toString(),
          planName: target.name,
          periodEnd: after.current_period_end as Date,
          differsFromListPrice: amount !== list,
        };
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw fail(
          'DUPLICATE_PAYMENT',
          409,
          'A payment with that bank reference has already been recorded',
        );
      throw e;
    }
  }

  // ============================================================== invoices

  async listInvoices(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT i.id, i.number, i.kind, i.billing_period, i.total, i.currency, i.status, i.created_at, i.paid_at, p.name AS plan_name FROM billing_invoices i JOIN plan_versions pv ON pv.id=i.plan_version_id JOIN plans p ON p.id=pv.plan_id WHERE i.status <> 'void' OR i.created_at > now() - interval '30 days' ORDER BY i.created_at DESC LIMIT 100`,
      );
      return {
        invoices: r.rows.map((x) => ({
          id: x.id,
          number: x.number,
          kind: x.kind,
          billingPeriod: x.billing_period,
          total: String(x.total),
          currency: x.currency,
          status: x.status,
          plan: x.plan_name,
          createdAt: x.created_at,
          paidAt: x.paid_at,
        })),
      };
    });
  }

  async getInvoice(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const x = (
        await tx.query(
          `SELECT i.*, p.name AS plan_name, pay.provider, pay.method, pay.paid_at AS pay_paid_at FROM billing_invoices i JOIN plan_versions pv ON pv.id=i.plan_version_id JOIN plans p ON p.id=pv.plan_id LEFT JOIN billing_payments pay ON pay.invoice_id=i.id WHERE i.id=$1`,
          [id],
        )
      ).rows[0];
      if (!x) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
      const co = (await tx.query(`SELECT name FROM tenants WHERE id=$1`, [tenantId])).rows[0];
      return {
        id: x.id,
        number: x.number,
        company: co.name,
        plan: x.plan_name,
        kind: x.kind,
        billingPeriod: x.billing_period,
        amount: String(x.amount),
        vat: String(x.vat),
        total: String(x.total),
        currency: x.currency,
        status: x.status,
        createdAt: x.created_at,
        paidAt: x.paid_at,
        payment: x.provider
          ? { provider: x.provider, method: x.method, paidAt: x.pay_paid_at }
          : null,
        authorizationUrl: x.status === 'open' ? x.authorization_url : null,
      };
    });
  }
}
