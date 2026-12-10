'use client';
import { Alert, Button } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useOffline } from '@/lib/offline';

export function OfflineBanner() {
  const t = useTranslations('offline');
  const { online, waiting, sending, send } = useOffline();
  const ready = waiting.filter((s) => !s.refused).length;
  const refused = waiting.length - ready;
  if (online && waiting.length === 0) return null;
  return (
    <div className="offline-banner" role="status" aria-live="polite">
      {!online && (
        <Alert tone="warning">{t.rich('offline', { strong: (c) => <strong>{c}</strong> })}</Alert>
      )}
      {ready > 0 && (
        <Alert tone="info">
          {t('waiting', { count: ready })}{' '}
          {online && (
            <Button small variant="secondary" loading={sending} onClick={() => void send()}>
              {t('sendNow')}
            </Button>
          )}
        </Alert>
      )}
      {refused > 0 && (
        <Alert tone="danger">
          {t('refused', { count: refused })}{' '}
          <Link className="link" href="/accounting/quick-sale">
            {t('seeWhy')}
          </Link>
        </Alert>
      )}
    </div>
  );
}
