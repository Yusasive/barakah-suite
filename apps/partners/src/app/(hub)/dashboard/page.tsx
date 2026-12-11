'use client';

import {
  Alert,
  Badge,
  Card,
  EmptyState,
  formatNaira,
  Icon,
  PageHead,
  Skeleton,
  Stat,
  StatusBadge,
} from '@barakah/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { get, type PartnerProfile } from '@/lib/api';
import { count, pct, showDate, showMonth } from '@/lib/format';

interface DashboardData {
  partner: PartnerProfile;
  balances: {
    pendingKobo: string;
    availableKobo: string;
    reservedKobo: string;
    paidKobo: string;
    totalEarnedKobo: string;
  };
  stats: {
    totalReferrals: number;
    activeSubscribers: number;
    renewing30d: number;
    directRecruits: number;
    openProspects: number;
    unreadAlerts: number;
  };
  monthlyEarnings: Array<{ month: string; earned_kobo: string }>;
  upcomingRenewals: Array<{
    tenant_id: string;
    company_name: string;
    plan_name: string | null;
    status: string;
    current_period_end: string | null;
  }>;
  recentAlerts?: Array<{
    id: string;
    kind: string;
    title: string;
    body: string;
    is_broadcast: boolean;
    read_at: string | null;
    created_at: string;
  }>;
  activeRate: {
    version: number;
    l1Year1Bps: number;
    l1LaterBps: number;
    l2Year1Bps: number;
    l2LaterBps: number;
    l2Base: string;
  };
}

/** paying businesses needed to reach each tier, from the one below it */
const TIERS: Array<{ key: PartnerProfile['tier']; label: string; from: number }> = [
  { key: 'registered', label: 'Registered', from: 0 },
  { key: 'bronze', label: 'Bronze', from: 1 },
  { key: 'silver', label: 'Silver', from: 11 },
  { key: 'gold', label: 'Gold', from: 26 },
  { key: 'platinum', label: 'Platinum', from: 51 },
  { key: 'elite', label: 'Elite', from: 101 },
];

/** the onboarding steps, in order, as the account moves through them */
const STEPS: Array<{ stage: PartnerProfile['onboardingStage']; label: string }> = [
  { stage: 'kyc_review', label: 'Verify your identity and bank' },
  { stage: 'agreement_pending', label: 'Accept the Partner Handbook' },
  { stage: 'training_pending', label: 'Complete the short training' },
];

