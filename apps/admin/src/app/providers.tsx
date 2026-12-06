'use client';
import { ToastProvider, useErrorReporting } from '@barakah/ui';
import { API_URL } from '@/lib/api';
import type { ReactNode } from 'react';
import { SessionProvider } from '@/lib/session';

export function Providers({ children }: { children: ReactNode }) {
  // OPS-02: crashes in the browser are reported to the platform's monitoring
  useErrorReporting(API_URL, 'admin');
  return (
    <ToastProvider>
      <SessionProvider>{children}</SessionProvider>
    </ToastProvider>
  );
}
