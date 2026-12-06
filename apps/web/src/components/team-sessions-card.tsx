'use client';
import { Badge, Button, Card, EmptyState, Skeleton, Alert, useToast } from '@barakah/ui';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

interface TeamSession {
  id: string;
  userId: string;
  name: string;
  email: string;
  startedAt: string;
  lastActiveAt: string;
  userAgent: string | null;
  ip: string | null;
  signInMethod: 'password' | 'google' | null;
  current: boolean;
}

/** "Chrome on Windows" from a browser's user agent; good enough to recognise a device. */
export function deviceName(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'A browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad/.test(ua)
      ? 'iPhone or iPad'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'Mac'
          : /Linux/.test(ua)
            ? 'Linux'
            : null;
  return os ? `${browser} on ${os}` : browser;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Where the company's members are signed in, and signing one out (FEAT-08). */
export function TeamSessionsCard({ canEnd }: { canEnd: boolean }) {
  const toast = useToast();
  const q = useApi<{ sessions: TeamSession[] }>('/org/sessions');
  const end = useSubmit();
  const [target, setTarget] = useState<TeamSession | null>(null);
  const sessions = q.data?.sessions ?? [];

  return (
    <Card title="Where members are signed in">
      <p className="muted small">
        Each row is one sign-in using this company. Signing someone out stops that sign-in from
        renewing; anything already open on their screen stops working within 15 minutes.
      </p>
      {q.isError && <Alert tone="danger">{q.error.message}</Alert>}
      {q.isPending ? (
        <Skeleton lines={3} />
      ) : sessions.length === 0 ? (
        <EmptyState icon="shield-check" title="No one is signed in">
          Sign-ins appear here while they are active.
        </EmptyState>
      ) : (
        <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Active sign-ins">
          <table className="table">
            <caption className="visually-hidden">Active sign-ins</caption>
            <thead>
              <tr>
                <th>Member</th>
                <th>Device</th>
                <th>Signed in</th>
                <th>Last active</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td>
                    <b>{s.name}</b> {s.current && <Badge tone="success">This device</Badge>}
                    <div className="muted small">{s.email}</div>
                  </td>
                  <td>
                    {deviceName(s.userAgent)}
                    <div className="muted small">
                      {s.signInMethod === 'google'
                        ? 'Signed in with Google'
                        : s.signInMethod === 'password'
                          ? 'Signed in with password'
                          : 'Sign-in method not recorded'}
                      {s.ip ? ` · ${s.ip}` : ''}
                    </div>
                  </td>
                  <td>{when(s.startedAt)}</td>
                  <td>{when(s.lastActiveAt)}</td>
                  <td>
                    {canEnd && !s.current && (
                      <Button small variant="ghost" onClick={() => setTarget(s)}>
                        Sign out
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ConfirmDialog
        open={target !== null}
        title={`Sign ${target?.name ?? 'this member'} out?`}
        confirmLabel="Sign out"
        keepLabel="Keep signed in"
        pending={end.pending}
        error={end.message}
        onClose={() => setTarget(null)}
        onConfirm={() =>
          void end.run(async () => {
            await api(`/org/sessions/${target!.id}/end`, { method: 'POST', body: {} });
            await q.refetch();
            toast(`${target!.name} will be signed out within 15 minutes`, 'success');
            setTarget(null);
          })
        }
      >
        Their sign-in on {deviceName(target?.userAgent ?? null)} stops renewing now. Anything open
        on that device stops working within 15 minutes, and they must sign in again to continue.
        Their account and their access to the company are not changed.
      </ConfirmDialog>
    </Card>
  );
}
