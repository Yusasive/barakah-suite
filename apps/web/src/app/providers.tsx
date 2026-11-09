'use client';
import { ToastProvider } from '@barakah/ui';
import type { ReactNode } from 'react';
import { QueryProvider } from '@/lib/queries';
import { SessionProvider } from '@/lib/session';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <SessionProvider>
        <QueryProvider>{children}</QueryProvider>
      </SessionProvider>
    </ToastProvider>
  );
}
