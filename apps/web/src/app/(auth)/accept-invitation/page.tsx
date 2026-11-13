'use client';
import { Alert, Button, TextField } from '@barakah/ui';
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
      title="Join your team"
      sub="You were invited to a business on Barakah Suite. New here? Choose a password. Already have an account? Enter your existing password."
      foot={<Link href="/login">Log in instead</Link>}
    >
      {s.message && !problems.length && <Alert tone="danger">{s.message}</Alert>}
      {signedInAs ? (
        <>
          <p>
            You are signed in as <b>{signedInAs}</b>. Join the business you were invited to with
            this account.
          </p>
          <Button type="button" onClick={joinAsMe} loading={s.pending} disabled={!hydrated}>
            Join as {signedInAs}
          </Button>
        </>
      ) : (
        <>
          <form method="post" onSubmit={submit} noValidate>
            <TextField
              label="Your name"
              name="name"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              hint="Needed if you are new to Barakah Suite."
            />
            <TextField
              label="Password"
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
              Accept invitation
            </Button>
          </form>
          <p className="muted small">
            Do you sign in with Google, or already have an account?{' '}
            <Link className="link" href={signIn}>
              Sign in to accept
            </Link>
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
