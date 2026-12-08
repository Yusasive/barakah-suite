import { Alert } from '@barakah/ui';
import type { Metadata } from 'next';
import { API_URL } from '@/lib/api';
import { ConfirmDelivery, type PublicWaybill } from './confirm-delivery';

export const metadata: Metadata = { title: 'Waybill', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/** Opened from the QR code on a dispatched waybill: the receiver says what arrived, and it is marked delivered. */
export default async function PublicWaybillPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  let w: PublicWaybill | null = null;
  try {
    const res = await fetch(`${API_URL}/public/waybills/${encodeURIComponent(token)}`, {
      cache: 'no-store',
    });
    if (res.ok) w = (await res.json()) as PublicWaybill;
  } catch {
    // the API could not be reached: the message below is shown
  }
  if (!w)
    return (
      <main id="main" className="main public-invoice">
        <h1>This link is not valid</h1>
        <Alert tone="warning">
          Check that you scanned the code on the waybill itself, or ask the business that sent the
          goods.
        </Alert>
      </main>
    );
  return (
    <main id="main" className="main public-invoice">
      <header className="public-brand">
        <span className="party-badge" aria-hidden="true">
          {(w.company.trim()[0] ?? '?').toUpperCase()}
        </span>
        <strong>{w.company}</strong>
      </header>
      <ConfirmDelivery token={token} initial={w} />
    </main>
  );
}
