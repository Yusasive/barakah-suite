'use client';
import { Alert, Badge, Card, EmptyState, Icon, PageHead, Skeleton } from '@barakah/ui';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { ActionBar } from '@/components/company/action-bar';
import { NotesTab } from '@/components/company/notes-tab';
import { PeopleTab } from '@/components/company/people-tab';
import { ApiError, get } from '@/lib/api';
import { ATTENTION_LABEL, day, LIFECYCLE, naira, relative, when } from '@/lib/companies';
import type { CompanyDetail } from '@/lib/company-detail';

type TabKey = 'overview' | 'people' | 'billing' | 'activity' | 'notes';

function CompanyPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const [d, setD] = useState<CompanyDetail | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);

  const load = useCallback(
    () =>
      get<CompanyDetail>(`/admin/companies/${id}`)
        .then((x) => {
          setD(x);
          setError(null);
        })
        .catch((e: ApiError) => setError({ status: e.status, message: e.message })),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const tabs: Array<[TabKey, string]> = d
    ? [
        ['overview', 'Overview'],
        ...(d.people ? [['people', 'People'] as [TabKey, string]] : []),
        ...(d.billing ? [['billing', 'Billing'] as [TabKey, string]] : []),
        ...(d.activity ? [['activity', 'Activity'] as [TabKey, string]] : []),
        ['notes', 'Notes and follow-ups'],
      ]
    : [];
  const wanted = (params.get('tab') as TabKey | null) ?? 'overview';
  const tab: TabKey = tabs.some(([k]) => k === wanted) ? wanted : 'overview';
  const pick = (k: TabKey) =>
    router.replace(`/companies/${id}${k === 'overview' ? '' : `?tab=${k}`}`, { scroll: false });

  if (error)
    return error.status === 404 ? (
      <EmptyState
        icon="building-2"
        title="That business was not found"
        action={
          <Link className="btn btn-secondary" href="/companies">
            Back to companies
          </Link>
        }
      >
        It may have been removed, or the link is wrong.
      </EmptyState>
    ) : (
      <Alert tone="danger">{error.message}</Alert>
    );
  if (!d) return <Skeleton lines={8} />;

  const c = d.company;
  const life = LIFECYCLE[c.lifecycle];
  const sub = d.subscription;

  return (
    <>
      <Link className="back-link" href="/companies">
        <Icon name="arrow-left" size="sm" /> Companies
      </Link>
      <PageHead
        title={c.name}
        sub={[c.plan, c.ownerEmail && `owner ${c.ownerEmail}`, c.state].filter(Boolean).join(' · ')}
        actions={<Badge tone={life.tone}>{life.label}</Badge>}
      />

      {c.lifecycle === 'suspended' || c.lifecycle === 'closed' ? (
        <Alert tone="danger">
          {c.lifecycle === 'suspended' ? 'Suspended' : 'Closed'}
          {c.statusChangedAt && ` on ${day(c.statusChangedAt)}`}
          {c.statusChangedBy && ` by ${c.statusChangedBy}`}.
          {c.statusReason && <> Reason given: {c.statusReason}</>} Nobody in this business can use
          the app.
        </Alert>
      ) : null}

      <ActionBar detail={d} reload={load} />

      <div className="summary-grid">
        <div className="summary-item">
          <span className="muted small">Plan</span>
          <strong>{c.plan ?? 'None'}</strong>
          {sub && <span className="muted small">billed {sub.billingPeriod}</span>}
        </div>
        <div className="summary-item">
          <span className="muted small">
            {c.lifecycle === 'trialing' ? 'Trial ends' : 'Paid until'}
          </span>
          <strong>{day(c.lifecycle === 'trialing' ? c.trialEndsAt : sub?.periodEnd)}</strong>
          <span className="muted small">
            {relative(c.lifecycle === 'trialing' ? c.trialEndsAt : sub?.periodEnd)}
          </span>
        </div>
        <div className="summary-item">
          <span className="muted small">People</span>
          <strong>
            {d.usage ? `${d.usage.seats} of ${d.usage.seatLimit ?? 'unlimited'}` : c.people}
          </strong>
          <span className="muted small">seats in use</span>
        </div>
        <div className="summary-item">
          <span className="muted small">Last active</span>
          <strong title={c.lastActiveAt ? when(c.lastActiveAt) : undefined}>
            {relative(c.lastActiveAt)}
          </strong>
          <span className="muted small">
            {c.invoices} invoice{c.invoices === 1 ? '' : 's'} issued
          </span>
        </div>
        {d.billing && (
          <div className="summary-item">
            <span className="muted small">Paid to date</span>
            <strong>{naira(d.billing.totalPaid)}</strong>
            <span className="muted small">
              {d.billing.openInvoices} open invoice{d.billing.openInvoices === 1 ? '' : 's'}
            </span>
          </div>
        )}
      </div>

      <nav className="tabs" aria-label="This business">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            className="tab"
            aria-current={tab === k ? 'page' : undefined}
            onClick={() => pick(k)}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === 'overview' && (
        <>
          {Object.entries(ATTENTION_LABEL).some(
            ([k]) =>
              ({
                trial_ending: c.signals.trialEnding,
                stalled: c.signals.stalled,
                unverified: c.signals.unverified,
                inactive: c.signals.inactive,
              })[k],
          ) && (
            <Card title="Worth a look">
              <ul className="check-points">
                {c.signals.trialEnding && (
                  <li>
                    <Icon name="clock" size="sm" /> {ATTENTION_LABEL.trial_ending}.
                  </li>
                )}
                {c.signals.stalled && (
                  <li>
                    <Icon name="file-text" size="sm" /> {ATTENTION_LABEL.stalled}: signed up{' '}
                    {relative(c.createdAt)} and still none. They may need help getting started.
                  </li>
                )}
                {c.signals.unverified && (
                  <li>
                    <Icon name="mail" size="sm" /> {ATTENTION_LABEL.unverified}. Check the e-mails
                    tab, then resend it.
                  </li>
                )}
                {c.signals.inactive && (
                  <li>
                    <Icon name="users" size="sm" /> {ATTENTION_LABEL.inactive}.
                  </li>
                )}
              </ul>
            </Card>
          )}
          <div className="two-col">
            <Card title="About this business">
              <dl className="kv">
                <dt>Owner</dt>
                <dd>
                  {c.ownerEmail ?? '—'}
                  {c.ownerPhone && (
                    <>
                      <br />
                      <span className="muted small">{c.ownerPhone}</span>
                    </>
                  )}
                  <br />
                  <span className="muted small">
                    {c.ownerVerified ? 'E-mail confirmed' : 'E-mail not confirmed yet'}
                  </span>
                </dd>
                <dt>Business contact</dt>
                <dd>{[c.email, c.phone].filter(Boolean).join(' · ') || '—'}</dd>
                <dt>Address</dt>
                <dd>{[c.address, c.state, c.country].filter(Boolean).join(', ') || '—'}</dd>
                <dt>Kind of business</dt>
                <dd>{c.category ?? '—'}</dd>
                <dt>Joined</dt>
                <dd>
                  {day(c.createdAt)} ({relative(c.createdAt)})
                </dd>
                <dt>Referred by code</dt>
                <dd>{c.referralCode ?? '—'}</dd>
              </dl>
            </Card>
            <Card title="Plan and trial">
              {sub ? (
                <dl className="kv">
                  <dt>Plan</dt>
                  <dd>
                    {sub.planName}{' '}
                    <span className="muted small">
                      ({naira(sub.billingPeriod === 'monthly' ? sub.monthlyPrice : sub.yearlyPrice)}{' '}
                      a {sub.billingPeriod === 'monthly' ? 'month' : 'year'})
                    </span>
                  </dd>
                  <dt>Status today</dt>
                  <dd>
                    <Badge tone={life.tone}>{life.label}</Badge>{' '}
                    <span className="muted small">stored as {sub.storedStatus}</span>
                  </dd>
                  {sub.trialEndsAt && (
                    <>
                      <dt>Trial ends</dt>
                      <dd>{day(sub.trialEndsAt)}</dd>
                    </>
                  )}
                  {sub.periodEnd && (
                    <>
                      <dt>Current period</dt>
                      <dd>
                        {day(sub.periodStart)} to {day(sub.periodEnd)}
                      </dd>
                    </>
                  )}
                  <dt>Grace after a missed renewal</dt>
                  <dd>{sub.graceDays} days</dd>
                  {sub.cancelAtPeriodEnd && (
                    <>
                      <dt>Cancelling</dt>
                      <dd>Ends at the end of the period</dd>
                    </>
                  )}
                  {sub.pendingPlan && (
                    <>
                      <dt>Change at renewal</dt>
                      <dd>
                        {sub.pendingPlan} ({sub.pendingPeriod})
                      </dd>
                    </>
                  )}
                  <dt>Seats</dt>
                  <dd>
                    {d.usage?.seats} of {sub.seatLimit ?? 'unlimited'}
                  </dd>
                  <dt>Modules</dt>
                  <dd className="chips">
                    {sub.modules.map((m) => (
                      <Badge key={m}>{m}</Badge>
                    ))}
                  </dd>
                </dl>
              ) : (
                <p className="muted">This business has no subscription.</p>
              )}
            </Card>
          </div>
        </>
      )}

      {tab === 'people' && d.people && <PeopleTab detail={d} reload={load} />}

      {tab === 'billing' && d.billing && (
        <Card title="Invoices and payments">
          {d.billing.invoices.length === 0 ? (
            <p className="muted">No invoices yet. A business on a free trial has none.</p>
          ) : (
            <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Invoices">
              <table className="table">
                <caption className="visually-hidden">Invoices to this business</caption>
                <thead>
                  <tr>
                    <th>Number</th>
                    <th>For</th>
                    <th>Raised</th>
                    <th className="num-col">Total</th>
                    <th>Status</th>
                    <th>Paid</th>
                  </tr>
                </thead>
                <tbody>
                  {d.billing.invoices.map((i) => (
                    <tr key={i.id}>
                      <td>
                        <strong>{i.number}</strong>
                      </td>
                      <td>
                        {i.plan}{' '}
                        <span className="muted small">
                          {i.period}, {i.kind.replace('_', ' ')}
                        </span>
                      </td>
                      <td>{day(i.createdAt)}</td>
                      <td className="num-col">{naira(i.total)}</td>
                      <td>
                        <Badge
                          tone={
                            i.status === 'paid'
                              ? 'success'
                              : i.status === 'open'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {i.status === 'paid' ? 'Paid' : i.status === 'open' ? 'Waiting' : 'Void'}
                        </Badge>
                      </td>
                      <td>
                        {i.paidAt ? day(i.paidAt) : '—'}
                        {i.provider && (
                          <>
                            <br />
                            <span className="muted small">
                              {i.provider === 'offline'
                                ? 'recorded by staff'
                                : (i.method ?? i.provider)}
                              {i.reference ? `, ${i.reference}` : ''}
                            </span>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'activity' && d.activity && (
        <>
          <Card title="E-mails to this business">
            {d.activity.emails.length === 0 ? (
              <p className="muted">Nothing has been e-mailed to this business yet.</p>
            ) : (
              <div className="table-wrap stack" tabIndex={0} role="region" aria-label="E-mails">
                <table className="table">
                  <caption className="visually-hidden">E-mails sent to this business</caption>
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>To</th>
                      <th>What</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.activity.emails.map((e, i) => (
                      <tr key={`${e.at}${i}`}>
                        <td>{when(e.at)}</td>
                        <td>{e.to}</td>
                        <td>
                          {e.subject ?? e.kind}
                          <br />
                          <span className="muted small">{e.kind.replace('_', ' ')}</span>
                        </td>
                        <td>
                          <Badge
                            tone={
                              e.status === 'sent'
                                ? 'success'
                                : e.status === 'queued'
                                  ? 'info'
                                  : 'danger'
                            }
                          >
                            {e.status === 'sent'
                              ? 'Sent'
                              : e.status === 'queued'
                                ? 'Waiting to send'
                                : e.status === 'bounced'
                                  ? 'Bounced'
                                  : 'Did not send'}
                          </Badge>
                          {e.error && (
                            <>
                              <br />
                              <span className="muted small">{e.error}</span>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title="What has happened in this business">
            {d.activity.events.length === 0 ? (
              <p className="muted">Nothing recorded yet.</p>
            ) : (
              <ul className="list">
                {d.activity.events.map((e, i) => (
                  <li key={`${e.at}${i}`}>
                    <span>
                      <strong>{e.who}</strong>
                      {e.role ? ` (${e.role})` : ''}: {e.summary ?? `${e.module} ${e.action}`}
                    </span>
                    <span className="muted small">{when(e.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      {tab === 'notes' && <NotesTab detail={d} reload={load} />}
    </>
  );
}

export default function CompanyDetailPage() {
  return (
    <Suspense fallback={<Skeleton lines={8} />}>
      <CompanyPage />
    </Suspense>
  );
}
