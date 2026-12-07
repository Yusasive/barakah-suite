'use client';
import { Button, TextField, useToast } from '@barakah/ui';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { api } from '@/lib/api';
import { useHydrated } from '@/lib/use-hydrated';
import { useSubmit } from '@/lib/use-submit';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const s = useSubmit();
  const toast = useToast();
  const hydrated = useHydrated();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/auth/forgot-password', {
        method: 'POST',
        body: { email: email.trim() },
        anonymous: true,
      });
      // the same words whether or not the address has an account, so this cannot be used to find out who is registered
      toast(
        'If that address has an account, a reset link is on its way. It works once and expires in one hour.',
      );
      setSent(true);
    });
  };
  return (
    <AuthLayout
      title="Reset your password"
      icon={sent ? 'inbox' : 'lock'}
      sub="Enter your e-mail and we will send a link."
      foot={<Link href="/login">Back to log in</Link>}
    >
      <form method="post" onSubmit={submit} noValidate>
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <Button type="submit" loading={s.pending} disabled={!hydrated}>
          Send reset link
        </Button>
      </form>
    </AuthLayout>
  );
}
