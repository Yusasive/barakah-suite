'use client';
import { Button, TextField, useToast } from '@barakah/ui';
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
      toast('Your password is changed. Log in with the new one.');
      setDone(true);
    });
  };
  const problems = passwordProblems(s.error);
  const expired = s.error instanceof ApiError && !problems.length;
  if (!token)
    return (
      <AuthLayout
        title="This link is incomplete"
        foot={<Link href="/forgot-password">Ask for a new link</Link>}
      >
        <p className="muted">Open the link from your e-mail again.</p>
      </AuthLayout>
    );
  return (
    <AuthLayout
      title="Choose a new password"
      sub="You will be signed out everywhere else."
      foot={<Link href="/login">Back to log in</Link>}
    >
      {done ? (
        <>
          <Link className="btn btn-primary" href="/login">
            Log in
          </Link>
        </>
      ) : (
        <>
          {/* the reason is in the error toast; the way out stays on the page */}
          {expired && (
            <p>
              <Link className="link" href="/forgot-password">
                Ask for a new link
              </Link>
            </p>
          )}
          <form method="post" onSubmit={submit} noValidate>
            <TextField
              label="New password"
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              hint="At least 10 characters, with a letter and a number."
              error={problems.length ? problems.join(' ') : undefined}
            />
            <PasswordRules value={password} />
            <Button type="submit" loading={s.pending} disabled={!hydrated}>
              Change password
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
