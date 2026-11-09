'use client';
import { Alert, Button, TextField } from '@barakah/ui';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/use-submit';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const s = useSubmit();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/auth/forgot-password', {
        method: 'POST',
        body: { email: email.trim() },
        anonymous: true,
      });
      setSent(true);
    });
  };
  return (
    <AuthLayout
      title="Reset your password"
      sub="Enter your e-mail and we will send a link."
      foot={<Link href="/login">Back to log in</Link>}
    >
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {sent ? (
        // The same words whether or not the address has an account, so this page cannot be used to find out who is registered.
        <Alert tone="success">
          If that address has an account, a reset link is on its way. It works once and expires in
          one hour.
        </Alert>
      ) : (
        <form onSubmit={submit} noValidate>
          <TextField
            label="Email"
            name="email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Button type="submit" loading={s.pending}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
