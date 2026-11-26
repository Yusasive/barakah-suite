'use client';
import { BRAND_LINE } from '@/lib/brand';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

/**
 * Hidden on screen; at the foot of every page when anything in the app is printed or saved as PDF from the browser. A paying
 * company that turned the footer off in Invoice settings prints without it.
 */
export function PrintBrand({ show }: { show?: boolean }) {
  const { state } = useSession();
  const q = useApi<{ showBranding: boolean }>('/org/document-branding', undefined, {
    enabled: show === undefined && state.status === 'ready',
  });
  const on = show ?? q.data?.showBranding ?? true;
  if (!on) return null;
  return (
    <p className="print-brand" aria-hidden="true">
      {BRAND_LINE}
    </p>
  );
}
