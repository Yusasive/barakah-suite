'use client';
import { Button, TextField } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useRef, useState } from 'react';
import { PasswordRules } from '@/components/password-rules';
import { AuthLayout } from '@/components/auth-layout';
import { GoogleSignIn } from '@/components/google-button';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { passwordProblems } from '@/lib/messages';
import { useHydrated } from '@/lib/use-hydrated';
import { useSubmit } from '@/lib/use-submit';

function SignupForm() {
  const router = useRouter();
  const t = useTranslations('auth');
  const ref = useSearchParams().get('ref') ?? undefined;
  const [f, setF] = useState({
    businessName: '',
    ownerName: '',
    email: '',
    phone: '',
    password: '',
  });
  const key = useRef(newIdempotencyKey()); // a double tap sends the same key, so one company is made, not two
  const s = useSubmit();
  const hydrated = useHydrated();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/auth/register', {
        method: 'POST',
        anonymous: true,
        idempotencyKey: key.current,
        body: {
          ...f,
          businessName: f.businessName.trim(),
          ownerName: f.ownerName.trim(),
          email: f.email.trim(),
          phone: f.phone.trim(),
          ...(ref ? { referralCode: ref } : {}),
        },
      });
      router.push(`/verify-email?sent=1&email=${encodeURIComponent(f.email.trim())}`);
    });
  };
  const err = s.error instanceof ApiError ? s.error : null;
  const problems = passwordProblems(s.error);
  const field = (p: string) => err?.field(p);

  return (
    <AuthLayout
      title={t('signup.title')}
      sub={t('signup.sub')}
      foot={t.rich('signup.haveAccount', { link: (c) => <Link href="/login">{c}</Link> })}
    >
      <GoogleSignIn label={t('signup.google')} next="/dashboard" />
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
          label={t('email')}
          name="email"
          type="email"
          autoComplete="email"
          value={f.email}
          onChange={set('email')}
          required
          error={field('email')}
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
        <TextField
          label={t('password')}
          name="password"
          type="password"
          autoComplete="new-password"
          value={f.password}
          onChange={set('password')}
          required
          hint={t('passwordHint')}
          error={problems.length ? problems.join(' ') : undefined}
        />
        <PasswordRules value={f.password} />
        <Button type="submit" loading={s.pending} disabled={!hydrated}>
          {t('createAccount')}
        </Button>
      </form>
      <p className="muted small">{t('agree')}</p>
    </AuthLayout>
  );
}

export default function SignupPage() {
  return (
    <Suspense>
      <SignupForm />
    </Suspense>
  );
}
