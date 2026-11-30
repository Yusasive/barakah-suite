'use client';
import { Alert, Button, Icon, TextField, ThemeToggle } from '@barakah/ui';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function LoginPage() {
  const { state, login, verify } = useSession();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [pass, setPass] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  useEffect(() => {
    if (state.status === 'ready') router.replace('/overview');
  }, [state.status, router]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (pass) await verify(pass, code);
      else setPass(await login(email.trim(), password));
    } catch (err) {
      const e2 = err as ApiError;
      setError(e2.message);
      // a pass that has expired or been refused sends the person back to the first step
      if (pass && (e2.code === 'UNAUTHENTICATED' || e2.code === 'ACCOUNT_LOCKED')) {
        setPass(null);
        setCode('');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <aside className="auth-side admin-side">
        <div className="logo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="brand-logo"
            src="/brand/logo-white.png"
            alt="Barakah Suite"
            width={146}
            height={36}
          />
          <span
            style={{
              fontSize: '0.65rem',
              fontWeight: 700,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
              padding: '3px 8px',
              borderRadius: '999px',
              background: 'rgba(213, 181, 35, 0.18)',
              border: '1px solid rgba(213, 181, 35, 0.35)',
              color: '#e3c645',
            }}
          >
            Admin
          </span>
        </div>
        <ThemeToggle className="auth-theme" />
        <div>
          <blockquote>
            Run the platform with care. <b>Every action</b> is recorded.
          </blockquote>
          <ul className="auth-points">
            <li>
              <Icon name="shield-check" />
              Two-step sign-in, always
            </li>
            <li>
              <Icon name="file-check" />
              Every action is recorded
            </li>
            <li>
              <Icon name="lock" />
              Separate from every business account
            </li>
          </ul>
        </div>
        <small>© 2026 Barakah Suite</small>
      </aside>
      <main className="auth-main" id="main">
        <div className="auth-card">
          <div>
            <span className="env-tag">Mtech staff only</span>
            <h1 style={{ marginBlockStart: 12 }}>{pass ? 'Two-step check' : 'Staff sign-in'}</h1>
            <p className="sub">
              {pass
                ? 'Enter the 6-digit code from your authenticator app.'
                : 'This is separate from the business app. Two-step sign-in is required, and sessions end after 15 minutes without activity.'}
            </p>
          </div>
          <ol className="steps-dots" aria-label="Sign-in steps">
            <li className={pass ? 'done' : 'now'} aria-current={pass ? undefined : 'step'}>
              <span aria-hidden="true">{pass ? <Icon name="check" size="sm" /> : '1'}</span> E-mail
              and password
            </li>
            <li className={pass ? 'now' : undefined} aria-current={pass ? 'step' : undefined}>
              <span aria-hidden="true">2</span> Code
            </li>
          </ol>
          {error && <Alert tone="danger">{error}</Alert>}
          <form method="post" onSubmit={submit} noValidate>
            {pass ? (
              <>
                <p className="who-chip">
                  <Icon name="circle-user-round" size="sm" /> {email.trim()}
                  <button
                    type="button"
                    className="link small"
                    onClick={() => {
                      setPass(null);
                      setCode('');
                      setPassword('');
                      setError(null);
                    }}
                  >
                    Not you?
                  </button>
                </p>
                <div className="otp-wrap">
                  <TextField
                    label="Code"
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={12}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\s/g, ''))}
                    hint="Open your authenticator app and use the code shown for Barakah Suite Admin."
                    required
                  />
                </div>
              </>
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
              </>
            )}
            <Button type="submit" loading={busy} disabled={!hydrated}>
              {pass ? 'Verify' : 'Continue'}
            </Button>
          </form>
          <p className="auth-foot">
            A business account cannot sign in here, and staff accounts cannot sign in to the
            business app.
          </p>
          <small className="auth-legal">© 2026 Barakah Suite</small>
        </div>
      </main>
    </div>
  );
}
