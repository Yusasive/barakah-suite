'use client';
import { Alert, Button, buttonClass, Card, formatNaira, PageHead, Skeleton } from '@barakah/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState } from 'react';
import { BackLink } from '@/components/back-link';
import { api, newIdempotencyKey } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { CheckoutResult, Plan } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

/** The checkout is two honest steps: raise the invoice and show the exact amount, then go and pay for it. */
function Checkout() {
  const { can } = useSession();
  const router = useRouter();
  const q = useSearchParams();
  const planKey = q.get('plan') ?? '';
  const period = q.get('period') === 'yearly' ? 'yearly' : 'monthly';
  const plans = useApi<{ plans: Plan[] }>('/billing/plans');
  const key = useRef(newIdempotencyKey()); // pressing twice raises one invoice
  const [result, setResult] = useState<CheckoutResult | null>(null);
  const s = useSubmit();

  if (!can('billing:subscription:create'))
    return (
      <Alert tone="warning">You do not have permission to change the plan. Ask the owner.</Alert>
    );
  if (plans.isPending) return <Skeleton lines={4} />;
  const plan = plans.data?.plans.find((p) => p.key === planKey);
  if (!plan)
    return (
      <Alert tone="danger">
        That plan was not found.{' '}
        <Link className="link" href="/billing">
          Choose a plan
        </Link>
      </Alert>
    );
  const price = period === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;

  const start = () =>
    void s.run(async () => {
      const r = await api<CheckoutResult>('/billing/checkout', {
        method: 'POST',
        body: { planKey, period },
        idempotencyKey: key.current,
      });
      if ('invoice' in r)
        sessionStorage.setItem(
          'barakah.checkout',
          JSON.stringify({ invoiceId: r.invoice.id, number: r.invoice.number }),
        );
      setResult(r);
    });

  return (
    <>
      <BackLink fallback={{ href: '/billing', label: 'Back to plan and billing' }} />
      <PageHead
        title={`Subscribe to ${plan.name}`}
        sub="You pay on Paystack’s secure page. Your plan activates when Paystack confirms the payment."
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <div className="cols-3-1">
        <Card title="Order summary">
          <table className="table" style={{ marginBlock: 16 }}>
            <tbody>
              <tr>
                <td>
                  {plan.name} · {period}
                </td>
                <td className="num-col money">{formatNaira(price)}</td>
              </tr>
            </tbody>
          </table>
          {!result && (
            <>
              <p className="muted small">
                If you are upgrading mid-period, only the difference is charged. The exact amount is
                shown before you pay.
              </p>
              <div className="actions" style={{ display: 'flex', gap: 12 }}>
                <Button loading={s.pending} onClick={start}>
                  Continue
                </Button>
                <Link className={buttonClass('ghost')} href="/billing">
                  Back
                </Link>
              </div>
            </>
          )}
          {result && 'invoice' in result && (
            <>
              <Alert tone="info">
                Invoice <strong>{result.invoice.number}</strong> is ready. Total due today:{' '}
                <strong data-testid="invoice-total">{formatNaira(result.invoice.total)}</strong>.
              </Alert>
              <div className="actions" style={{ display: 'flex', gap: 12 }}>
                {result.authorizationUrl ? (
                  <a className={buttonClass('primary')} href={result.authorizationUrl}>
                    Pay {formatNaira(result.invoice.total)} with Paystack
                  </a>
                ) : (
                  <Alert tone="warning">
                    The payment page is not available yet. Try again in a moment.
                  </Alert>
                )}
                <Link className={buttonClass('ghost')} href="/billing">
                  Back
                </Link>
              </div>
              <p className="muted small" style={{ marginBlockStart: 12 }}>
                Card, bank transfer and USSD supported. We never see your card details.
              </p>
            </>
          )}
          {result && 'scheduled' in result && (
            <>
              <Alert tone="success">
                Done. Your plan changes to <strong>{result.planName}</strong> on{' '}
                {showDate(result.effectiveAt)}. Nothing is charged now.
              </Alert>
              <Link className={buttonClass('primary')} href="/billing">
                Back to plan and billing
              </Link>
            </>
          )}
          {result && 'applied' in result && (
            <>
              <Alert tone="success">
                Done. You are now on <strong>{result.planName}</strong>. Nothing is charged.
              </Alert>
              <Button allowReadOnly onClick={() => router.push('/billing')}>
                Back to plan and billing
              </Button>
            </>
          )}
        </Card>
        <Card>
          <h3>Need help?</h3>
          <p className="muted small">
            If your bank debited you but the plan is not active after 15 minutes, we check with
            Paystack automatically. Nothing is lost.
          </p>
        </Card>
      </div>
    </>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense>
      <Checkout />
    </Suspense>
  );
}
