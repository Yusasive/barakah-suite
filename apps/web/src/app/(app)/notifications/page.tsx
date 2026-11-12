'use client';
import { Alert, Button, Card, EmptyState, Icon, PageHead, Skeleton, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import type { NotificationPage } from '@/lib/types';
import { ago, CATEGORY, dayHeading, ICON, TONE } from '@/lib/notification-ui';
import { useSubmit } from '@/lib/use-submit';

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

  const groups: Array<[string, NotificationPage['data']]> = [];
  for (const n of q.data?.data ?? []) {
    const h = dayHeading(n.createdAt);
    const last = groups[groups.length - 1];
    if (last && last[0] === h) last[1].push(n);
    else groups.push([h, [n]]);
  }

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
      <div className="segmented" role="group" aria-label="Show">
        <button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>
          All
        </button>
        <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>
          Unread only
        </button>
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
        <div className="notif-groups">
          {groups.map(([day, items]) => (
            <section key={day} aria-label={day}>
              <h2 className="notif-day">{day}</h2>
              <ul className="notif-list">
                {items.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      className={`notif${n.read ? '' : ' unread'}`}
                      onClick={() => open(n.id, n.link, n.read)}
                    >
                      <span
                        className={`notif-icon ${TONE[n.category] ?? 'grey'}`}
                        aria-hidden="true"
                      >
                        <Icon name={ICON[n.category] ?? 'bell'} />
                      </span>
                      <span className="notif-body">
                        <span className="notif-title">
                          {!n.read && <span className="visually-hidden">Unread: </span>}
                          {n.title}
                        </span>
                        {n.body && <span className="notif-text">{n.body}</span>}
                        <span className="notif-meta">
                          <span className="notif-cat">{CATEGORY[n.category] ?? n.category}</span>
                          <time
                            dateTime={n.createdAt}
                            title={new Date(n.createdAt).toLocaleString('en-NG', {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                              timeZone: 'Africa/Lagos',
                            })}
                          >
                            {ago(n.createdAt)}
                          </time>
                        </span>
                      </span>
                      {!n.read && <span className="notif-dot" aria-hidden="true" />}
                      {n.link && <Icon name="chevron-right" />}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <Card title="E-mail me about">
        <p className="muted small" style={{ marginTop: 0 }}>
          Everything also appears here. Choose which kinds you want by e-mail too. Security and
          billing e-mails are always sent.
        </p>
        {prefs.data ? (
          <div className="pref-grid">
            {Object.entries(prefs.data.email).map(([cat, on]) => (
              <label key={cat} className="check pref">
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
