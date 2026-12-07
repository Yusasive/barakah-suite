'use client';
import { Alert, Button, Icon, TextField } from '@barakah/ui';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { type FormEvent, useEffect, useState } from 'react';
import { AuthAside } from '@/components/auth-aside';
import { ApiError, post } from '@/lib/api';
import { useSession } from '@/lib/session';

interface Invite {
  email: string;
  name: string;
  role: string;
}
type Step =
  | { at: 'checking' }
  | { at: 'gone'; message: string }
  | { at: 'password'; invite: Invite }
  | { at: 'app'; invite: Invite; secret: string; qr: string };

const ROLE: Record<string, string> = {
  super_admin: 'Super admin',
  support: 'Support',
  kyc_reviewer: 'KYC reviewer',
  finance: 'Finance',
};

/**
 * Where an invited staff member lands from their e-mail: they choose a password, then set up two-step sign-in by
 * scanning a QR code with an authenticator app, and confirm it with a code. The link's token travels after the #, so
 * it never reaches a server log.
 */
export default function AcceptInvitePage() {
  const { acceptInvite } = useSession();
  const router = useRouter();
  const [token, setToken] = useState('');
  const [step, setStep] = useState<Step>({ at: 'checking' });
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = window.location.hash.replace(/^#/, '');
    // keep the token out of the address bar and history once it is read
    window.history.replaceState(null, '', window.location.pathname);
    if (!t) {
      setStep({ at: 'gone', message: 'This page needs the link from your invitation e-mail.' });
      return;
    }
    setToken(t);
    post<Invite>('/admin/auth/invite', { token: t })
      .then((invite) => setStep({ at: 'password', invite }))
      .catch((e) =>
        setStep({
          at: 'gone',
          message: e instanceof ApiError ? e.message : 'We could not check your invitation.',
        }),
      );
  }, []);

  async function choosePassword(e: FormEvent) {
    e.preventDefault();
    if (step.at !== 'password') return;
    setError(null);
    if (password !== again) {
      setError('The two passwords are not the same.');
      return;
    }
    setBusy(true);
    try {
      const r = await post<{ secret: string; otpauthUrl: string }>('/admin/auth/invite/password', {
        token,
        password,
      });
      const qr = await QRCode.toDataURL(r.otpauthUrl, { margin: 1, width: 200 });
      setStep({ at: 'app', invite: step.invite, secret: r.secret, qr });
      setPassword('');
      setAgain('');
    } catch (x) {
      setError(x instanceof ApiError ? x.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await acceptInvite(token, code.trim());
      router.replace('/overview');
    } catch (x) {
      const err = x as ApiError;
      setError(err instanceof ApiError ? err.message : 'That did not work. Please try again.');
      if (err.code === 'INVITE_INVALID') setStep({ at: 'gone', message: err.message });
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  const onApp = step.at === 'app';
  return (
    <div className="auth">
      <AuthAside />
      <main className="auth-main" id="main">
        <div className="auth-card">
          <div>
            <span className="env-tag">Mtech staff only</span>
            <h1 style={{ marginBlockStart: 12 }}>
              {step.at === 'app' ? 'Set up two-step sign-in' : 'Join the admin console'}
            </h1>
            <p className="sub">
              {step.at === 'password' &&
                `Welcome, ${step.invite.name}. You have been invited as ${ROLE[step.invite.role] ?? step.invite.role}. Choose a password to start.`}
              {step.at === 'app' &&
                'Every staff sign-in needs a code from an authenticator app as well as your password.'}
              {step.at === 'checking' && 'Checking your invitation…'}
            </p>
          </div>
          {(step.at === 'password' || step.at === 'app') && (
            <ol className="steps-dots" aria-label="Set-up steps">
              <li className={onApp ? 'done' : 'now'} aria-current={onApp ? undefined : 'step'}>
                <span aria-hidden="true">{onApp ? <Icon name="check" size="sm" /> : '1'}</span>{' '}
                Password
              </li>
              <li className={onApp ? 'now' : undefined} aria-current={onApp ? 'step' : undefined}>
                <span aria-hidden="true">2</span> Authenticator app
              </li>
            </ol>
          )}
          {step.at === 'gone' && <Alert tone="danger">{step.message}</Alert>}
          {error && <Alert tone="danger">{error}</Alert>}

          {step.at === 'password' && (
            <form method="post" onSubmit={choosePassword} noValidate>
              <p className="who-chip">
                <Icon name="circle-user-round" size="sm" /> {step.invite.email}
              </p>
              {/* lets a password manager save the new password against the right account */}
              <input
                type="email"
                name="email"
                autoComplete="username"
                value={step.invite.email}
                readOnly
                hidden
              />
              <TextField
                label="New password"
                name="password"
                type="password"
                autoComplete="new-password"
                autoFocus
                hint="At least 10 characters, with letters and numbers."
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <TextField
                label="Type it again"
                name="password-again"
                type="password"
                autoComplete="new-password"
                value={again}
                onChange={(e) => setAgain(e.target.value)}
                required
              />
              <Button type="submit" loading={busy}>
                Continue
              </Button>
            </form>
          )}

          {step.at === 'app' && (
            <form method="post" onSubmit={confirm} noValidate>
              <ol className="small" style={{ paddingInlineStart: '1.2em', margin: 0 }}>
                <li>
                  Open an authenticator app on your phone, such as Google Authenticator, Microsoft
                  Authenticator or Authy.
                </li>
                <li>Add an account and scan this QR code.</li>
                <li>Enter the 6-digit code the app shows for Barakah Suite Admin.</li>
              </ol>
              <div className="mfa-qr">
                {}
                <img
                  src={step.qr}
                  alt="QR code to add Barakah Suite Admin to your authenticator app"
                  width={200}
                  height={200}
                />
              </div>
              <p className="muted small">
                Cannot scan? Enter this key in the app instead:{' '}
                <code data-testid="totp-secret" style={{ wordBreak: 'break-all' }}>
                  {step.secret}
                </code>
              </p>
              <div className="otp-wrap">
                <TextField
                  label="6-digit code"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={12}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\s/g, ''))}
                  required
                />
              </div>
              <Button type="submit" loading={busy}>
                Finish and sign in
              </Button>
              <button
                type="button"
                className="link small"
                onClick={() => {
                  setStep({ at: 'password', invite: step.invite });
                  setError(null);
                  setCode('');
                }}
              >
                Start again with a new password
              </button>
            </form>
          )}

          {step.at === 'gone' && (
            <p className="auth-foot">
              Ask the person who invited you to send a new invitation from Settings → Staff. Already
              set up? <a href="/login">Sign in</a>.
            </p>
          )}
          <small className="auth-legal">© 2026 Barakah Suite</small>
        </div>
      </main>
    </div>
  );
}
