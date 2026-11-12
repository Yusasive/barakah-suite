'use client';
import { Alert, Button, Card, formatNaira, PageHead } from '@barakah/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/use-submit';

/**
 * A stand-in for Paystack's payment page, so checkout can be clicked through without Paystack keys. It works only while the API
 * is set to the fake provider outside production; anywhere else the API answers 404 and this page says so.
 */
function FakePay() {
  const ref = useSearchParams().get('reference') ?? '';
  const router = useRouter();
  const [info, setInfo] = useState<
    { amount: string; currency: string; status: string; callbackUrl?: string } | null | 'none'
  >(null);
  const s = useSubmit();

  useEffect(() => {
    api<{ amount: string; currency: string; status: string; callbackUrl?: string }>(
      `/dev/fake-gateway/${encodeURIComponent(ref)}`,
      { anonymous: true },
    )
      .then(setInfo)
      .catch(() => setInfo('none'));
  }, [ref]);

  return (
    <main id="main" className="main" style={{ maxInlineSize: 560, marginInline: 'auto' }}>
      <PageHead title="Test payment page" sub="Stands in for Paystack during development." />
      {info === 'none' ? (
        <Alert tone="warning">
          This page is only available while the test payment provider is switched on. In real use
          you are sent to Paystack.
        </Alert>
      ) : info ? (
        <Card>
          <p>
            Amount: <strong data-testid="fake-amount">{formatNaira(info.amount)}</strong>
          </p>
          {s.message && <Alert tone="danger">{s.message}</Alert>}
          <Button
            loading={s.pending}
            onClick={() =>
              void s.run(async () => {
                await api(`/dev/fake-gateway/${encodeURIComponent(ref)}/pay`, {
                  method: 'POST',
                  body: {},
                  anonymous: true,
                });
                // an invoice payment returns to the invoice page; a plan payment to billing
                const back =
                  info.callbackUrl && !info.callbackUrl.endsWith('/billing/callback')
                    ? info.callbackUrl
                    : null;
                if (back)
                  window.location.assign(
                    `${back}${back.includes('?') ? '&' : '?'}reference=${encodeURIComponent(ref)}`,
                  );
                else router.push('/billing/callback');
              })
            }
          >
            Pay {formatNaira(info.amount)}
          </Button>
          <p className="muted small">
            No money moves. The payment is confirmed to the API the same way Paystack’s signed
            message would be.
          </p>
        </Card>
      ) : null}
    </main>
  );
}

export default function FakePayPage() {
  return (
    <Suspense>
      <FakePay />
    </Suspense>
  );
}
