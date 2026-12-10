'use client';
import { Button, useToastWhen } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';

function Verify() {
  const q = useSearchParams();
  const t = useTranslations('auth');
  const token = q.get('token');
  const email = q.get('email');
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'failed'>(
    token ? 'working' : 'idle',
  );
  const [msg, setMsg] = useState('');
  const [resent, setResent] = useState(false);
  const once = useRef(false);
  useToastWhen(state === 'done' && t('verify.confirmedToast'));
  useToastWhen(
    state === 'failed' && t('verify.askNew', { reason: msg || t('verify.invalid') }),
    'danger',
  );
  useToastWhen(resent && t('linkResent'));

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
            ? t('verify.confirmed')
            : state === 'failed'
              ? t('verify.failed')
              : t('verify.confirming')
        }
        icon={state === 'done' ? 'circle-check' : state === 'failed' ? 'circle-alert' : 'clock'}
        foot={<Link href="/login">{t('goToLogIn')}</Link>}
      >
        {state === 'working' && <p aria-busy="true">{t('verify.oneMoment')}</p>}
        {state === 'done' && (
          <Link className="btn btn-primary" href="/login">
            {t('logIn')}
          </Link>
        )}
      </AuthLayout>
    );
  }
  return (
    <AuthLayout
      title={t('verify.checkInbox')}
      icon="inbox"
      sub={email ? t('verify.sentTo', { email }) : t('verify.sent')}
      foot={<Link href="/login">{t('backToLogIn')}</Link>}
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
          {t('sendLinkAgain')}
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
