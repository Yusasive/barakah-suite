'use client';
import { Alert, buttonClass, Card, formatNaira, PageHead } from '@barakah/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { useSession } from '@/lib/session';
import type { BillingInvoice, Subscription } from '@/lib/types';

const POLL_MS = 3000;
const GIVE_UP_MS = 90_000;

/** Where Paystack sends the customer back. The plan changes only when the signed confirmation arrives, so this waits and asks. */
export default function CallbackPage() {
  const { reload } = useSession();
  const [phase, setPhase] = useState<'waiting' | 'paid' | 'late' | 'void'>('waiting');
  const [invoice, setInvoice] = useState<BillingInvoice | null>(null);
  const [until, setUntil] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    const stored = (() => {
      try {
        return JSON.parse(sessionStorage.getItem('barakah.checkout') ?? 'null') as {
          invoiceId: string;
        } | null;
      } catch {
        return null;
      }
    })();
    const started = Date.now();
    const tick = async () => {
      if (stop) return;
      try {
        const id =
          stored?.invoiceId ??
          (await api<{ invoices: Array<{ id: string }> }>('/billing/invoices')).invoices[0]?.id;
        if (id) {
          const inv = await api<BillingInvoice>(`/billing/invoices/${id}`);
          if (stop) return;
          setInvoice(inv);
          if (inv.status === 'paid') {
            const s = await api<Subscription>('/billing/subscription');
            setUntil(s.currentPeriodEnd);
            await reload();
            sessionStorage.removeItem('barakah.checkout');
            return setPhase('paid');
          }
          if (inv.status === 'void') return setPhase('void');
        }
      } catch {
        /* keep trying: a brief network or server blip must not look like a failed payment */
      }
      if (Date.now() - started > GIVE_UP_MS) return setPhase('late');
      setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [reload]);

  return (
    <>
      <PageHead title="Your payment" />
      <Card>
        {phase === 'waiting' && (
          <>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <div className="spinner" role="status" aria-label="Verifying" />
              <h2>Confirming your payment…</h2>
            </div>
            <p className="muted" style={{ marginBlock: 12 }}>
              This can take up to a minute. Please do not pay twice. We are waiting for Paystack to
              confirm.
            </p>
          </>
        )}
        {phase === 'paid' && (
          <>
            <Alert tone="success">
              Payment received{invoice ? ` for ${invoice.plan}` : ''}.{' '}
              {until ? `Your plan is active until ${showDate(until)}.` : 'Your plan is active.'}
            </Alert>
            {invoice && (
              <p>
                Invoice {invoice.number} · {formatNaira(invoice.total)}
              </p>
            )}
            <div className="actions" style={{ display: 'flex', gap: 12 }}>
              <Link className={buttonClass('primary')} href="/dashboard">
                Back to dashboard
              </Link>
              <Link className={buttonClass('ghost')} href="/billing/history">
                View receipt
              </Link>
            </div>
          </>
        )}
        {phase === 'late' && (
          <>
            <Alert tone="info">
              We have not had confirmation yet. If you paid, your plan activates as soon as Paystack
              confirms, and we check with them automatically. You do not need to pay again.
            </Alert>
            <Link className={buttonClass('secondary')} href="/billing">
              Back to plan and billing
            </Link>
          </>
        )}
        {phase === 'void' && (
          <>
            <Alert tone="warning">That payment was not completed, and nothing was charged.</Alert>
            <Link className={buttonClass('primary')} href="/billing">
              Choose a plan
            </Link>
          </>
        )}
      </Card>
    </>
  );
}
