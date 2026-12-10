'use client';
import { ToastProvider, useErrorReporting } from '@barakah/ui';
import { API_URL } from '@/lib/api';
import { type ReactNode, useEffect } from 'react';
import { OfflineProvider } from '@/lib/offline';
import { QueryProvider } from '@/lib/queries';
import { SessionProvider } from '@/lib/session';
import { I18nBridge, LocaleSync } from '@/i18n/bridge';

export function Providers({ children }: { children: ReactNode }) {
  // OPS-02: crashes in the browser are reported to the platform's monitoring
  useErrorReporting(API_URL, 'web');
  // the offline page and static-file cache (see public/sw.js); not in development, where cached files would hide edits
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator)
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
  return (
    <ToastProvider>
      <I18nBridge />
      <SessionProvider>
        <LocaleSync />
        <QueryProvider>
          <OfflineProvider>{children}</OfflineProvider>
        </QueryProvider>
      </SessionProvider>
    </ToastProvider>
  );
}
