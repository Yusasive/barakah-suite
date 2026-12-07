'use client';

import { ToastProvider } from '@barakah/ui';
import type { ReactNode } from 'react';
import { PartnerSessionProvider } from '@/lib/session';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <PartnerSessionProvider>{children}</PartnerSessionProvider>
    </ToastProvider>
  );
}
