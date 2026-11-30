'use client';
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
      <span>Created with</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className="brand-footer-logo"
        src="/brand/logo.png"
        alt="Barakah Suite"
        width={65}
        height={16}
      />
      <span>· The Ethical Finance Engine for MSMEs</span>
    </p>
  );
}
