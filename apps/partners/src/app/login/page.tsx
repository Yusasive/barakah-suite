'use client';

import { Alert, Button, Card, TextField } from '@barakah/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { type PartnerSession, postPublic } from '@/lib/api';
import { usePartnerSession } from '@/lib/session';

export default function PartnerLoginPage() {
  const router = useRouter();
  const { accept } = usePartnerSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    <main
      id="main"
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
      }}
    >
      <div style={{ width: '100%', maxWidth: 440 }}>
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <h1 style={{ margin: 0, fontSize: '1.6rem' }}>Barakah Partner Hub</h1>
          <p className="small muted" style={{ marginTop: 6 }}>
            Connect Businesses. Create Value. Grow Together.
          </p>
        </div>

        <Card title="Sign in to your Partner account">
          {error && <Alert tone="danger">{error}</Alert>}
          <form onSubmit={onSubmit} className="stack-form">
            <TextField
              label="Email address"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
            <TextField
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
            <Button type="submit" loading={busy} style={{ width: '100%' }}>
              Sign in
            </Button>
          </form>
          <div className="small muted" style={{ marginTop: 16, textAlign: 'center' }}>
            New to the Barakah Suite Partner Programme?{' '}
            <Link className="link" href="/apply">
              <strong>Apply to become a Partner</strong>
            </Link>
          </div>
        </Card>
      </div>
    </main>
  );
}
