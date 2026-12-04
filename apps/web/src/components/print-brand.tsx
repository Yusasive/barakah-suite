'use client';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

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
      {}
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
