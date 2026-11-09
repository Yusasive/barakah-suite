'use client';
import { Alert, Button, TextField } from '@barakah/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { api } from '@/lib/api';
import { passwordProblems } from '@/lib/messages';
import { useSubmit } from '@/lib/use-submit';

function Accept() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const s = useSubmit();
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
      sub="You were invited to a business on Barakah Suite. If you already have an account, enter your existing password."
      foot={<Link href="/login">Log in instead</Link>}
    >
      {s.message && !problems.length && <Alert tone="danger">{s.message}</Alert>}
      <form onSubmit={submit} noValidate>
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
        <Button type="submit" loading={s.pending}>
          Accept invitation
        </Button>
      </form>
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
