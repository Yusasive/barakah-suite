'use client';
import { Alert, Badge, Card, formatNaira, Icon, PageHead, Skeleton, Stat } from '@barakah/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError, get } from '@/lib/api';
import { sectionOf } from '@/lib/nav';
import { useSession } from '@/lib/session';

interface Overview {
  tenants: number;
  users: number;
  newThisWeek: number;
  signupsByMonth: Array<{ month: string; count: number }>;
  subscriptions: Record<string, number>;
  trialsEndingSoon: number;
  /** null for roles that may not read finance figures */
  revenue: { thisMonth: string; lastMonth: string } | null;
  plans: Array<{ name: string; count: number }>;
  recentTenants: Array<{
    id: string;
    name: string;
    createdAt: string;
    status: string;
    plan: string | null;
    subscription: string | null;
  }>;
  enquiriesWaiting: number;
  totals?: {
    employees: number;
    inventoryItems: number;
    documents: number;
    assets: number;
  };
  recentEnquiries: Array<{
    id: string;
    kind: string;
    name: string;
    business: string | null;
    createdAt: string;
    handled: boolean;
  }>;
}

const n = (v: number | undefined) => (v ?? 0).toLocaleString('en-NG');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym;

function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.round(hrs / 24);
  if (days === 1) return 'yesterday';
  if (days < 8) return `${days} days ago`;
  return new Date(iso).toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Africa/Lagos',
  });
}
const greeting = () => {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: 'numeric',
      hour12: false,
      timeZone: 'Africa/Lagos',
    }).format(new Date()),
  );
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
const today = () =>
  new Date().toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  });

const STATUS: Array<{ key: string; label: string; cls: string }> = [
  { key: 'active', label: 'Paying', cls: 'b0' },
  { key: 'trialing', label: 'On a trial', cls: 'b1' },
  { key: 'past_due', label: 'Payment overdue', cls: 'b2' },
  { key: 'expired', label: 'Expired', cls: 'b4' },
  { key: 'cancelled', label: 'Cancelled', cls: 'bx' },
];
const SUB_BADGE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  active: 'success',
  trialing: 'info',
  past_due: 'warning',
  expired: 'danger',
  cancelled: 'neutral',
};

function revenueTrend(thisMonth: bigint, lastMonth: bigint): { icon?: string; text: string } {
  if (lastMonth === 0n)
    return { text: thisMonth === 0n ? 'No payments yet' : 'First payments this month' };
  const pct = Number(((thisMonth - lastMonth) * 1000n) / lastMonth) / 10;
  if (pct === 0) return { text: 'Level with last month' };
  return {
    icon: pct > 0 ? 'arrow-up-right' : 'arrow-down-right',
    text: `${Math.abs(pct).toLocaleString('en-NG')}% on last month`,
  };
}

const SHORTCUTS = [
  { href: '/approvals', icon: 'check-check', label: 'Approvals', hint: 'Second-person sign-off' },
  { href: '/kyc', icon: 'shield-check', label: 'KYC review', hint: 'Verification queue' },
  { href: '/funding', icon: 'hand-coins', label: 'Funding', hint: 'Applications & AFCR' },
  { href: '/support', icon: 'life-buoy', label: 'Support', hint: 'Tickets and access' },
  { href: '/broadcasts', icon: 'bell', label: 'Broadcasts', hint: 'Message businesses' },
  { href: '/audit', icon: 'file-check', label: 'Audit log', hint: 'Everything staff did' },
];

