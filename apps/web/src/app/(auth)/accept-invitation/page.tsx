'use client';
import { Button, TextField } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useState } from 'react';
import { PasswordRules } from '@/components/password-rules';
import { AuthLayout } from '@/components/auth-layout';
import { api, setAccessToken } from '@/lib/api';
import { passwordProblems } from '@/lib/messages';
import { useSession } from '@/lib/session';
import { useHydrated } from '@/lib/use-hydrated';
import { useSubmit } from '@/lib/use-submit';

function Accept() {
  const token = useSearchParams().get('token') ?? '';
  const t = useTranslations('auth');
  const router = useRouter();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const s = useSubmit();
  const hydrated = useHydrated();
  const { state, reload } = useSession();
  const signedInAs = state.status === 'ready' ? state.me.email : null;
  const signIn = `/login?next=${encodeURIComponent(`/accept-invitation?token=${token}`)}`;

  // Already signed in (with Google, perhaps, so there is no password to enter): join as themselves.
  const joinAsMe = () =>
    void s.run(async () => {
      const r = await api<{ tenantId: string }>('/org/invitations/accept-as-me', {
        method: 'POST',
        body: { token },
      });
      const sw = await api<{ accessToken: string }>('/me/switch-tenant', {
        method: 'POST',
        body: { tenantId: r.tenantId },
      });
      setAccessToken(sw.accessToken);
      await reload();
      router.replace('/dashboard');
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/org/invitations/accept', {
        method: 'POST',
        anonymous: true,
        body: { token, password, ...(name.trim() ? { name: name.trim() } : {}) },
      });
      router.push('/login');
    });
  };
  const problems = passwordProblems(s.error);
  return (
    <AuthLayout
      title={t('invite.title')}
      sub={t('invite.sub')}
      foot={<Link href="/login">{t('invite.logInInstead')}</Link>}
    >
      {signedInAs ? (
        <>
          <p>{t.rich('invite.signedInAs', { b: (c) => <b>{c}</b>, email: signedInAs })}</p>
          <Button type="button" onClick={joinAsMe} loading={s.pending} disabled={!hydrated}>
            {t('invite.joinAs', { email: signedInAs })}
          </Button>
        </>
      ) : (
        <>
          <form method="post" onSubmit={submit} noValidate>
            <TextField
              label={t('yourName')}
              name="name"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              hint={t('invite.nameHint')}
            />
            <TextField
              label={t('password')}
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              error={problems.length ? problems.join(' ') : undefined}
            />
            <PasswordRules value={password} />
            <Button type="submit" loading={s.pending} disabled={!hydrated}>
              {t('invite.accept')}
            </Button>
          </form>
          <p className="muted small">
            {t.rich('invite.googleOrExisting', {
              link: (c) => (
                <Link className="link" href={signIn}>
                  {c}
                </Link>
              ),
            })}
          </p>
        </>
      )}
    </AuthLayout>
  );
}

export default function AcceptInvitationPage() {
  return (
    <Suspense>
      <Accept />
    </Suspense>
  );
}
