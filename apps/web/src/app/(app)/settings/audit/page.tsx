'use client';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
} from '@barakah/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, apiFile, saveFile } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { AuditEntry, Member } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

/** Plain names for the areas the log records; an area not listed here still shows, in words. */
const LABEL: Record<string, string> = {
  accounting: 'Accounting',
  org: 'People and company',
  auth: 'Sign-in and security',
  security: 'Sign-in and security',
  billing: 'Plan and billing',
  workflow: 'Approvals',
  reports: 'Reports',
  hr: 'HR',
  payroll: 'Payroll',
  inventory: 'Inventory',
  procurement: 'Procurement',
  crm: 'CRM',
  assets: 'Fixed assets',
  projects: 'Projects',
  documents: 'Documents',
  budgeting: 'Budgeting',
  qhse: 'QHSE',
  islamic: 'Halal finance',
  funding: 'Funding',
  support: 'Support',
};
const PAGE_SIZES = [25, 50, 100, 200];

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Africa/Lagos',
  });
const show = (v: unknown) =>
  v === null || v === undefined || v === ''
    ? '—'
    : typeof v === 'object'
      ? JSON.stringify(v)
      : String(v);
const words = (key: string) => key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export default function AuditPage() {
  const { can, state } = useSession();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [module, setModule] = useState('');
  // who did it, what they did, and how many to show at once
  const [actorId, setActorId] = useState('');
  const [action, setAction] = useState('');
  const [perPage, setPerPage] = useState(50);
  const options = useApi<{ modules: string[]; actions: Array<{ module: string; action: string }> }>(
    '/org/audit-log/filters',
    undefined,
    { enabled: can('org:audit_log:read'), staleTime: 5 * 60_000 },
  );
  const actions = [
    ...new Set(
      (options.data?.actions ?? [])
        .filter((a) => !module || a.module === module)
        .map((a) => a.action),
    ),
  ].sort();
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const selected = rows.find((r) => r.id === open) ?? null;
  const exp = useSubmit();
  const more = useSubmit();
  const members = useApi<{ members: Member[] }>('/org/users', undefined, {
    enabled: can('org:user:read'),
  });
  const name = (e: AuditEntry): string => {
    const m = members.data?.members.find((x) => x.userId === e.actorId);
    if (m) return state.status === 'ready' && m.userId === state.me.id ? `${m.name} (you)` : m.name;
    if (e.actorType === 'system') return 'The system';
    if (e.actorType === 'platform_user') return 'Barakah staff';
    return e.actorRole ?? 'Someone';
  };

  const first = useQuery({
    queryKey: ['audit', from, to, module, actorId, action, perPage],
    enabled: can('org:audit_log:read'),
    queryFn: () =>
      api<{ data: AuditEntry[]; nextCursor: string | null }>('/org/audit-log', {
        query: { from, to, module, actorId, action, limit: perPage },
      }),
  });
  useEffect(() => {
    if (first.data) {
      setRows(first.data.data);
      setCursor(first.data.nextCursor);
      setOpen(null);
    }
  }, [first.data]);

  if (!can('org:audit_log:read'))
    return (
      <Alert tone="warning">You do not have permission to see the audit log. Ask the owner.</Alert>
    );

  const filtered = Boolean(from || to || module || actorId || action);
  const rangeOk = Boolean(
    from && to && from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 366,
  );

  return (
    <>
      <PageHead
        title="Audit log"
        sub="Everything done in this business: who, what and when. Entries can never be changed or deleted."
      />
      <div className="toolbar">
        <SelectField
          label="Area"
          value={module}
          onChange={(e) => {
            setModule(e.target.value);
            setAction('');
          }}
        >
          <option value="">Everything</option>
          {(options.data?.modules ?? Object.keys(LABEL)).map((k) => (
            <option key={k} value={k}>
              {LABEL[k] ?? words(k)}
            </option>
          ))}
        </SelectField>
        <SelectField label="Action" value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">Any action</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {words(a)}
            </option>
          ))}
        </SelectField>
        {members.data && (
          <SelectField label="Person" value={actorId} onChange={(e) => setActorId(e.target.value)}>
            <option value="">Anyone</option>
            {members.data.members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </SelectField>
        )}
        <TextField
          label="From"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <SelectField
          label="Per page"
          value={String(perPage)}
          onChange={(e) => setPerPage(Number(e.target.value))}
        >
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </SelectField>
        {filtered && (
          <Button
            allowReadOnly
            variant="ghost"
            onClick={() => {
              setFrom('');
              setTo('');
              setModule('');
              setAction('');
              setActorId('');
            }}
          >
            Clear filters
          </Button>
        )}
        {can('org:audit_log:export') && (
          <div className="toolbar-end">
            <Button
              allowReadOnly
              variant="secondary"
              disabled={!rangeOk}
              loading={exp.pending}
              title={rangeOk ? undefined : 'Choose a From and To date, up to a year apart'}
              onClick={() =>
                void exp.run(async () => {
                  const f = await apiFile('/org/audit-log/export', {
                    query: { from, to, module, action, actorId },
                  });
                  saveFile(f.blob, f.fileName);
                })
              }
            >
              <Icon name="file-text" size="sm" /> Export CSV
            </Button>
          </div>
        )}
      </div>
      {exp.message && <Alert tone="danger">{exp.message}</Alert>}
      {first.isPending ? (
        <Skeleton lines={6} />
      ) : first.isError ? (
        <Alert tone="danger">{first.error.message}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState icon="file-check" title={filtered ? 'Nothing matches' : 'Nothing recorded yet'}>
          {filtered
            ? 'Try a wider range of dates, or another area.'
            : 'Actions in the business appear here as they happen.'}
        </EmptyState>
      ) : (
        <>
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Audit log">
            <table className="table">
              <caption className="visually-hidden">Audit log</caption>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>What happened</th>
                  <th>Area</th>
                  <th>
                    <span className="visually-hidden">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <time dateTime={e.createdAt}>{when(e.createdAt)}</time>
                    </td>
                    <td>{name(e)}</td>
                    <td>
                      {e.summary ??
                        `${words(e.action)}${e.entityType ? ` (${words(e.entityType)})` : ''}`}
                    </td>
                    <td>
                      <Badge tone={e.category === 'security' ? 'warning' : 'neutral'}>
                        {LABEL[e.module] ?? words(e.module)}
                      </Badge>
                    </td>
                    <td className="row-actions">
                      <Button
                        allowReadOnly
                        small
                        variant="ghost"
                        aria-haspopup="dialog"
                        onClick={() => setOpen(e.id)}
                      >
                        Details
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span>Showing the latest {rows.length}</span>
            {cursor && (
              <Button
                allowReadOnly
                small
                variant="secondary"
                loading={more.pending}
                onClick={() =>
                  void more.run(async () => {
                    const next = await api<{ data: AuditEntry[]; nextCursor: string | null }>(
                      '/org/audit-log',
                      {
                        query: { from, to, module, actorId, action, limit: perPage, cursor },
                      },
                    );
                    setRows((r) => [...r, ...next.data]);
                    setCursor(next.nextCursor);
                  })
                }
              >
                Load more
              </Button>
            )}
          </div>
          {more.message && <Alert tone="danger">{more.message}</Alert>}
        </>
      )}
      <Modal
        open={selected !== null}
        onClose={() => setOpen(null)}
        title="Audit entry"
        sub={selected ? when(selected.createdAt) : undefined}
        wide
      >
        {selected && (
          <>
            <p>
              <strong>
                {selected.summary ??
                  `${words(selected.action)}${selected.entityType ? ` (${words(selected.entityType)})` : ''}`}
              </strong>
            </p>
            <dl className="kv">
              <dt>Who</dt>
              <dd>
                {name(selected)}
                {selected.actorRole && selected.actorType === 'user' ? (
                  <span className="muted"> · {selected.actorRole}</span>
                ) : null}
              </dd>
              <dt>Area</dt>
              <dd>{LABEL[selected.module] ?? words(selected.module)}</dd>
              <dt>Kind of event</dt>
              <dd>{words(selected.category)}</dd>
              <dt>Action</dt>
              <dd>{words(selected.action)}</dd>
              {selected.entityType && (
                <>
                  <dt>Record</dt>
                  <dd>
                    {words(selected.entityType)}
                    {selected.entityId ? (
                      <span className="muted small"> · {selected.entityId}</span>
                    ) : null}
                  </dd>
                </>
              )}
              <dt>Came from</dt>
              <dd>
                {selected.source === 'web'
                  ? 'The web app'
                  : selected.source === 'system'
                    ? 'The system'
                    : words(selected.source)}
                {selected.ip ? ` · address ${selected.ip}` : ''}
              </dd>
            </dl>
            <h3>What changed</h3>
            {selected.changes && Object.keys(selected.changes).length > 0 ? (
              <div className="table-wrap" tabIndex={0} role="region" aria-label="What changed">
                <table className="table">
                  <caption className="visually-hidden">What changed</caption>
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Before</th>
                      <th>After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(selected.changes).map(([k, v]) => (
                      <tr key={k}>
                        <td>
                          <strong>{words(k)}</strong>
                        </td>
                        <td className="muted">{show(v.from)}</td>
                        <td>{show(v.to)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">No field values were recorded for this entry.</p>
            )}
          </>
        )}
      </Modal>
    </>
  );
}
