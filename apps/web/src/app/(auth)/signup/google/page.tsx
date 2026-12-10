'use client';
import { Alert, Button, buttonClass, TextField } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { ApiError } from '@/lib/api';
import { safeNext } from '@/lib/safe-next';
import { useSession } from '@/lib/session';
import { useHydrated } from '@/lib/use-hydrated';
import { useSubmit } from '@/lib/use-submit';

function GoogleSignupForm() {
  const { completeGoogleSignup } = useSession();
  const t = useTranslations('auth');
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const ref = params.get('ref') ?? undefined;
  const [ticket, setTicket] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [f, setF] = useState({ businessName: '', ownerName: '', phone: '' });
  const [read, setRead] = useState(false);
  const s = useSubmit();
  const hydrated = useHydrated();

  // What Google vouched for arrives in the address fragment, so it is never sent to a server. Read it once, then clear it.
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    setTicket(h.get('ticket'));
    setEmail(h.get('email') ?? '');
    setF((x) => ({ ...x, ownerName: h.get('name') ?? '' }));
    setRead(true);
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ticket) return;
    void s.run(async () => {
      const r = await completeGoogleSignup({
        ticket,
        businessName: f.businessName.trim(),
        ownerName: f.ownerName.trim(),
        phone: f.phone.trim(),
        ...(ref ? { referralCode: ref } : {}),
      });
      // They already had an account with two-step sign-in on: take them to the normal sign-in to finish.
      router.replace(r.mfaToken ? '/login' : next);
    });
  };
  const err = s.error instanceof ApiError ? s.error : null;
  const field = (p: string) => err?.field(p);
  const expired = err?.status === 401;

  if (read && !ticket)
    return (
      <AuthLayout title={t('googleSignup.startAgain')} sub={t('googleSignup.expiredLink')}>
        <Link className={buttonClass('primary')} href="/signup">
          {t('googleSignup.backToSignup')}
        </Link>
      </AuthLayout>
    );

  return (
    <AuthLayout
      title={t('googleSignup.title')}
      sub={email ? t('googleSignup.subWithEmail', { email }) : t('googleSignup.sub')}
      foot={t.rich('googleSignup.notYou', { link: (c) => <Link href="/signup">{c}</Link> })}
    >
      {s.message && !err?.errors.length && (
        <Alert tone="danger">{expired ? t('googleSignup.expired') : s.message}</Alert>
      )}
      <form method="post" onSubmit={submit} noValidate>
        <TextField
          label={t('businessName')}
          name="businessName"
          autoComplete="organization"
          value={f.businessName}
          onChange={set('businessName')}
          required
          error={field('businessName')}
        />
        <TextField
          label={t('yourName')}
          name="ownerName"
          autoComplete="name"
          value={f.ownerName}
          onChange={set('ownerName')}
          required
          error={field('ownerName')}
        />
        <TextField
          label={t('phone')}
          name="phone"
          type="tel"
          autoComplete="tel"
          value={f.phone}
          onChange={set('phone')}
          required
          hint={t('phoneHint')}
          error={field('phone')}
        />
        <Button type="submit" loading={s.pending} disabled={!hydrated || !ticket}>
          {t('createAccount')}
        </Button>
      </form>
      <p className="muted small">{t('agree')}</p>
    </AuthLayout>
  );
}

export default function GoogleSignupPage() {
  return (
    <Suspense>
      <GoogleSignupForm />
    </Suspense>
  );
}
