'use client';
import { Alert, Button, formatNaira, TextField } from '@barakah/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import { useSubmit } from '@/lib/use-submit';

type Note = { tone: 'success' | 'info' | 'warning'; text: string } | null;

/**
 * The customer's "Pay by card" on the invoice page. It sends them to the payment provider's page and brings them back here, where the
 * payment is confirmed with the provider before the page says anything about it. The invoice itself updates only when that is settled.
 */
export function PayOnline({
  token,
  balance,
  canPay,
}: {
  token: string;
  balance: string;
  canPay: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const reference = params.get('reference') ?? params.get('trxref');
  const [email, setEmail] = useState('');
  const [tried, setTried] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const s = useSubmit();

  useEffect(() => {
    if (!reference) return;
    let live = true;
    const settle = async (attempt: number) => {
      try {
        const r = await api<{ outcome: string }>(
          `/public/invoices/${encodeURIComponent(token)}/confirm`,
          {
            method: 'POST',
            body: { reference },
            anonymous: true,
          },
        );
        if (!live) return;
        if (r.outcome === 'applied' || r.outcome === 'already_paid') {
          setNote({ tone: 'success', text: 'Payment received. Thank you.' });
          router.refresh();
        } else if (r.outcome === 'pending' && attempt < 5) {
          setNote({
            tone: 'info',
            text: 'We are confirming your payment. This can take a moment.',
          });
          setTimeout(() => void settle(attempt + 1), 3000);
        } else if (r.outcome === 'pending') {
          setNote({
            tone: 'info',
            text: 'Your payment is still being confirmed. This page will show it once it arrives. You do not need to pay again.',
          });
        } else if (r.outcome === 'not_paid') {
          setNote({
            tone: 'warning',
            text: 'The payment did not go through, and you have not been charged. You can try again.',
          });
        } else if (r.outcome === 'rejected') {
          setNote({
            tone: 'warning',
            text: 'We could not match your payment to this invoice. Please contact the business with your payment reference.',
          });
        }
      } catch {
        if (live)
          setNote({
            tone: 'info',
            text: 'We could not confirm your payment just now. If you were charged, it will show here shortly. Do not pay again.',
          });
      }
    };
    void settle(0);
    return () => {
      live = false;
    };
  }, [reference, token, router]);

  const emailOk = /^\S+@\S+\.\S+$/.test(email.trim());
  const start = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!emailOk) return;
    void s.run(async () => {
      const r = await api<{ authorizationUrl: string }>(
        `/public/invoices/${encodeURIComponent(token)}/pay`,
        {
          method: 'POST',
          body: { email: email.trim() },
          anonymous: true,
        },
      );
      window.location.assign(r.authorizationUrl);
      await new Promise(() => undefined); // stay "busy" while the browser leaves
    });
  };

  return (
    <section className="pay-online" aria-label="Pay online">
      {note && (
        <Alert tone={note.tone}>
          <span role="status">{note.text}</span>
        </Alert>
      )}
      {canPay && (
        <form onSubmit={start} noValidate>
          {s.message && <Alert tone="danger">{messageFor(s.error)}</Alert>}
          <h2>Pay by card</h2>
          <p className="muted small">
            Pay the full balance of {formatNaira(balance)} securely. A receipt is sent to this
            e-mail address.
          </p>
          <div className="pay-row">
            <TextField
              label="Your e-mail"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              error={tried && !emailOk ? 'Enter a valid e-mail address' : undefined}
            />
            <Button type="submit" loading={s.pending}>
              Pay {formatNaira(balance)}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
