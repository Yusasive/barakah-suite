'use client';
import { Alert, Button } from '@barakah/ui';
import Link from 'next/link';
import { useOffline } from '@/lib/offline';

/** Says plainly when the connection is down, and how many sales are waiting on this device to be sent. */
export function OfflineBanner() {
  const { online, waiting, sending, send } = useOffline();
  const ready = waiting.filter((s) => !s.refused).length;
  const refused = waiting.length - ready;
  if (online && waiting.length === 0) return null;
  return (
    <div className="offline-banner" role="status" aria-live="polite">
      {!online && (
        <Alert tone="warning">
          <strong>You are offline.</strong> What you see may be out of date. You can keep making
          quick sales: they are saved on this device and sent when you are back online. Nothing else
          can be changed until then.
        </Alert>
      )}
      {ready > 0 && (
        <Alert tone="info">
          {ready} sale{ready === 1 ? ' is' : 's are'} saved on this device, waiting to be sent.{' '}
          {online && (
            <Button small variant="secondary" loading={sending} onClick={() => void send()}>
              Send now
            </Button>
          )}
        </Alert>
      )}
      {refused > 0 && (
        <Alert tone="danger">
          {refused} saved sale{refused === 1 ? ' was' : 's were'} not accepted.{' '}
          <Link className="link" href="/accounting/quick-sale">
            See why
          </Link>
        </Alert>
      )}
    </div>
  );
}
