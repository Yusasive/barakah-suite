'use client';
import { ToastProvider } from '@barakah/ui';
import { type ReactNode, useEffect } from 'react';
import { OfflineProvider } from '@/lib/offline';
import { QueryProvider } from '@/lib/queries';
import { SessionProvider } from '@/lib/session';

export function Providers({ children }: { children: ReactNode }) {
  // the offline page and static-file cache (see public/sw.js); not in development, where cached files would hide edits
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator)
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
  return (
    <ToastProvider>
      <SessionProvider>
        <QueryProvider>
          <OfflineProvider>{children}</OfflineProvider>
        </QueryProvider>
      </SessionProvider>
    </ToastProvider>
  );
}