export default function PartnerDashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    get<DashboardData>('/partner/dashboard')
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Skeleton lines={8} />;

  const { partner, balances, stats, monthlyEarnings, upcomingRenewals, activeRate } = data;
  const firstName = partner.name.split(' ')[0] ?? partner.name;
  const active = partner.onboardingStage === 'active';

  // tier progress: paying businesses so far, against the next tier's threshold
  const at = Math.max(
    0,
    TIERS.findIndex((t) => t.key === partner.tier),
  );
  const tier = TIERS[at]!;
  const next = TIERS[at + 1];
  const toGo = next ? Math.max(0, next.from - stats.activeSubscribers) : 0;
  const progress = next
    ? Math.min(
        100,
        Math.round(((stats.activeSubscribers - tier.from) / (next.from - tier.from)) * 100),
      )
    : 100;
  const stepsDone = STEPS.filter(
    (s) => STEPS.findIndex((x) => x.stage === partner.onboardingStage) > STEPS.indexOf(s),
  ).length;
  const canWithdraw = BigInt(balances.availableKobo) > 0n;

  return (
    <>
      <PageHead
        title={`Welcome back, ${firstName}`}
        sub="How your referrals and commissions are doing today."
        actions={
          <div className="actions">
            <Link className="btn btn-secondary" href="/referrals">
              <Icon name="handshake" size="sm" /> Share your link
            </Link>
            {canWithdraw && (
              <Link className="btn btn-primary" href="/commissions">
                <Icon name="banknote" size="sm" /> Withdraw {formatNaira(balances.availableKobo)}
              </Link>
            )}
          </div>
        }
      />

      {!active && partner.onboardingStage !== 'rejected' && (
        <Card className="ph-onboard">
          <div className="ph-onboard-head">
            <div>
              <h2>Finish setting up to start earning</h2>
              <p className="small muted">
                Your referral links switch on once these steps are done. {stepsDone} of{' '}
                {STEPS.length} complete.
              </p>
            </div>
            <Link className="btn btn-primary" href="/onboarding">
              Continue setup <Icon name="arrow-right" size="sm" />
            </Link>
          </div>
          <ol className="ph-steps">
            {STEPS.map((s, i) => {
              const done = i < stepsDone;
              const now = i === stepsDone;
              return (
                <li key={s.stage} className={done ? 'done' : now ? 'now' : undefined}>
                  <span className="ph-step-mark" aria-hidden="true">
                    {done ? <Icon name="check" size="sm" /> : i + 1}
                  </span>
                  <span>
                    {s.label}
                    <span className="visually-hidden">
                      {done ? ' (done)' : now ? ' (next)' : ' (to do)'}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        </Card>
      )}

      {data.recentAlerts && data.recentAlerts.length > 0 && (
        <Card>
          <div className="card-head">
            <h2>
              <Icon name="bell" size="sm" /> Announcements &amp; alerts
            </h2>
            <Link className="link small" href="/support">
              View all messages
            </Link>
          </div>
          <ul className="ph-alerts">
            {data.recentAlerts.slice(0, 3).map((a) => (
              <li
                key={a.id}
                className={!a.read_at ? 'unread' : undefined}
                style={{
                  display: 'grid',
                  gap: 4,
                  paddingBlock: 10,
                  borderBottom: '1px solid var(--border)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Badge tone={a.is_broadcast ? 'info' : 'neutral'}>{a.kind}</Badge>
                    <strong>{a.title}</strong>
                  </div>
                  <span className="small muted">{showDate(a.created_at)}</span>
                </div>
                <p className="small" style={{ margin: 0 }}>
                  {a.body}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="stats">
        <Link className="stat-link" href="/referrals">
          <Stat
            label="Businesses referred"
            icon="users"
            value={stats.totalReferrals}
            hint={`${stats.activeSubscribers} paying now`}
          />
        </Link>
        <Link className="stat-link" href="/commissions">
          <Stat
            label="Waiting to be settled"
            icon="hourglass"
            chip="gold"
            value={formatNaira(balances.pendingKobo)}
            hint="Moves to available after the monthly review"
          />
        </Link>
        <Link className="stat-link" href="/commissions">
          <Stat
            label="Available to withdraw"
            icon="wallet"
            value={formatNaira(balances.availableKobo)}
            hint={
              BigInt(balances.reservedKobo) > 0n
                ? `${formatNaira(balances.reservedKobo)} on its way to your bank`
                : 'Ready for your bank account'
            }
          />
        </Link>
        <Link className="stat-link" href="/commissions">
          <Stat
            label="Paid to you so far"
            icon="banknote"
            chip="blue"
            value={formatNaira(balances.paidKobo)}
            hint={`${formatNaira(balances.totalEarnedKobo)} earned in total`}
          />
        </Link>
      </div>

      <div className="ph-cols">
        <Card>
          <div className="card-head">
            <h2>Your tier</h2>
            <span className="ph-tier-name">
              <Icon name="star" size="sm" /> {tier.label}
            </span>
          </div>
          {next ? (
            <>
              <div
                className="progress"
                role="progressbar"
                aria-label={`Progress to ${next.label}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
              >
                <i style={{ inlineSize: `${Math.max(progress, 3)}%` }} />
              </div>
              <p className="small muted" style={{ marginBlockEnd: 0 }}>
                {toGo === 0
                  ? `You have reached ${next.label}: it applies from the next review.`
                  : `${count(toGo, 'more paying business', 'more paying businesses')} to reach ${next.label}.`}
              </p>
            </>
          ) : (
            <p className="small muted">You are at the top tier. Thank you for all you do.</p>
          )}
        </Card>

        <Card>
          <div className="card-head">
            <h2>At a glance</h2>
          </div>
          <ul className="ph-glance">
            <li>
              <Link href="/pipeline">
                <Icon name="users" size="sm" />
                <span>Leads you are working on</span>
                <strong>{stats.openProspects}</strong>
              </Link>
            </li>
            <li>
              <Link href="/network">
                <Icon name="trending-up" size="sm" />
                <span>Partners you recruited</span>
                <strong>{stats.directRecruits}</strong>
              </Link>
            </li>
            <li>
              <Link href="/referrals">
                <Icon name="calendar" size="sm" />
                <span>Renewals in the next 30 days</span>
                <strong>{stats.renewing30d}</strong>
              </Link>
            </li>
            <li>
              <Link href="/support">
                <Icon name="bell" size="sm" />
                <span>Unread messages</span>
                <strong className={stats.unreadAlerts > 0 ? 'ph-unread' : undefined}>
                  {stats.unreadAlerts}
                </strong>
              </Link>
            </li>
          </ul>
        </Card>
      </div>

      <div className="ph-cols">
        <Card title="Earnings, last 6 months">
          {monthlyEarnings.length === 0 ? (
            <EmptyState icon="trending-up" title="No earnings yet">
              You earn when a business you referred pays for its subscription. Each payment shows
              here, month by month.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <caption className="visually-hidden">Earnings by month</caption>
                <thead>
                  <tr>
                    <th>Month</th>
                    <th className="num-col">Earned</th>
                  </tr>
                </thead>
                <tbody>
                  {monthlyEarnings.map((m) => (
                    <tr key={m.month}>
                      <td>{showMonth(m.month)}</td>
                      <td className="num num-col">{formatNaira(m.earned_kobo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Coming up for renewal">
          {upcomingRenewals.length === 0 ? (
            <EmptyState
              icon="calendar"
              title="Nothing to renew yet"
              action={
                <Link className="btn btn-secondary btn-sm" href="/referrals">
                  Get your referral link
                </Link>
              }
            >
              Once businesses you referred are paying, their renewal dates show here so you can
              check in before they are due.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <caption className="visually-hidden">Renewals coming up</caption>
                <thead>
                  <tr>
                    <th>Business</th>
                    <th>Plan</th>
                    <th>Status</th>
                    <th>Renews on</th>
                  </tr>
                </thead>
                <tbody>
                  {upcomingRenewals.map((r) => (
                    <tr key={r.tenant_id}>
                      <td>
                        <strong>{r.company_name}</strong>
                      </td>
                      <td>{r.plan_name ?? '—'}</td>
                      <td>
                        <StatusBadge status={r.status} />
                      </td>
                      <td>{showDate(r.current_period_end)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Card>
        <div className="card-head">
          <h2>How you earn</h2>
          <span className="muted small">Rates, version {activeRate.version}</span>
        </div>
        <ul className="ph-rates">
          <li>
            <span className="ph-rate">{pct(activeRate.l1Year1Bps)}</span>
            <span>
              <strong>Businesses you refer.</strong> {pct(activeRate.l1Year1Bps)} of what they pay
              in their first year, then {pct(activeRate.l1LaterBps)} on every renewal.
            </span>
          </li>
          <li>
            <span className="ph-rate">{pct(activeRate.l2Year1Bps)}</span>
            <span>
              <strong>Partners you recruit.</strong> When a partner you brought in refers a
              business, you earn {pct(activeRate.l2Year1Bps)} of{' '}
              {activeRate.l2Base === 'subscription_revenue'
                ? 'what that business pays'
                : 'that partner’s commission'}{' '}
              in its first year, then {pct(activeRate.l2LaterBps)} on renewals. It never comes out
              of their share.
            </span>
          </li>
        </ul>
        <p className="small muted" style={{ marginBlockEnd: 0 }}>
          Commission is earned only on payments businesses actually make, never for sign-ups alone.
        </p>
      </Card>
    </>
  );
}