export default function OverviewPage() {
  const { state } = useSession();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (state.status !== 'ready') return;
    get<Overview>('/admin/overview')
      .then(setData)
      .catch((e: ApiError) => setError(e.message));
  }, [state.status]);
  if (state.status !== 'ready') return null;
  const first = state.staff.name.split(' ')[0];

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data)
    return (
      <>
        <PageHead title={`${greeting()}, ${first}`} sub="Loading the platform figures…" />
        <Skeleton lines={5} />
      </>
    );

  const subs = data.subscriptions;
  const paying = subs.active ?? 0;
  const trialing = subs.trialing ?? 0;
  const pastDue = subs.past_due ?? 0;
  const totalSubs = STATUS.reduce((a, s) => a + (subs[s.key] ?? 0), 0);
  const trend = data.revenue
    ? revenueTrend(BigInt(data.revenue.thisMonth), BigInt(data.revenue.lastMonth))
    : null;
  const peak = Math.max(1, ...data.signupsByMonth.map((m) => m.count));
  const attention = [
    {
      icon: 'clock',
      text: 'trials end within a week',
      count: data.trialsEndingSoon,
      href: '/companies',
    },
    { icon: 'triangle-alert', text: 'payments are overdue', count: pastDue, href: '/companies' },
    {
      icon: 'inbox',
      text: 'requests from the site wait for a reply',
      count: data.enquiriesWaiting,
      href: '/requests',
    },
  ].filter((a) => a.count > 0);

  return (
    <>
      <section className="hero-card hero-admin" aria-label="Summary">
        <div className="hero-split">
          <div>
            <span className="eyebrow">Platform overview · {today()}</span>
            <h1>
              {greeting()}, {first}
            </h1>
            <p>
              {n(data.tenants)} {data.tenants === 1 ? 'business' : 'businesses'} on the platform:{' '}
              {n(paying)} paying and {n(trialing)} on a trial.{' '}
              {attention.length === 0
                ? 'Nothing needs your attention right now.'
                : `${n(attention.reduce((a, x) => a + x.count, 0))} things need your attention.`}
            </p>
          </div>
          {data.revenue && trend && (
            <div className="hero-aside">
              <span className="lbl">Subscription revenue this month</span>
              <span className="amt">{formatNaira(data.revenue.thisMonth)}</span>
              <span className="small trend">
                {trend.icon && <Icon name={trend.icon} size="sm" />}
                {trend.text}
              </span>
            </div>
          )}
        </div>
      </section>

      <div className="stats">
        <Stat
          label="Businesses"
          icon="building-2"
          value={n(data.tenants)}
          hint={
            data.newThisWeek > 0 ? `${n(data.newThisWeek)} new this week` : 'None new this week'
          }
        />
        <Stat
          label="People"
          icon="users"
          chip="blue"
          value={n(data.users)}
          hint="Across all businesses"
        />
        <Stat
          label="Paying"
          icon="credit-card"
          value={n(paying)}
          hint={pastDue > 0 ? `${n(pastDue)} payment overdue` : 'Subscriptions up to date'}
        />
        <Stat
          label="On a trial"
          icon="clock"
          chip="gold"
          value={n(trialing)}
          hint={
            data.trialsEndingSoon > 0
              ? `${n(data.trialsEndingSoon)} ending this week`
              : 'None ending this week'
          }
        />
      </div>

      {data.totals && (
        <div className="stats">
          <Stat
            label="Employees"
            icon="users"
            chip="blue"
            value={n(data.totals.employees)}
            hint="Staff records across tenants"
          />
          <Stat
            label="Inventory Items"
            icon="package"
            value={n(data.totals.inventoryItems)}
            hint="Active SKU catalogue"
          />
          <Stat
            label="Documents"
            icon="file-text"
            chip="gold"
            value={n(data.totals.documents)}
            hint="Stored repository files"
          />
          <Stat
            label="Fixed Assets"
            icon="landmark"
            value={n(data.totals.assets)}
            hint="Tracked company assets"
          />
        </div>
      )}

      <div className="cols-2">
        <Card>
          <div className="card-head">
            <h2>New businesses</h2>
            <span className="muted small">Last six months</span>
          </div>
          <div
            className="bars"
            role="img"
            aria-label={`New businesses by month: ${data.signupsByMonth.map((m) => `${monthName(m.month)} ${m.count}`).join(', ')}`}
          >
            {data.signupsByMonth.map((m, i) => (
              <div key={m.month} className="bar-col">
                <b>{n(m.count)}</b>
                <span
                  className={`bar${i === data.signupsByMonth.length - 1 ? ' now' : ''}`}
                  style={{ blockSize: `${Math.max(4, (m.count / peak) * 100)}%` }}
                />
                <small>{monthName(m.month)}</small>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <div className="card-head">
            <h2>Subscriptions</h2>
            <span className="muted small">{n(totalSubs)} in all</span>
          </div>
          {totalSubs === 0 ? (
            <p className="muted small">
              No subscriptions yet. They appear here as businesses sign up.
            </p>
          ) : (
            <>
              <div className="ageing-bar" role="img" aria-label="Subscriptions by status">
                {STATUS.filter((s) => (subs[s.key] ?? 0) > 0).map((s) => (
                  <span key={s.key} className={s.cls} style={{ flexGrow: subs[s.key] }} />
                ))}
              </div>
              <ul className="ageing-legend">
                {STATUS.map((s) => (
                  <li key={s.key}>
                    <span className={`dot ${s.cls}`} aria-hidden="true" />
                    <span className="muted">{s.label}</span>
                    <strong className="money">{n(subs[s.key])}</strong>
                  </li>
                ))}
              </ul>
              {data.plans.length > 0 && (
                <>
                  <h3 className="mini-title">Most used plans</h3>
                  <ul className="list">
                    {data.plans.slice(0, 4).map((p) => (
                      <li key={p.name}>
                        <span>{p.name}</span>
                        <strong>{n(p.count)}</strong>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </Card>
      </div>

      <Card>
        <div className="card-head">
          <h2>Needs attention</h2>
        </div>
        {attention.length === 0 ? (
          <div className="all-clear">
            <Icon name="circle-check" /> Nothing needs attention. No trials ending this week, no
            overdue payments, and no requests waiting.
          </div>
        ) : (
          <ul className="attention">
            {attention.map((a) => (
              <li key={a.text}>
                <Link href={a.href} className="attention-row">
                  <span className="attention-icon" aria-hidden="true">
                    <Icon name={a.icon} />
                  </span>
                  <span>
                    <strong>{n(a.count)}</strong> {a.text}
                  </span>
                  <Icon name="chevron-right" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="cols-2">
        <Card>
          <div className="card-head">
            <h2>Recent businesses</h2>
          </div>
          {data.recentTenants.length === 0 ? (
            <p className="muted small">No businesses yet.</p>
          ) : (
            <ul className="list">
              {data.recentTenants.map((t) => (
                <li key={t.id}>
                  <span className="party">
                    <span className="party-badge" aria-hidden="true">
                      {(t.name.trim()[0] ?? '?').toUpperCase()}
                    </span>
                    <span>
                      {t.name}
                      <br />
                      <span className="muted small">
                        {t.plan ?? 'No plan'} · {ago(t.createdAt)}
                      </span>
                    </span>
                  </span>
                  {t.status !== 'active' ? (
                    <Badge tone="danger">{t.status === 'suspended' ? 'Suspended' : 'Closed'}</Badge>
                  ) : t.subscription ? (
                    <Badge tone={SUB_BADGE[t.subscription] ?? 'neutral'}>
                      {STATUS.find((s) => s.key === t.subscription)?.label ?? t.subscription}
                    </Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <div className="card-head">
            <h2>Latest requests</h2>
            <span className="muted small">From the public site</span>
          </div>
          {data.recentEnquiries.length === 0 ? (
            <p className="muted small">
              No requests yet. Contact and demo requests from the site appear here.
            </p>
          ) : (
            <ul className="list">
              {data.recentEnquiries.map((e) => (
                <li key={e.id}>
                  <span>
                    {e.name}
                    <br />
                    <span className="muted small">
                      {e.business ? `${e.business} · ` : ''}
                      {ago(e.createdAt)}
                    </span>
                  </span>
                  <span className="req-tags">
                    <Badge tone={e.kind === 'demo' ? 'info' : 'neutral'}>
                      {e.kind === 'demo' ? 'Demo' : 'Contact'}
                    </Badge>
                    {!e.handled && <Badge tone="warning">New</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <div className="card-head">
          <h2>Jump to</h2>
          <span className="muted small">Review queues and tools</span>
        </div>
        <nav className="quick-links" aria-label="Shortcuts">
          {SHORTCUTS.filter((q) => {
            const need = sectionOf(q.href.slice(1))?.permission;
            return !need || !state.staff.permissions || state.staff.permissions.includes(need);
          }).map((q) => (
            <Link key={q.href} href={q.href} className="quick-link">
              <span className="list-icon" aria-hidden="true">
                <Icon name={q.icon} size="sm" />
              </span>
              <span>
                {q.label}
                <small>{q.hint}</small>
              </span>
            </Link>
          ))}
        </nav>
      </Card>
    </>
  );
}
