'use client';
import { Alert, Badge, Button, EmptyState, PageHead, Skeleton } from '@barakah/ui';
import { useEffect, useState } from 'react';
import { ApiError, get, qs } from '@/lib/api';
import { useSession } from '@/lib/session';

interface Entry {
  id: string;
  at: string;
  staffName: string;
  action: string;
  summary: string;
  ip: string | null;
}
const PAGE = 50;
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Africa/Lagos',
  });
const WARN = new Set(['sign_in_failed', 'account_locked']);

/** What platform staff have done: every sign-in and failed sign-in, and every change. Append-only, and only a super admin may read it. */
export default function StaffAuditPage() {
  const { state } = useSession();
  const [rows, setRows] = useState<Entry[]>([]);
  const [more, setMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const admin = state.status === 'ready' && state.staff.role === 'super_admin';
  useEffect(() => {
    if (!admin) return;
    get<{ entries: Entry[]; more: boolean }>(`/admin/audit${qs({ limit: PAGE })}`)
      .then((d) => {
        setRows(d.entries);
        setMore(d.more);
        setLoaded(true);
      })
      .catch((e: ApiError) => setError(e.message));
  }, [admin]);

  if (state.status !== 'ready') return null;
  if (!admin)
    return (
      <>
        <PageHead title="Audit log" sub="What platform staff have done." />
        <Alert tone="warning">Only a super admin can read the staff record.</Alert>
      </>
    );

  return (
    <>
      <PageHead
        title="Audit log"
        sub="What platform staff have done. Entries can never be changed or deleted."
      />
      {error && <Alert tone="danger">{error}</Alert>}
      {!loaded && !error ? (
        <Skeleton lines={6} />
      ) : rows.length === 0 ? (
        <EmptyState icon="file-check" title="Nothing recorded yet">
          Sign-ins and changes made by staff appear here.
        </EmptyState>
      ) : (
        <>
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Staff audit log">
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
                    </td>
                    <td>{e.ip ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span>Showing the latest {rows.length}</span>
            {more && (
              <Button
                small
                variant="secondary"
                loading={busy}
                onClick={() => {
                  setBusy(true);
                  get<{ entries: Entry[]; more: boolean }>(
                    `/admin/audit${qs({ limit: PAGE, offset: rows.length })}`,
                  )
                    .then((d) => {
                      setRows((r) => [...r, ...d.entries]);
                      setMore(d.more);
                    })
                    .catch((e: ApiError) => setError(e.message))
                    .finally(() => setBusy(false));
                }}
              >
                Load more
              </Button>
            )}
          </div>
        </>
      )}
    </>
  );
}
