'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState } from 'react';
import { humanize, PAGE_SIZE, Pager, Toolbar } from '@/components/console';
import { ApiError, download, get, qs } from '@/lib/api';
import { useDebounced } from '@/lib/use-debounced';
import { useSession } from '@/lib/session';

interface Entry {
  id: string;
  at: string;
  staffName: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  summary: string;
  ip: string | null;
}
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Africa/Lagos',
  });
const WARN = new Set(['sign_in_failed', 'account_locked']);

/** What platform staff have done, narrowed by who, what, words and when, and exportable (ADM-06). */
export default function StaffAuditPage() {
  const { state } = useSession();
  const toast = useToast();
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [total, setTotal] = useState<number>();
  const [actions, setActions] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [staff, setStaff] = useState('');
  const [action, setAction] = useState('');
  const [words, setWords] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const staffQ = useDebounced(staff.trim(), 300);
  const wordsQ = useDebounced(words.trim(), 300);
  const allowed =
    state.status === 'ready' &&
    (state.staff.permissions
      ? state.staff.permissions.includes('audit:read')
      : state.staff.role === 'super_admin');

  const filters = { staff: staffQ, action, q: wordsQ, from, to };
  const filterKey = JSON.stringify(filters);

  // a new filter starts again from the first page
  useEffect(() => setOffset(0), [filterKey]);

  const load = useCallback(() => {
    if (!allowed) return;
    get<{ entries: Entry[]; total: number; actions: string[] }>(
      `/admin/audit${qs({ ...JSON.parse(filterKey), limit: PAGE_SIZE, offset })}`,
    )
      .then((d) => {
        setRows(d.entries);
        setTotal(d.total);
        setActions(d.actions);
        setError(null);
      })
      .catch((e: ApiError) => setError(e.message));
  }, [allowed, filterKey, offset]);
  useEffect(load, [load]);

  if (state.status !== 'ready') return null;
  if (!allowed)
    return (
      <>
        <PageHead title="Audit log" sub="What platform staff have done." />
        <Alert tone="warning">Your role cannot read the staff audit trail.</Alert>
      </>
    );

  const filtered = Boolean(staffQ || action || wordsQ || from || to);
  const exportCsv = async () => {
    setExporting(true);
    try {
      await download(
        `/admin/audit/export.csv${qs(JSON.parse(filterKey))}`,
        `staff-audit-${new Date().toISOString().slice(0, 10)}.csv`,
      );
      toast('Audit trail exported', 'success');
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHead
        title="Audit log"
        sub="What platform staff have done. Entries can never be changed or deleted, and every export is itself recorded."
        actions={
          <Button variant="secondary" loading={exporting} onClick={() => void exportCsv()}>
            <Icon name="download" size="sm" />
            {filtered ? 'Export these entries' : 'Export CSV'}
          </Button>
        }
      />
      {error && <Alert tone="danger">{error}</Alert>}

      <Toolbar label="Filter the audit trail">
        <TextField
          label="Staff member"
          placeholder="Any name"
          value={staff}
          onChange={(e) => setStaff(e.target.value)}
        />
        <SelectField label="Action" value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">Any action</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {humanize(a.replace(/\./g, ': '))}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Words or record ID"
          grow
          placeholder="e.g. suspended, a company name, an ID"
          value={words}
          onChange={(e) => setWords(e.target.value)}
        />
        <TextField
          label="From"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        {filtered && (
          <div className="toolbar-end">
            <Button
              variant="ghost"
              onClick={() => {
                setStaff('');
                setAction('');
                setWords('');
                setFrom('');
                setTo('');
              }}
            >
              Clear filters
            </Button>
          </div>
        )}
      </Toolbar>

      <Card>
        {!rows ? (
          <Skeleton lines={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon="file-check"
            title={filtered ? 'Nothing matches' : 'Nothing recorded yet'}
          >
            {filtered
              ? 'Try fewer filters or a wider date range.'
              : 'Sign-ins and changes made by staff appear here.'}
          </EmptyState>
        ) : (
          <>
            <div
              className="table-wrap stack"
              tabIndex={0}
              role="region"
              aria-label="Staff audit log"
            >
              <table className="table">
                <caption className="visually-hidden">Staff audit log</caption>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Who</th>
                    <th>What happened</th>
                    <th>From address</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <time dateTime={e.at}>{when(e.at)}</time>
                      </td>
                      <td>{e.staffName}</td>
                      <td>
                        {WARN.has(e.action) ? <Badge tone="warning">{e.summary}</Badge> : e.summary}
                        <span className="cell-sub mono">{e.action}</span>
                      </td>
                      <td>{e.ip ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager total={total} offset={offset} onChange={setOffset} noun="entries" />
          </>
        )}
      </Card>
    </>
  );
}
