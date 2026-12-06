'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { Drawer, PAGE_SIZE, Pager, SectionTabs, Toolbar } from '@/components/console';
import { act, ApiError, get, qs } from '@/lib/api';
import { useSession } from '@/lib/session';

type Status = 'open' | 'resolved' | 'muted';
interface Summary {
  errors: {
    lastDay: number;
    lastHour: number;
    open: number;
    newToday: number;
    byHour: Array<{ hour: string; count: number }>;
  };
  queues: {
    events: { waiting: number; oldestMinutes: number; failedToday: number };
    emails: { waiting: number; failedToday: number };
    checkedAt: string;
  } | null;
}
interface Row {
  id: string;
  source: string;
  name: string;
  message: string;
  location: string | null;
  status: Status;
  count: number;
  lastDay: number;
  companies: number;
  firstSeen: string;
  lastSeen: string;
}
interface Detail extends Omit<Row, 'lastDay' | 'companies'> {
  resolvedAt: string | null;
  resolvedBy: string | null;
  events: Array<{
    id: string;
    at: string;
    method: string | null;
    path: string | null;
    httpStatus: number | null;
    requestId: string | null;
    company: { id: string; name: string } | null;
    message: string;
    stack: string | null;
    context: Record<string, unknown>;
  }>;
}

