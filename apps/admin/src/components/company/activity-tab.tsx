'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  SelectField,
  Skeleton,
  TextField,
} from '@barakah/ui';
import { useEffect, useState } from 'react';
import { ApiError, get, qs } from '@/lib/api';
import { when } from '@/lib/companies';
import { useDebounced } from '@/lib/use-debounced';

const PAGE = 20;

interface EventRow {
  at: string;
  who: string;
  role: string | null;
  module: string;
  action: string;
  category: string;
  summary: string | null;
}
interface EmailRow {
  kind: string;
  to: string;
  subject: string | null;
  status: string;
  attempts: number;
  at: string;
  sentAt: string | null;
  error: string | null;
}
type Section = 'events' | 'emails';
interface Page<T> {
  rows: T[];
  total: number;
  more: boolean;
}

const CATEGORY: Record<string, string> = {
  security: 'Security',
  financial: 'Money',
  data: 'Records',
  access: 'Access',
};
const STATUS: Record<string, string> = {
  sent: 'Sent',
  queued: 'Waiting to send',
  failed: 'Failed, will retry',
  dead: 'Did not send',
  bounced: 'Bounced',
};
const statusTone = (s: string) =>
  s === 'sent' ? 'success' : s === 'queued' ? 'info' : s === 'failed' ? 'warning' : 'danger';

/** What has happened in a business and the e-mails sent to it: one list at a time, filtered, a page at a time. */
export function ActivityTab({ companyId }: { companyId: string }) {
  const [section, setSection] = useState<Section>('events');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Page<EventRow | EmailRow> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const term = useDebounced(search.trim());

  // a different list or filter starts again from the first page
  useEffect(() => setOffset(0), [section, term, kind, from, to]);
  useEffect(() => {
    let live = true;
    setError(null);
    const query = qs({
      section,
      search: term || undefined,
      ...(section === 'events' ? { category: kind || undefined } : { status: kind || undefined }),
      from: from || undefined,
      to: to || undefined,
      limit: PAGE,
      offset,
    });
    get<Page<EventRow | EmailRow>>(`/admin/companies/${companyId}/activity${query}`)
      .then((d) => live && setData(d))
      .catch((e: ApiError) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [companyId, section, term, kind, from, to, offset]);

  const pick = (s: Section) => {
    setSection(s);
    setKind('');
    setData(null);
  };
  const filtered = Boolean(term || kind || from || to);
  const rows = data?.rows ?? [];

  return (
    <Card title="Activity">
      <nav className="tabs" aria-label="Which list">
        <button
          type="button"
          className="tab"
          aria-current={section === 'events' ? 'page' : undefined}
          onClick={() => pick('events')}
        >
          What happened
        </button>
        <button
          type="button"
          className="tab"
          aria-current={section === 'emails' ? 'page' : undefined}
          onClick={() => pick('emails')}
        >
          E-mails sent
        </button>
      </nav>

      <div className="toolbar filter-bar">
        <TextField
          grow
          label="Search"
          type="search"
          value={search}
          autoComplete="off"
          placeholder={
            section === 'events' ? 'A person or what they did' : 'Subject, kind or address'
          }
          onChange={(e) => setSearch(e.target.value)}
        />
        {section === 'events' ? (
          <SelectField label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">All</option>
            {Object.entries(CATEGORY).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </SelectField>
        ) : (
          <SelectField label="Result" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">All</option>
            {Object.entries(STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </SelectField>
        )}
        <TextField
          label="From"
          type="date"
          value={from}
          max={to || undefined}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField
          label="To"
          type="date"
          value={to}
          min={from || undefined}
          onChange={(e) => setTo(e.target.value)}
        />
        {filtered && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setSearch('');
              setKind('');
              setFrom('');
              setTo('');
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      {error && <Alert tone="danger">{error}</Alert>}
      {!data && !error && <Skeleton lines={5} />}
      {data && rows.length === 0 && (
        <EmptyState icon="file-text" title={filtered ? 'Nothing matches' : 'Nothing here yet'}>
          {filtered
            ? 'Try fewer filters or a wider range of dates.'
            : 'It will appear here as it happens.'}
        </EmptyState>
      )}

      {data && rows.length > 0 && section === 'events' && (
        <ul className="list">
          {(rows as EventRow[]).map((e, i) => (
            <li key={`${e.at}${i}`}>
              <span>
                <strong>{e.who}</strong>
                {e.role ? ` (${e.role})` : ''}: {e.summary ?? `${e.module} ${e.action}`}{' '}
                <Badge tone="neutral">{CATEGORY[e.category] ?? e.category}</Badge>
              </span>
              <span className="muted small">{when(e.at)}</span>
            </li>
          ))}
        </ul>
      )}

      {data && rows.length > 0 && section === 'emails' && (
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
              {(rows as EmailRow[]).map((e, i) => (
                <tr key={`${e.at}${i}`}>
                  <td>{when(e.at)}</td>
                  <td>{e.to}</td>
                  <td>
                    {e.subject ?? e.kind}
                    <br />
                    <span className="muted small">{e.kind.replace('_', ' ')}</span>
                  </td>
                  <td>
                    <Badge tone={statusTone(e.status)}>{STATUS[e.status] ?? e.status}</Badge>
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

      {data && data.total > 0 && (
        <div className="pager">
          <span>
            Showing {offset + 1} to {offset + rows.length} of {data.total}
          </span>
          <span className="pager-btns">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE))}
            >
              Previous
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!data.more}
              onClick={() => setOffset(offset + PAGE)}
            >
              Next
            </button>
          </span>
        </div>
      )}
    </Card>
  );
}
