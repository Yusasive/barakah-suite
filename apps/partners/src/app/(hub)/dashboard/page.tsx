'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  PageHead,
  Skeleton,
  StatusBadge,
} from '@barakah/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { get, type PartnerProfile } from '@/lib/api';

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
  activeRate: {
    version: number;
    l1Year1Bps: number;
    l1LaterBps: number;
    l2Year1Bps: number;
    l2LaterBps: number;
    l2Base: string;
  };
}

const TIER_TARGETS: Record<string, { next: string; need: number }> = {
  registered: { next: 'Bronze', need: 1 },
  bronze: { next: 'Silver', need: 11 },
  silver: { next: 'Gold', need: 26 },
  gold: { next: 'Platinum', need: 51 },
  platinum: { next: 'Elite', need: 101 },
  elite: { next: 'Elite (Top Tier)', need: 101 },
};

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
  const target = TIER_TARGETS[partner.tier] ?? TIER_TARGETS.registered!;

  return (
    <>
      <PageHead
        title={`Welcome back, ${partner.name}`}
        sub="Track your referrals, active subscribers, commission balances, renewals, and tier progress."
        actions={
          <div className="actions">
            <Link className="btn btn-secondary" href="/referrals">
              Referral links & QR
            </Link>
            <Link className="btn btn-primary" href="/commissions">
              Withdraw commissions
            </Link>
          </div>
        }
      />

      {partner.onboardingStage !== 'active' && (
        <Alert tone="warning">
          Your partner account is currently in{' '}
          <strong>{partner.onboardingStage.replace('_', ' ')}</strong> stage. Complete KYC,
          agreement signing, and onboarding training to activate your customer &amp; partner
          referral codes.{' '}
          <Link className="link" href="/onboarding">
            <strong>Continue onboarding →</strong>
          </Link>
        </Alert>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
          gap: 12,
          marginBottom: 20,
        }}
      >
        <Card>
          <div className="small muted">Total Referrals</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 700, marginTop: 4 }}>
            {stats.totalReferrals}
          </div>
          <div className="small muted">{stats.activeSubscribers} active paying</div>
        </Card>
        <Card>
          <div className="small muted">Pending Commissions</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(balances.pendingKobo)}
          </div>
          <div className="small muted">Awaiting monthly settlement</div>
        </Card>
        <Card>
          <div className="small muted">Available to Withdraw</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(balances.availableKobo)}
          </div>
          <div className="small muted">Reserved: {formatNaira(balances.reservedKobo)}</div>
        </Card>
        <Card>
          <div className="small muted">Total Paid Out</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(balances.paidKobo)}
          </div>
          <div className="small muted">
            Lifetime earned: {formatNaira(balances.totalEarnedKobo)}
          </div>
        </Card>
        <Card>
          <div className="small muted">Current Tier</div>
          <div
            style={{
              fontSize: '1.45rem',
              fontWeight: 700,
              marginTop: 4,
              textTransform: 'capitalize',
            }}
          >
            {partner.tier}
          </div>
          <div className="small muted">
            Next: {target.next} ({Math.max(0, target.need - stats.activeSubscribers)} more)
          </div>
        </Card>
        <Card>
          <div className="small muted">Network &amp; Pipeline</div>
          <div style={{ fontSize: '1.45rem', fontWeight: 700, marginTop: 4 }}>
            {stats.directRecruits} L2 · {stats.openProspects} leads
          </div>
          <div className="small muted">{stats.renewing30d} renewals in 30 days</div>
        </Card>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: 16,
        }}
      >
        <Card title="Monthly Earnings (Last 6 Months)">
          {monthlyEarnings.length === 0 ? (
            <EmptyState icon="trending-up" title="No commission accruals yet">
              Commissions accrue automatically as your referred customers complete verified
              subscription payments.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th className="num-col">Net Accrued</th>
                  </tr>
                </thead>
                <tbody>
                  {monthlyEarnings.map((m) => (
                    <tr key={m.month}>
                      <td>
                        <strong>{m.month}</strong>
                      </td>
                      <td className="num num-col">{formatNaira(m.earned_kobo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Upcoming Customer Renewals">
          {upcomingRenewals.length === 0 ? (
            <EmptyState icon="users" title="No active subscribers yet">
              Share your customer referral link to onboard businesses and track renewals here.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Business</th>
                    <th>Plan</th>
                    <th>Status</th>
                    <th>Renewal Date</th>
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
                      <td className="small">
                        {r.current_period_end
                          ? new Date(r.current_period_end).toLocaleDateString()
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div style={{ marginTop: 16 }}>
        <Card title="Active Commission Schedule">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}>
            <Badge tone="neutral">Schedule v{activeRate.version}</Badge>
            <span className="small">
              <strong>Direct (L1):</strong> {(activeRate.l1Year1Bps / 100).toFixed(1)}% Year 1 ·{' '}
              {(activeRate.l1LaterBps / 100).toFixed(1)}% Renewals
            </span>
            <span className="small">
              <strong>Recruit Override (L2):</strong> {(activeRate.l2Year1Bps / 100).toFixed(1)}%
              Year 1 · {(activeRate.l2LaterBps / 100).toFixed(1)}% Renewals (
              {activeRate.l2Base.replace('_', ' ')})
            </span>
            <Link className="link small" href="/support" style={{ marginLeft: 'auto' }}>
              {stats.unreadAlerts > 0
                ? `${stats.unreadAlerts} unread alerts →`
                : 'Support & alerts →'}
            </Link>
          </div>
        </Card>
      </div>
    </>
  );
}
