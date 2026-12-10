'use client';

import { Alert, Button, Icon, TextField } from '@barakah/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { PartnerAside } from '@/components/partner-aside';
import { type PartnerSession, postPublic } from '@/lib/api';
import { usePartnerSession } from '@/lib/session';

export default function PartnerLoginPage() {
  const router = useRouter();
  const { state, accept } = usePartnerSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // already signed in (a second tab, or the back button): straight to the hub
  useEffect(() => {
    if (state.status === 'ready') router.replace('/dashboard');
  }, [state.status, router]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = await postPublic<PartnerSession>('/partner/auth/login', {
        email: email.trim(),
        password,
      });
      accept(session);
      router.replace('/dashboard');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <PartnerAside />
      <main className="auth-main" id="main">
        <div className="auth-card">
          <div>
            <span className="auth-icon" aria-hidden="true">
              <Icon name="handshake" />
            </span>
            <h1>Welcome back, partner</h1>
            <p className="sub">Sign in to see your referrals, commissions and payouts.</p>
          </div>
          {error && <Alert tone="danger">{error}</Alert>}
          <form method="post" onSubmit={onSubmit} noValidate>
            <TextField
              label="Email address"
              name="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="username"
            />
            <TextField
              label="Password"
              name="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
            <Button type="submit" loading={busy}>
              Sign in
            </Button>
          </form>
          <p className="auth-foot">
            New to the Partner Programme? <Link href="/apply">Apply to become a partner</Link>
          </p>
          <p className="muted small" style={{ textAlign: 'center', margin: 0 }}>
            Forgotten your password? Write to{' '}
            <a className="link" href="mailto:support@barakahsuite.com">
              support@barakahsuite.com
            </a>
            .
          </p>
          <small className="auth-legal">© 2026 Barakah Suite</small>
        </div>
      </main>
    </div>
  );
}
