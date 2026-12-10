'use client';
import { Button, TextField, useToast } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useState } from 'react';
import { PasswordRules } from '@/components/password-rules';
import { AuthLayout } from '@/components/auth-layout';
import { api, ApiError } from '@/lib/api';
import { passwordProblems } from '@/lib/messages';
import { useHydrated } from '@/lib/use-hydrated';
import { useSubmit } from '@/lib/use-submit';

function Reset() {
  const token = useSearchParams().get('token') ?? '';
  const t = useTranslations('auth');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const s = useSubmit();
  const toast = useToast();
  const hydrated = useHydrated();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/auth/reset-password', {
        method: 'POST',
        body: { token, password },
        anonymous: true,
      });
      toast(t('reset.changed'));
      setDone(true);
    });
  };
  const problems = passwordProblems(s.error);
  const expired = s.error instanceof ApiError && !problems.length;
  if (!token)
    return (
      <AuthLayout
        title={t('reset.incomplete')}
        foot={<Link href="/forgot-password">{t('reset.newLink')}</Link>}
      >
        <p className="muted">{t('reset.openAgain')}</p>
      </AuthLayout>
    );
  return (
    <AuthLayout
      title={t('reset.title')}
      sub={t('reset.sub')}
      foot={<Link href="/login">{t('backToLogIn')}</Link>}
    >
      {done ? (
        <>
          <Link className="btn btn-primary" href="/login">
            {t('logIn')}
          </Link>
        </>
      ) : (
        <>
          {/* the reason is in the error toast; the way out stays on the page */}
          {expired && (
            <p>
              <Link className="link" href="/forgot-password">
                {t('reset.newLink')}
              </Link>
            </p>
          )}
          <form method="post" onSubmit={submit} noValidate>
            <TextField
              label={t('reset.newPassword')}
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              hint={t('passwordHint')}
              error={problems.length ? problems.join(' ') : undefined}
            />
            <PasswordRules value={password} />
            <Button type="submit" loading={s.pending} disabled={!hydrated}>
              {t('reset.change')}
            </Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <Reset />
    </Suspense>
  );
}