const SOURCES: Record<string, string> = {
  api: 'API',
  worker: 'Background jobs',
  web: 'Business app',
  admin: 'Console',
  system: 'System check',
};
const n = (v: number) => v.toLocaleString('en-NG');
function ago(iso: string | null): string {
  if (!iso) return '';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
}
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function Monitoring() {
  const { state } = useSession();
  const toast = useToast();
  const params = useSearchParams();
  const perms = state.status === 'ready' ? state.staff.permissions : undefined;
  const role = state.status === 'ready' ? state.staff.role : '';
  const can = (p: string) => (perms ? perms.includes(p) : role === 'super_admin');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState<number>();
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState<Status>('open');
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(params.get('error'));
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    get<Summary>('/admin/monitoring/summary')
      .then(setSummary)
      .catch((e: ApiError) => setError(e.message));
    get<{ errors: Row[]; total: number }>(
      `/admin/monitoring/errors${qs({ status, source: source || undefined, search: query || undefined, limit: PAGE_SIZE, offset })}`,
    )
      .then((d) => {
        setRows(d.errors);
        setTotal(d.total);
      })
      .catch((e: ApiError) => setError(e.message));
  }, [status, source, query, offset]);
  useEffect(load, [load]);
  // keep the figures fresh while the page is open
  useEffect(() => {
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    setDetail(null);
    if (!openId) return;
    get<Detail>(`/admin/monitoring/errors/${openId}`)
      .then(setDetail)
      .catch((e: ApiError) => toast(e.message, 'danger'));
  }, [openId, toast]);

  const change = async (to: Status) => {
    if (!detail) return;
    setBusy(true);
    try {
      await act('POST', `/admin/monitoring/errors/${detail.id}/status`, { status: to });
      toast(
        to === 'resolved'
          ? 'Marked as resolved. You will hear if it comes back'
          : to === 'muted'
            ? 'Muted. It is still counted, but sends no alerts'
            : 'Reopened',
        'success',
      );
      setDetail({ ...detail, status: to });
      load();
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const head = (
    <PageHead
      title="System health"
      sub="Errors from the API, background jobs and both web apps, grouped by kind. Staff who can see this page are e-mailed when a new error appears or a resolved one comes back."
    />
  );
  if (state.status === 'ready' && !can('system:read'))
    return (
      <>
        {head}
        <Alert tone="warning">Your role cannot see system health.</Alert>
      </>
    );

  const q = summary?.queues;
  const stuck = (q?.events.oldestMinutes ?? 0) >= 10;
  const peak = Math.max(1, ...(summary?.errors.byHour.map((h) => h.count) ?? [1]));

  return (
    <>
      {head}
      {error && <Alert tone="danger">{error}</Alert>}
      {!summary ? (
        <Skeleton lines={3} />
      ) : (
        <>
          <div className="stats">
            <Stat
              icon="triangle-alert"
              chip={summary.errors.lastHour > 0 ? 'red' : undefined}
              label="Errors, last 24 hours"
              value={n(summary.errors.lastDay)}
              hint={`${n(summary.errors.lastHour)} in the last hour`}
            />
            <Stat
              icon="circle-alert"
              chip="gold"
              label="Open errors"
              value={n(summary.errors.open)}
              hint={`${n(summary.errors.newToday)} new today`}
            />
            <Stat
              icon="activity"
              chip={stuck ? 'red' : 'blue'}
              tone={stuck ? 'danger' : undefined}
              label="Background events waiting"
              value={q ? n(q.events.waiting) : 'n/a'}
              hint={
                q
                  ? q.events.waiting
                    ? `Oldest waiting ${n(q.events.oldestMinutes)} min${q.events.failedToday ? `, ${n(q.events.failedToday)} failed today` : ''}`
                    : `All clear${q.events.failedToday ? `, ${n(q.events.failedToday)} failed today` : ''}`
                  : 'Background jobs have not reported yet'
              }
            />
            <Stat
              icon="mail"
              label="E-mails waiting"
              value={q ? n(q.emails.waiting) : 'n/a'}
              tone={q && q.emails.failedToday > 0 ? 'danger' : undefined}
              hint={
                q
                  ? `${n(q.emails.failedToday)} could not be delivered today · checked ${ago(q.checkedAt)}`
                  : ''
              }
            />
          </div>
          <Card>
            <div className="card-head">
              <h2>Errors by hour</h2>
              <span className="muted small">Last 24 hours</span>
            </div>
            <div
              className="bars bars-dense"
              role="img"
              aria-label={`Errors by hour: ${summary.errors.lastDay} in the last 24 hours, ${summary.errors.lastHour} in the last hour`}
            >
              {summary.errors.byHour.map((h, i) => (
                <div
                  key={h.hour}
                  className="bar-col"
                  title={`${new Date(h.hour).toLocaleTimeString(undefined, { hour: 'numeric' })}: ${h.count}`}
                >
                  <b>{h.count || ''}</b>
                  <span
                    className={`bar${i === summary.errors.byHour.length - 1 ? ' now' : ''}`}
                    style={{ blockSize: `${Math.max(3, (h.count / peak) * 100)}%` }}
                  />
                  <small>
                    {i % 4 === 0
                      ? new Date(h.hour).toLocaleTimeString(undefined, { hour: 'numeric' })
                      : ''}
                  </small>
                </div>
              ))}
            </div>
            <p className="muted small">
              If the whole system stops, it cannot report itself. An outside uptime check on the
              API&rsquo;s /health address covers that case.
            </p>
          </Card>
        </>
      )}

      <SectionTabs<Status>
        label="Errors by status"
        value={status}
        onChange={(s) => {
          setStatus(s);
          setOffset(0);
        }}
        items={[
          { key: 'open', label: 'Open', count: summary?.errors.open },
          { key: 'resolved', label: 'Resolved' },
          { key: 'muted', label: 'Muted' },
        ]}
      />
      <Toolbar
        label="Filter errors"
        onSubmit={() => {
          setQuery(search.trim());
          setOffset(0);
        }}
      >
        <TextField
          label="Search"
          placeholder="Error, message or place"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onBlur={() => {
            setQuery(search.trim());
            setOffset(0);
          }}
        />
        <SelectField
          label="Where"
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">Everywhere</option>
          {Object.entries(SOURCES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectField>
      </Toolbar>

      <Card>
        {!rows ? (
          <Skeleton lines={5} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon="circle-check"
            title={status === 'open' ? 'No open errors' : 'Nothing here'}
          >
            {status === 'open'
              ? 'Everything that went wrong has been dealt with. New errors appear here as they happen.'
              : 'Errors you resolve or mute appear here.'}
          </EmptyState>
        ) : (
          <>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Errors">
              <table className="table">
                <caption className="visually-hidden">Errors grouped by kind</caption>
                <thead>
                  <tr>
                    <th>Error</th>
                    <th>Where</th>
                    <th className="num">Times</th>
                    <th className="num">Businesses</th>
                    <th>Last seen</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td style={{ maxInlineSize: 520 }}>
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => setOpenId(r.id)}
                        >
                          <b>{r.name}</b>
                        </button>
                        <div className="small clamp-2">{r.message}</div>
                        {r.location && <div className="muted small clamp-1">{r.location}</div>}
                      </td>
                      <td>
                        <Badge tone={r.source === 'system' ? 'warning' : 'neutral'}>
                          {SOURCES[r.source] ?? r.source}
                        </Badge>
                      </td>
                      <td className="num">
                        {n(r.count)}
                        {r.lastDay > 0 && <div className="muted small">{n(r.lastDay)} today</div>}
                      </td>
                      <td className="num">{r.companies ? n(r.companies) : '-'}</td>
                      <td>
                        {ago(r.lastSeen)}
                        <div className="muted small">First {ago(r.firstSeen)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager total={total} offset={offset} onChange={setOffset} noun="errors" />
          </>
        )}
      </Card>

      <Drawer
        open={openId !== null}
        onClose={() => setOpenId(null)}
        title={detail?.name ?? 'Error'}
        sub={
          detail
            ? `${SOURCES[detail.source] ?? detail.source} · ${n(detail.count)} ${detail.count === 1 ? 'time' : 'times'}`
            : undefined
        }
        footer={
          detail && can('system:manage') ? (
            <div className="actions">
              {detail.status !== 'resolved' && (
                <Button loading={busy} onClick={() => void change('resolved')}>
                  Mark resolved
                </Button>
              )}
              {detail.status !== 'muted' && (
                <Button variant="secondary" loading={busy} onClick={() => void change('muted')}>
                  Mute alerts
                </Button>
              )}
              {detail.status !== 'open' && (
                <Button variant="secondary" loading={busy} onClick={() => void change('open')}>
                  Reopen
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {!detail ? (
          <Skeleton lines={6} />
        ) : (
          <div className="stack">
            <p>{detail.message}</p>
            <dl className="kv">
              <dt>Status</dt>
              <dd>
                <Badge
                  tone={
                    detail.status === 'open'
                      ? 'danger'
                      : detail.status === 'resolved'
                        ? 'success'
                        : 'neutral'
                  }
                >
                  {detail.status}
                </Badge>
                {detail.resolvedBy && (
                  <span className="muted small">
                    {' '}
                    by {detail.resolvedBy}, {ago(detail.resolvedAt)}
                  </span>
                )}
              </dd>
              {detail.location && (
                <>
                  <dt>Where</dt>
                  <dd className="small">{detail.location}</dd>
                </>
              )}
              <dt>First seen</dt>
              <dd>{when(detail.firstSeen)}</dd>
              <dt>Last seen</dt>
              <dd>{when(detail.lastSeen)}</dd>
            </dl>
            <h3 className="section-title" style={{ marginBlockStart: 'var(--s-3)' }}>
              Latest occurrences
            </h3>
            {detail.events.map((e) => (
              <details key={e.id} className="error-event">
                <summary>
                  <span>{when(e.at)}</span>
                  <span className="muted small">
                    {[
                      e.method && e.path ? `${e.method} ${e.path}` : e.path,
                      e.httpStatus,
                      e.company?.name,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </summary>
                <dl className="kv small">
                  {e.requestId && (
                    <>
                      <dt>Request ID</dt>
                      <dd>
                        <code>{e.requestId}</code>
                      </dd>
                    </>
                  )}
                  {typeof e.context.userAgent === 'string' && (
                    <>
                      <dt>Browser</dt>
                      <dd>{e.context.userAgent}</dd>
                    </>
                  )}
                </dl>
                {e.stack ? (
                  <pre className="error-stack">{e.stack}</pre>
                ) : (
                  <p className="muted small">No stack trace was recorded.</p>
                )}
              </details>
            ))}
          </div>
        )}
      </Drawer>
    </>
  );
}

/** System health (OPS-02): queues, and errors grouped by kind with what happened each time. */
export default function MonitoringPage() {
  return (
    <Suspense fallback={<Skeleton lines={6} />}>
      <Monitoring />
    </Suspense>
  );
}
