'use client';
import { Button, TextField, useToast } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { api } from '@/lib/api';
import { useHydrated } from '@/lib/use-hydrated';
import { useSubmit } from '@/lib/use-submit';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const t = useTranslations('auth');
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
      toast(t('forgot.sent'));
      setSent(true);
    });
  };
  return (
    <AuthLayout
      title={t('forgot.title')}
      icon={sent ? 'inbox' : 'lock'}
      sub={t('forgot.sub')}
      foot={<Link href="/login">{t('backToLogIn')}</Link>}
    >
      <form method="post" onSubmit={submit} noValidate>
        <TextField
          label={t('email')}
          name="email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <Button type="submit" loading={s.pending} disabled={!hydrated}>
          {t('forgot.send')}
        </Button>
      </form>
    </AuthLayout>
  );
}
