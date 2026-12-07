'use client';
import { Button, useToastWhen } from '@barakah/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';

function Verify() {
  const q = useSearchParams();
  const token = q.get('token');
  const email = q.get('email');
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'failed'>(
    token ? 'working' : 'idle',
  );
  const [msg, setMsg] = useState('');
  const [resent, setResent] = useState(false);
  const once = useRef(false);
  useToastWhen(state === 'done' && 'Your e-mail is confirmed. You can log in now.');
  useToastWhen(
    state === 'failed' &&
      `${msg || 'This link is not valid or has expired.'} Log in to ask for a new one.`,
    'danger',
  );
  useToastWhen(resent && 'If that address has an account, a new link is on its way.');

  useEffect(() => {
    if (!token || once.current) return; // the link works once: never send it twice
    once.current = true;
    api('/auth/verify-email', { method: 'POST', body: { token }, anonymous: true })
      .then(() => setState('done'))
      .catch((e) => {
        setMsg(messageFor(e));
        setState('failed');
      });
  }, [token]);

  if (token) {
    return (
      <AuthLayout
        title={
          state === 'done'
            ? 'E-mail confirmed'
            : state === 'failed'
              ? 'That link did not work'
              : 'Confirming your e-mail'
        }
        icon={state === 'done' ? 'circle-check' : state === 'failed' ? 'circle-alert' : 'clock'}
        foot={<Link href="/login">Go to log in</Link>}
      >
        {state === 'working' && <p aria-busy="true">One moment…</p>}
        {state === 'done' && (
          <Link className="btn btn-primary" href="/login">
            Log in
          </Link>
        )}
      </AuthLayout>
    );
  }
  return (
    <AuthLayout
      title="Check your inbox"
      icon="inbox"
      sub={
        email
          ? `We sent a link to ${email}. It works once and expires in 24 hours.`
          : 'We sent you a link. It works once and expires in 24 hours.'
      }
      foot={<Link href="/login">Back to log in</Link>}
    >
      {email && (
        <Button
          variant="secondary"
          onClick={() =>
            void api('/auth/resend-verification', {
              method: 'POST',
              body: { email },
              anonymous: true,
            }).then(() => setResent(true))
          }
        >
          Send the link again
        </Button>
      )}
    </AuthLayout>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense>
      <Verify />
    </Suspense>
  );
}
