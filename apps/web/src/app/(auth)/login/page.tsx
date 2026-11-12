'use client';
import { Alert, Button, TextField } from '@barakah/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { api, ApiError } from '@/lib/api';
import { safeNext } from '@/lib/safe-next';
import { useSession } from '@/lib/session';
import { useHydrated } from '@/lib/use-hydrated';
import { useSubmit } from '@/lib/use-submit';

function LoginForm() {
  const { login, completeMfa, state } = useSession();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [resent, setResent] = useState(false);
  const s = useSubmit();
  const hydrated = useHydrated();

  useEffect(() => {
    if (state.status === 'ready') router.replace(next);
  }, [state.status, next, router]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      if (mfaToken) {
        await completeMfa(mfaToken, code.trim());
        return router.replace(next);
      }
      const r = await login(email.trim(), password);
      if (r.mfaToken) return setMfaToken(r.mfaToken);
      router.replace(next);
    });
  };
  const unverified = s.error instanceof ApiError && s.error.code === 'EMAIL_NOT_VERIFIED';

  return (
    <AuthLayout
      title={mfaToken ? 'Two-step check' : 'Welcome back'}
      sub={
        mfaToken
          ? 'Enter the 6-digit code from your authenticator app.'
          : 'Log in to your business.'
      }
      foot={
        <>
          New here? <Link href="/signup">Start your free trial</Link>
        </>
      }
    >
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {unverified && (
        <Button
          variant="secondary"
          type="button"
          onClick={() =>
            void api('/auth/resend-verification', {
              method: 'POST',
              body: { email: email.trim() },
              anonymous: true,
            }).then(() => setResent(true))
          }
        >
          Send the link again
        </Button>
      )}
      {resent && (
        <Alert tone="success">If that address has an account, a new link is on its way.</Alert>
      )}
      <form method="post" onSubmit={submit} noValidate>
        {mfaToken ? (
          <TextField
            label="Code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            hint="Lost your phone? Enter one of your recovery codes instead."
          />
        ) : (
          <>
            <TextField
              label="Email"
              name="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <TextField
              label="Password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <div style={{ textAlign: 'end' }}>
              <Link className="link small" href="/forgot-password">
                Forgot password?
              </Link>
            </div>
          </>
        )}
        <Button type="submit" loading={s.pending} disabled={!hydrated}>
          {mfaToken ? 'Verify' : 'Log in'}
        </Button>
      </form>
    </AuthLayout>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
