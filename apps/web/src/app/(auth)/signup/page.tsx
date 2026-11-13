'use client';
import { Alert, Button, TextField } from '@barakah/ui';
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
      title="Start your free trial"
      sub="14 days, no card needed. Your books are set up for you."
      foot={
        <>
          Already have an account? <Link href="/login">Log in</Link>
        </>
      }
    >
      {s.message && !problems.length && !err?.errors.length && (
        <Alert tone="danger">{s.message}</Alert>
      )}
      <GoogleSignIn label="Sign up with Google" next="/dashboard" />
      <form method="post" onSubmit={submit} noValidate>
        <TextField
          label="Business name"
          name="businessName"
          autoComplete="organization"
          value={f.businessName}
          onChange={set('businessName')}
          required
          error={field('businessName')}
        />
        <TextField
          label="Your name"
          name="ownerName"
          autoComplete="name"
          value={f.ownerName}
          onChange={set('ownerName')}
          required
          error={field('ownerName')}
        />
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          value={f.email}
          onChange={set('email')}
          required
          error={field('email')}
        />
        <TextField
          label="Phone"
          name="phone"
          type="tel"
          autoComplete="tel"
          value={f.phone}
          onChange={set('phone')}
          required
          hint="For example +234 803 000 0000"
          error={field('phone')}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={f.password}
          onChange={set('password')}
          required
          hint="At least 10 characters, with a letter and a number."
          error={problems.length ? problems.join(' ') : undefined}
        />
        <PasswordRules value={f.password} />
        <Button type="submit" loading={s.pending} disabled={!hydrated}>
          Create my account
        </Button>
      </form>
      <p className="muted small">
        By continuing you agree to the terms of service and privacy notice.
      </p>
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
