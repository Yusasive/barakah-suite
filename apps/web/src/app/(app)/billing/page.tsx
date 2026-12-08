'use client';
import {
  Alert,
  Badge,
  Button,
  buttonClass,
  Card,
  formatNaira,
  PageHead,
  Skeleton,
  StatusBadge,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { type Direction, directionFor, directionLabel, planPoints } from '@/lib/plans';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Plan, Subscription } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function BillingPage() {
  const { can, state } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const plans = useApi<{ plans: Plan[] }>('/billing/plans');
  const sub = useApi<Subscription>('/billing/subscription');
  const [period, setPeriod] = useState<'monthly' | 'yearly'>('monthly');
  const act = useSubmit();
  if (state.status !== 'ready') return null;
  if (!can('billing:subscription:read'))
    return (
      <Alert tone="warning">
        You do not have permission to see plan and billing. Ask the owner.
      </Alert>
    );
  if (sub.isPending || plans.isPending) return <Skeleton lines={6} />;
  if (sub.isError) return <Alert tone="danger">{sub.error.message}</Alert>;
  if (plans.isError) return <Alert tone="danger">{plans.error.message}</Alert>;
  const s = sub.data;
  const paying = s.status === 'active' && s.currentPeriodEnd !== null;
  const current = plans.data.plans.find((p) => p.key === s.plan.key);
  const canBuy = can('billing:subscription:create');
  const canEdit = can('billing:subscription:edit');
  const usagePct = s.usage.userLimit
    ? Math.min(100, Math.round((s.usage.users / s.usage.userLimit) * 100))
    : 0;

  const after = async (msg: string) => {
    await qc.invalidateQueries();
    toast(msg);
  };

  return (
    <>
      <PageHead
        title="Plan and billing"
        sub="Your subscription, limits and invoices."
        actions={
          <Link className={buttonClass('ghost')} href="/billing/history">
            Billing history
          </Link>
        }
      />
      <Card>
        <div className="card-head">
          <h2>Current subscription</h2>
          <StatusBadge status={s.status} />
        </div>
        <div className="cols-2">
          <dl className="kv">
            <>
              <dt>Plan</dt>
              <dd>{s.plan.name}</dd>
            </>
            {s.status === 'trialing' && (
              <>
                <dt>Trial ends</dt>
                <dd>
                  {showDate(s.trialEndsAt)} ({s.daysLeft} day{s.daysLeft === 1 ? '' : 's'})
                </dd>
              </>
            )}
            {paying && (
              <>
                <dt>Billing</dt>
                <dd>
                  {s.billingPeriod === 'yearly' ? 'Yearly' : 'Monthly'}, renews{' '}
                  {showDate(s.currentPeriodEnd)}
                </dd>
              </>
            )}
            {s.status === 'past_due' && (
              <>
                <dt>Payment overdue</dt>
                <dd>Read-only until {showDate(s.graceEndsAt)}, then access is paused</dd>
              </>
            )}
            {s.status === 'expired' && (
              <>
                <dt>Status</dt>
                <dd>
                  {s.paused
                    ? 'Access is paused. Renew this plan, or choose another below (Free Bookkeeping costs nothing); nothing has been deleted.'
                    : 'Read-only. Choose a plan to carry on; nothing has been deleted.'}
                </dd>
              </>
            )}
            {s.status === 'trialing' && (
              <>
                <dt>After the trial</dt>
                <dd>Read-only for 7 days, then access is paused</dd>
              </>
            )}
          </dl>
          <div>
            <div className="small" style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Users</span>
              <span>
                {s.usage.users} of {s.usage.userLimit ?? 'unlimited'}
              </span>
            </div>
            {s.usage.userLimit !== null && (
              <div className="progress">
                <i style={{ inlineSize: `${usagePct}%` }} />
              </div>
            )}
          </div>
        </div>
        {s.pendingChange && (
          <Alert tone="info">
            Your plan changes to <strong>{s.pendingChange.planName}</strong> (
            {s.pendingChange.billingPeriod}) on {showDate(s.pendingChange.effectiveAt)}.
          </Alert>
        )}
        {s.cancelAtPeriodEnd && (
          <Alert tone="warning">
            This subscription will end on {showDate(s.currentPeriodEnd)}.{' '}
            {canEdit && (
              <Button
                small
                variant="secondary"
                loading={act.pending}
                onClick={() =>
                  void act.run(async () => {
                    await api('/billing/resume', { method: 'POST', body: {} });
                    await after('Cancellation withdrawn');
                  })
                }
              >
                Keep my subscription
              </Button>
            )}
          </Alert>
        )}
        {paying && !s.cancelAtPeriodEnd && canEdit && (
          <p className="small">
            <Button
              small
              variant="ghost"
              loading={act.pending}
              onClick={() =>
                void act.run(async () => {
                  await api('/billing/cancel', { method: 'POST', body: {} });
                  await after('Your subscription will end at the end of the paid period');
                })
              }
            >
              Cancel at the end of the period
            </Button>
          </p>
        )}
      </Card>

      <div className="card-head" style={{ marginBlockEnd: 0 }}>
        <h2>Choose your plan</h2>
        <div className="segmented" role="group" aria-label="Billing period">
          {(['monthly', 'yearly'] as const).map((p) => (
            <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>
              {p === 'monthly' ? 'Monthly' : 'Yearly'}
            </button>
          ))}
        </div>
      </div>
      <div className="plans">
        {plans.data.plans.map((p) => {
          const dir: Direction = directionFor(
            {
              key: s.plan.key,
              period: s.billingPeriod,
              paying,
              monthlyPrice: BigInt(current?.monthlyPrice ?? '0'),
            },
            p,
            period,
          );
          const price = period === 'monthly' ? p.monthlyPrice : p.yearlyPrice;
          return (
            <div
              key={p.key}
              className={`card plan${p.key === 'growth-standard' ? ' featured' : ''}${dir === 'current' ? ' current' : ''}`}
            >
              <h3>{p.name}</h3>
              {p.key === 'growth-standard' && <Badge tone="success">Most popular</Badge>}
              {dir === 'current' && <Badge tone="warning">Your plan</Badge>}
              <div className="price">
                {BigInt(price) === 0n ? (
                  <>
                    Free <small> / bookkeeping</small>
                  </>
                ) : (
                  <>
                    {formatNaira(price, { symbol: true }).replace(/\.00$/, '')}
                    <small> / {period === 'monthly' ? 'month' : 'year'}</small>
                  </>
                )}
              </div>
              {period === 'yearly' && BigInt(p.yearlySavings) > 0n && (
                <p className="muted small" style={{ margin: 0 }}>
                  Saves {formatNaira(p.yearlySavings).replace(/\.00$/, '')} a year
                </p>
              )}
              <ul>
                {planPoints(p).map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
              {dir === 'current' ? (
                <button className="btn btn-secondary" disabled>
                  Current plan
                </button>
              ) : canBuy ? (
                <Link
                  className={buttonClass(dir === 'downgrade' ? 'secondary' : 'primary')}
                  href={`/billing/checkout?plan=${p.key}&period=${period}`}
                >
                  {directionLabel[dir]}
                </Link>
              ) : null}
            </div>
          );
        })}
      </div>
      <p className="muted small">
        Yearly billing charges the plan’s yearly price exactly. Upgrades charge the difference for
        the current period; downgrades apply at renewal. Prices are shown in naira.
      </p>
    </>
  );
}
