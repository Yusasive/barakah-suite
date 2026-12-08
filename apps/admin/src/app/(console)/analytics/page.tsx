'use client';
import {
  Alert,
  Card,
  EmptyState,
  formatNaira,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
} from '@barakah/ui';
import { useEffect, useState } from 'react';
import { ApiError, get } from '@/lib/api';

interface Analytics {
  asOf: string;
  mrr: Array<{ month: string; mrrKobo: string; payingCompanies: number }>;
  churn: Array<{ month: string; payingAtStart: number; churned: number; rate: number | null }>;
  conversion: Array<{
    month: string;
    trials: number;
    converted: number;
    stillTrialing: number;
    rate: number | null;
  }>;
  conversionSummary: {
    trialsEnded: number;
    converted: number;
    rate: number | null;
    medianDaysToPay: number | null;
  };
  modules: Array<{
    key: string;
    label: string;
    activeCompanies: number;
    entitledCompanies: number;
    actions: number;
    rate: number | null;
    storageBytes?: number;
    rowCount?: number;
  }>;
  storage?: {
    totalDatabaseBytes: number;
    trackedModulesBytes: number;
    coreAndPlatformBytes: number;
  };
}

function formatBytes(bytes: number | undefined): string {
  const b = bytes ?? 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym;
const monthYear = (ym: string) => `${monthName(ym)} ${ym.slice(0, 4)}`;
const n = (v: number) => v.toLocaleString('en-NG');
const pct = (v: number | null) => (v == null ? 'n/a' : `${v}%`);
/** whole naira, for figures read at a glance */
const naira = (kobo: string) =>
  formatNaira(((BigInt(kobo) / 100n) * 100n).toString()).replace(/\.00$/, '');

/** Bars for a monthly series, the current month picked out; the numbers are also in the label for screen readers. */
function Bars({
  label,
  items,
}: {
  label: string;
  items: Array<{ month: string; value: number; shown: string }>;
}) {
  const peak = Math.max(1, ...items.map((i) => i.value));
  return (
    <div
      className="bars"
      role="img"
      aria-label={`${label}: ${items.map((i) => `${monthYear(i.month)} ${i.shown}`).join(', ')}`}
    >
      {items.map((i, idx) => (
        <div key={i.month} className="bar-col" title={`${monthYear(i.month)}: ${i.shown}`}>
          <b>{i.shown}</b>
          <span
            className={`bar${idx === items.length - 1 ? ' now' : ''}`}
            style={{ blockSize: `${Math.max(4, (i.value / peak) * 100)}%` }}
          />
          <small>{monthName(i.month)}</small>
        </div>
      ))}
    </div>
  );
}

/** Admin analytics (FEAT-07): revenue trend, churn, trial conversion and module usage. */
export default function AnalyticsPage() {
  const [months, setMonths] = useState(12);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    get<Analytics>(`/admin/analytics?months=${months}`)
      .then((d) => alive && setData(d))
      .catch(
        (e) => alive && setError(e instanceof ApiError ? e.message : 'Could not load analytics'),
      );
    return () => {
      alive = false;
    };
  }, [months]);

  const head = (
    <PageHead
      title="Analytics"
      sub="How the platform earns, keeps and grows its businesses."
      actions={
        <SelectField
          label="Period"
          value={String(months)}
          onChange={(e) => {
            setData(null);
            setMonths(Number(e.target.value));
          }}
        >
          <option value="6">Last 6 months</option>
          <option value="12">Last 12 months</option>
          <option value="24">Last 24 months</option>
        </SelectField>
      }
    />
  );
  if (error)
    return (
      <>
        {head}
        <Alert tone="danger">{error}</Alert>
      </>
    );
  if (!data)
    return (
      <>
        {head}
        <div className="stats">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} lines={2} />
          ))}
        </div>
        <Skeleton lines={8} />
      </>
    );

  const now = data.mrr[data.mrr.length - 1]!;
  const before = data.mrr[data.mrr.length - 2];
  const growth =
    before && BigInt(before.mrrKobo) > 0n
      ? Number(((BigInt(now.mrrKobo) - BigInt(before.mrrKobo)) * 1000n) / BigInt(before.mrrKobo)) /
        10
      : null;
  const churnTotals = data.churn.reduce(
    (a, c) => ({ start: a.start + c.payingAtStart, gone: a.gone + c.churned }),
    { start: 0, gone: 0 },
  );
  const avgChurn =
    churnTotals.start > 0 ? Math.round((churnTotals.gone / churnTotals.start) * 1000) / 10 : null;
  const cs = data.conversionSummary;
  const modulesUsed = data.modules.filter((m) => m.activeCompanies > 0);

  return (
    <>
      {head}
      <div className="stats">
        <Stat
          icon="trending-up"
          chip="gold"
          label="Monthly recurring revenue"
          value={naira(now.mrrKobo)}
          hint={
            growth == null
              ? `${n(now.payingCompanies)} paying businesses`
              : `${growth >= 0 ? 'Up' : 'Down'} ${Math.abs(growth)}% on last month`
          }
        />
        <Stat
          icon="users"
          label="Paying businesses"
          value={n(now.payingCompanies)}
          hint="Paid up, or within their grace days"
        />
        <Stat
          icon="check-check"
          chip="blue"
          label="Trial to paid"
          value={pct(cs.rate)}
          hint={
            cs.trialsEnded
              ? `${n(cs.converted)} of ${n(cs.trialsEnded)} finished trials${cs.medianDaysToPay != null ? `, paying after ${cs.medianDaysToPay} days (median)` : ''}`
              : 'No trials have finished in this period'
          }
        />
        <Stat
          icon="arrow-down-right"
          chip="red"
          label="Monthly churn"
          value={pct(avgChurn)}
          hint={`${n(churnTotals.gone)} businesses stopped paying in this period`}
        />
      </div>

      <Card>
        <div className="card-head">
          <h2>Monthly recurring revenue</h2>
          <span className="muted small">At each month&rsquo;s end; this month so far</span>
        </div>
        {data.mrr.every((m) => m.mrrKobo === '0') ? (
          <EmptyState icon="trending-up" title="No paid subscriptions yet">
            Revenue appears here once businesses pay for a plan.
          </EmptyState>
        ) : (
          <Bars
            label="Monthly recurring revenue"
            items={data.mrr.map((m) => ({
              month: m.month,
              value: Number(BigInt(m.mrrKobo) / 100n),
              shown: naira(m.mrrKobo),
            }))}
          />
        )}
        <p className="muted small">
          Each business counts at the list price of the plan it last paid for, a yearly plan as a
          twelfth of its price, from the day it pays until its period and grace days end.
        </p>
      </Card>

      <div className="cols-2">
        <Card>
          <div className="card-head">
            <h2>Trial to paid, by sign-up month</h2>
          </div>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Trial conversion">
            <table className="table compact">
              <caption className="visually-hidden">
                Trials started each month and how many paid
              </caption>
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="num">Trials</th>
                  <th className="num">Paid</th>
                  <th className="num">Still trialling</th>
                  <th className="num">Converted</th>
                </tr>
              </thead>
              <tbody>
                {[...data.conversion].reverse().map((c) => (
                  <tr key={c.month}>
                    <td style={{ whiteSpace: 'nowrap' }}>{monthYear(c.month)}</td>
                    <td className="num">{n(c.trials)}</td>
                    <td className="num">{n(c.converted)}</td>
                    <td className="num">{n(c.stillTrialing)}</td>
                    <td className="num">
                      <b>{pct(c.rate)}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            Converted counts only trials that have finished, so recent months are not understated.
          </p>
        </Card>

        <Card>
          <div className="card-head">
            <h2>Churn</h2>
            <span className="muted small">
              Businesses paying at a month&rsquo;s start, gone by its end
            </span>
          </div>
          {churnTotals.gone === 0 ? (
            <EmptyState icon="users" title="No business stopped paying">
              {churnTotals.start
                ? 'Every business paying at the start of a month was still paying at its end.'
                : 'Churn appears here once businesses are paying for a plan.'}
            </EmptyState>
          ) : (
            <Bars
              label="Businesses that stopped paying"
              items={data.churn.map((c) => ({
                month: c.month,
                value: c.churned,
                shown: n(c.churned),
              }))}
            />
          )}
          <ul className="list small">
            {[...data.churn]
              .reverse()
              .filter((c) => c.payingAtStart > 0)
              .slice(0, 3)
              .map((c) => (
                <li key={c.month}>
                  {monthYear(c.month)}: {n(c.churned)} of {n(c.payingAtStart)} ({pct(c.rate)})
                </li>
              ))}
          </ul>
        </Card>
      </div>

      <Card>
        <div className="card-head">
          <h2>Module usage &amp; server storage</h2>
          <span className="muted small">
            Last 30 days
            {data.storage
              ? ` · Total server DB: ${formatBytes(data.storage.totalDatabaseBytes)} (Modules: ${formatBytes(data.storage.trackedModulesBytes)}, Core/System: ${formatBytes(data.storage.coreAndPlatformBytes)})`
              : ''}
          </span>
        </div>
        {modulesUsed.length === 0 && (
          <p className="muted small">
            No business has recorded work in any module in the last 30 days.
          </p>
        )}
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Module usage">
          <table className="table compact">
            <caption className="visually-hidden">
              Businesses working in each module against businesses whose plan includes it
            </caption>
            <thead>
              <tr>
                <th>Module</th>
                <th className="num">Businesses using it</th>
                <th className="num">Have it on their plan</th>
                <th>Adoption</th>
                <th className="num">Actions</th>
                <th className="num">Records</th>
                <th className="num">Server space</th>
              </tr>
            </thead>
            <tbody>
              {data.modules.map((m) => (
                <tr key={m.key}>
                  <td>{m.label}</td>
                  <td className="num">{n(m.activeCompanies)}</td>
                  <td className="num">{n(m.entitledCompanies)}</td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-2)' }}>
                      <div className="progress" aria-hidden="true" style={{ flex: '1 1 80px' }}>
                        <i style={{ inlineSize: `${Math.min(100, m.rate ?? 0)}%` }} />
                      </div>
                      <span className="small" style={{ minInlineSize: '3.5em', textAlign: 'end' }}>
                        {pct(m.rate)}
                      </span>
                    </div>
                  </td>
                  <td className="num">{n(m.actions)}</td>
                  <td className="num">{n(m.rowCount ?? 0)}</td>
                  <td className="num">
                    <strong>{formatBytes(m.storageBytes)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          A business uses a module when someone in it records, changes or approves something there.
          Server space includes each module&rsquo;s PostgreSQL tables, indexes, and stored files.
        </p>
      </Card>
    </>
  );
}
