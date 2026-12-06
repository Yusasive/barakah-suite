'use client';
import { Alert, Button, TextField } from '@barakah/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { GoogleSignIn } from '@/components/google-button';
import { api, ApiError } from '@/lib/api';
import { googleErrorMessage } from '@/lib/messages';
import { safeNext } from '@/lib/safe-next';
import { useSession } from '@/lib/session';
import { useHydrated } from '@/lib/use-hydrated';
import { useSubmit } from '@/lib/use-submit';

function LoginForm() {
  const { login, completeMfa, state } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const cameBackFromGoogle = params.get('google') === 'ok';
  const [googleError, setGoogleError] = useState<string | null>(null);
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

  // Google sends people back with its result in the address fragment, which never reaches any server. Read it once, then clear it.
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    const err = h.get('google_error');
    const mfa = h.get('google_mfa');
    if (err) setGoogleError(googleErrorMessage(err));
    if (mfa) setMfaToken(mfa);
    if (err || mfa)
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);
  // Back from Google with a session that did not arrive (cookies blocked, say): say so instead of showing a blank form.
  const googleLost = cameBackFromGoogle && state.status === 'anonymous' && !mfaToken;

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
      {params.get('reason') === 'idle' && !mfaToken && (
        <Alert tone="info">
          You were signed out because there was no activity for a while. Sign in again to continue.
        </Alert>
      )}
      {googleError && <Alert tone="danger">{googleError}</Alert>}
      {googleLost && !googleError && (
        <Alert tone="danger">{googleErrorMessage('GOOGLE_SESSION')}</Alert>
      )}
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
      {!mfaToken && <GoogleSignIn label="Continue with Google" next={next} />}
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
