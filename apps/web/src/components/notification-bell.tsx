'use client';
import { Button, Icon, Skeleton } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { formatLagosTime } from '@/lib/display-locale';
import { ICON, TONE } from '@/lib/notification-ui';
import { useApi } from '@/lib/queries';
import type { NotificationPage } from '@/lib/types';

export function NotificationBell({ unread }: { unread: number }) {
  const t = useTranslations('bell');
  const ago = (iso: string) => {
    const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
    if (mins < 1) return t('justNow');
    if (mins < 60) return t('minAgo', { count: mins });
    return formatLagosTime(iso);
  };
  const category = (c: string) => {
    const key = `categories.${c}` as Parameters<typeof t>[0];
    return t.has(key) ? t(key) : c;
  };
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const path = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const latest = useApi<NotificationPage>('/notifications', { limit: 6 }, { enabled: open });

  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      root.current?.querySelector('button')?.focus();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const go = async (id: string, link: string | null, read: boolean) => {
    if (!read) await api('/notifications/read', { method: 'POST', body: { ids: [id] } });
    await qc.invalidateQueries();
    setOpen(false);
    if (link && link.startsWith('/') && !link.startsWith('//')) router.push(link);
  };
  const markAll = async () => {
    await api('/notifications/read-all', { method: 'POST', body: {} });
    await qc.invalidateQueries();
  };

  return (
    <div className="bell" ref={root}>
      <button
        type="button"
        className="icon-btn"
        aria-expanded={open}
        aria-controls="bell-panel"
        aria-label={unread ? t('labelUnread', { count: unread }) : t('label')}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="bell" />
        {unread > 0 && (
          <span className="count" aria-hidden="true">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="bell-panel" id="bell-panel" role="dialog" aria-label={t('panel')}>
          <div className="bell-head">
            <strong>{t('label')}</strong>
            <Button variant="ghost" small disabled={!unread} onClick={() => void markAll()}>
              {t('markAll')}
            </Button>
          </div>
          {latest.isPending ? (
            <div style={{ padding: 16 }}>
              <Skeleton lines={3} />
            </div>
          ) : latest.isError ? (
            <p className="bell-empty">{t('loadFailed')}</p>
          ) : latest.data.data.length === 0 ? (
            <p className="bell-empty">{t('empty')}</p>
          ) : (
            <ul className="notif-list bell-list">
              {latest.data.data.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    className={`notif compact${n.read ? '' : ' unread'}`}
                    onClick={() => void go(n.id, n.link, n.read)}
                  >
                    <span className={`notif-icon ${TONE[n.category] ?? 'grey'}`} aria-hidden="true">
                      <Icon name={ICON[n.category] ?? 'bell'} />
                    </span>
                    <span className="notif-body">
                      <span className="notif-title">
                        {!n.read && <span className="visually-hidden">{t('unread')} </span>}
                        {n.title}
                      </span>
                      <span className="notif-meta">
                        <span className="notif-cat">{category(n.category)}</span>
                        <time dateTime={n.createdAt}>{ago(n.createdAt)}</time>
                      </span>
                    </span>
                    {!n.read && <span className="notif-dot" aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Link className="bell-foot" href="/notifications">
            {t('viewAll')}
            <Icon name="chevron-right" />
          </Link>
        </div>
      )}
    </div>
  );
}
