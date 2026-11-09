'use client';
import { Alert, Button, Card, EmptyState, Icon, PageHead, Skeleton, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import type { NotificationPage } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const CATEGORY: Record<string, string> = {
  approvals: 'Approvals',
  security: 'Security',
  billing: 'Billing',
  invoices: 'Invoices',
  reminders: 'Reminders',
  system: 'System',
};
const OPTIONAL = ['approvals', 'invoices', 'reminders'];

export default function NotificationsPage() {
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const q = useApi<NotificationPage>('/notifications', { unread: unreadOnly, limit: 50 });
  const prefs = useApi<{ email: Record<string, boolean>; alwaysOn: string[] }>(
    '/notifications/preferences',
  );
  const s = useSubmit();
  // Show a tick the moment it is clicked; the server's answer replaces it.
  const [pending, setPending] = useState<Record<string, boolean>>({});

  const open = (id: string, link: string | null, read: boolean) =>
    void s.run(async () => {
      if (!read) await api('/notifications/read', { method: 'POST', body: { ids: [id] } });
      await qc.invalidateQueries();
      if (link && link.startsWith('/') && !link.startsWith('//')) router.push(link);
    });

  return (
    <>
      <PageHead
        title="Notifications"
        sub={q.data ? `${q.data.unreadCount} unread` : undefined}
        actions={
          <Button
            variant="secondary"
            disabled={!q.data?.unreadCount}
            onClick={() =>
              void s.run(async () => {
                await api('/notifications/read-all', { method: 'POST', body: {} });
                await qc.invalidateQueries();
                toast('All marked as read');
              })
            }
          >
            Mark all as read
          </Button>
        }
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <div className="toolbar">
        <label className="check">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
          />{' '}
          Unread only
        </label>
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.data.length === 0 ? (
        <EmptyState icon="inbox" title={unreadOnly ? 'No unread notifications' : 'Nothing yet'}>
          Approvals, payment news and reminders arrive here.
        </EmptyState>
      ) : (
        <Card>
          <ul className="list">
            {q.data.data.map((n) => (
              <li key={n.id} style={{ alignItems: 'start' }}>
                <button
                  type="button"
                  onClick={() => open(n.id, n.link, n.read)}
                  style={{ all: 'unset', cursor: 'pointer', display: 'block', flex: 1 }}
                  aria-label={`${n.read ? '' : 'Unread: '}${n.title}`}
                >
                  <span style={{ fontWeight: n.read ? 400 : 600 }}>
                    {!n.read && (
                      <span
                        className="dot"
                        style={{ position: 'static', display: 'inline-block', marginInlineEnd: 8 }}
                        aria-hidden="true"
                      />
                    )}
                    {n.title}
                  </span>
                  {n.body && (
                    <span className="muted small" style={{ display: 'block' }}>
                      {n.body}
                    </span>
                  )}
                  <span className="muted small">
                    {CATEGORY[n.category] ?? n.category} ·{' '}
                    {new Date(n.createdAt).toLocaleString('en-NG', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: 'Africa/Lagos',
                    })}
                  </span>
                </button>
                {n.link && (
                  <Link className="link small" href={n.link} aria-hidden tabIndex={-1}>
                    <Icon name="file-text" size="sm" />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="E-mail me about">
        <p className="muted small" style={{ marginTop: 0 }}>
          Everything also appears here. Choose which kinds you want by e-mail too. Security and
          billing e-mails are always sent.
        </p>
        {prefs.data ? (
          <div style={{ display: 'grid', gap: 8 }}>
            {Object.entries(prefs.data.email).map(([cat, on]) => (
              <label key={cat} className="check">
                <input
                  type="checkbox"
                  checked={pending[cat] ?? on}
                  disabled={!OPTIONAL.includes(cat)}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setPending((p) => ({ ...p, [cat]: next }));
                    void s
                      .run(async () => {
                        await api('/notifications/preferences', {
                          method: 'PUT',
                          body: { email: { [cat]: next } },
                        });
                        await qc.invalidateQueries();
                      })
                      .finally(() =>
                        setPending((p) => {
                          const { [cat]: _gone, ...rest } = p;
                          return rest;
                        }),
                      );
                  }}
                />{' '}
                {CATEGORY[cat] ?? cat}
                {!OPTIONAL.includes(cat) && ' (always on)'}
              </label>
            ))}
          </div>
        ) : (
          <Skeleton lines={2} />
        )}
      </Card>
    </>
  );
}
