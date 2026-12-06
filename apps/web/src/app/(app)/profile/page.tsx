'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  Icon,
  Modal,
  PageHead,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { type FormEvent, useEffect, useState } from 'react';
import { AvatarCard } from '@/components/avatar-card';
import { MyAvatar } from '@/components/avatar';
import { YourDataCard } from '@/components/your-data-card';
import { api, setAccessToken } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Session } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const agent = (ua: string | null) =>
  ua
    ? (/Edg\//.test(ua)
        ? 'Edge'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Firefox\//.test(ua)
            ? 'Firefox'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'A browser') + (/Mobile|Android|iPhone/.test(ua) ? ' on a phone' : '')
    : 'Unknown device';

export default function ProfilePage() {
  const { state, reload } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const sessions = useApi<{ sessions: Session[] }>('/me/sessions');
  const [name, setName] = useState<string | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [offPassword, setOffPassword] = useState('');
  const [offCode, setOffCode] = useState('');
  const [disabling, setDisabling] = useState(false);
  // /profile#two-step (from the company's two-step requirement) opens the Security tab straight away
  const [tab, setTab] = useState<'details' | 'security' | 'devices'>('details');
  useEffect(() => {
    if (window.location.hash === '#two-step') setTab('security');
  }, []);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const profile = useSubmit();
  const mfa = useSubmit();
  if (state.status !== 'ready') return null;
  const me = state.me;
  const closeSetup = () => {
    setSetup(null);
    setCode('');
  };
  const closeOff = () => {
    setDisabling(false);
    setOffCode('');
    setOffPassword('');
  };

  const saveProfile = (e: FormEvent) => {
    e.preventDefault();
    void profile.run(async () => {
      await api('/me', {
        method: 'PATCH',
        body: {
          ...(name !== null && name.trim() ? { name: name.trim() } : {}),
          ...(phone !== null && phone.trim() ? { phone: phone.trim() } : {}),
        },
      });
      await reload();
      toast('Profile saved');
    });
  };
  const begin = () =>
    void mfa.run(async () => {
      const r = await api<{ secret: string; otpauthUrl: string }>('/me/2fa/enable', {
        method: 'POST',
        body: {},
      });
      setSetup({
        secret: r.secret,
        qr: await QRCode.toDataURL(r.otpauthUrl, { margin: 1, width: 200 }),
      });
    });
  const confirm = (e: FormEvent) => {
    e.preventDefault();
    void mfa.run(async () => {
      const r = await api<{ recoveryCodes: string[] }>('/me/2fa/confirm', {
        method: 'POST',
        body: { code: code.trim() },
      });
      setCodes(r.recoveryCodes);
      setSetup(null);
      setCode('');
      await reload();
    });
  };
  const turnOff = (e: FormEvent) => {
    e.preventDefault();
    void mfa.run(async () => {
      await api('/me/2fa/disable', {
        method: 'POST',
        body: { code: offCode.trim(), ...(me.localLogin ? { password: offPassword } : {}) },
      });
      setDisabling(false);
      setOffCode('');
      setOffPassword('');
      await reload();
      toast('Two-step check is off');
    });
  };

  return (
    <>
      <PageHead title="Profile and security" sub={me.email} />
      <section className="profile-hero" aria-label="You">
        <MyAvatar className="profile-avatar" />
        <div>
          <strong>{me.name}</strong>
          <span className="muted small">{me.email}</span>
          <span className="muted small">
            {[me.tenant?.name, me.tenant?.role].filter(Boolean).join(' · ')}
          </span>
        </div>
        <Badge tone={me.twoFactorEnabled ? 'success' : 'warning'}>
          {me.twoFactorEnabled ? 'Two-step check on' : 'Two-step check off'}
        </Badge>
      </section>
      <nav className="tabs profile-tabs" aria-label="Profile sections">
        {(
          [
            ['details', 'Details'],
            ['security', 'Security'],
            ['devices', 'Devices'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className="tab"
            aria-current={tab === k ? 'page' : undefined}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === 'details' && (
        <>
          <AvatarCard />
          <Card title="Your details">
            {profile.message && <Alert tone="danger">{profile.message}</Alert>}
            <form onSubmit={saveProfile} noValidate>
              <div className="form-grid">
                <TextField
                  label="Name"
                  value={name ?? me.name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                />
                <TextField
                  label="Phone"
                  type="tel"
                  value={phone ?? me.phone ?? ''}
                  onChange={(e) => setPhone(e.target.value)}
                  autoComplete="tel"
                />
              </div>
              <div className="modal-actions">
                <Button
                  type="submit"
                  loading={profile.pending}
                  disabled={name === null && phone === null}
                >
                  Save
                </Button>
              </div>
            </form>
          </Card>

          {me.tenants.length > 1 && (
            <Card title="Your businesses">
              <ul className="list">
                {me.tenants.map((t) => (
                  <li key={t.id}>
                    <span>
                      {t.name} <span className="muted small">({t.role})</span>
                    </span>
                    {t.id === me.tenant?.id ? (
                      <Badge tone="success">Current</Badge>
                    ) : (
                      <Button
                        small
                        variant="secondary"
                        onClick={() =>
                          void mfa.run(async () => {
                            const r = await api<{ accessToken: string }>('/me/switch-tenant', {
                              method: 'POST',
                              body: { tenantId: t.id },
                            });
                            setAccessToken(r.accessToken);
                            qc.clear();
                            await reload();
                            toast(`Now working in ${t.name}`);
                          })
                        }
                      >
                        Switch
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
      {tab === 'security' && (
        <>
          <Card title="Two-step check" id="two-step">
            <div className="mfa-status">
              <span className={`mfa-icon${me.twoFactorEnabled ? ' on' : ''}`} aria-hidden="true">
                <Icon name="shield-check" />
              </span>
              <div className="mfa-text">
                <strong>
                  {me.twoFactorEnabled
                    ? 'Your account is protected'
                    : 'Add a second step at log-in'}
                </strong>
                <span className="muted small">
                  {me.twoFactorEnabled
                    ? 'A code from your authenticator app is needed at every log-in.'
                    : 'Use an authenticator app, so a stolen password alone is not enough.'}
                </span>
              </div>
              {me.twoFactorEnabled ? (
                <Button variant="secondary" onClick={() => setDisabling(true)}>
                  Turn off
                </Button>
              ) : (
                <Button onClick={begin} loading={mfa.pending && !setup}>
                  Set up two-step check
                </Button>
              )}
            </div>
            {mfa.message && !setup && !disabling && <Alert tone="danger">{mfa.message}</Alert>}
          </Card>

          <Modal
            open={setup !== null}
            onClose={closeSetup}
            title="Set up two-step check"
            sub="Scan the code with an authenticator app, then enter the 6-digit code it shows."
          >
            {setup && (
              <form onSubmit={confirm} noValidate>
                {mfa.message && <Alert tone="danger">{mfa.message}</Alert>}
                <div className="mfa-qr">
                  {}
                  <img
                    src={setup.qr}
                    alt="QR code for your authenticator app"
                    width={200}
                    height={200}
                  />
                  <p className="muted small">
                    Works with Google Authenticator, Microsoft Authenticator and Authy.
                  </p>
                </div>
                <p className="muted small">
                  Cannot scan? Enter this key instead:{' '}
                  <code data-testid="mfa-secret">{setup.secret}</code>
                </p>
                <TextField
                  label="6-digit code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                />
                <div className="modal-actions">
                  <Button type="button" variant="ghost" onClick={closeSetup}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    loading={mfa.pending}
                    disabled={!/^\d{6}$/.test(code.trim())}
                  >
                    Turn on
                  </Button>
                </div>
              </form>
            )}
          </Modal>

          {}
          <Modal
            open={codes !== null}
            onClose={() => undefined}
            title="Save your recovery codes"
            sub="Two-step check is on."
          >
            {codes && (
              <>
                <Alert tone="success">
                  Each code works once if you lose your phone. They are not shown again.
                </Alert>
                <pre
                  className="invite-box"
                  data-testid="recovery-codes"
                  style={{ whiteSpace: 'pre-wrap' }}
                >
                  {codes.join('\n')}
                </pre>
                <div className="modal-actions">
                  <Button
                    allowReadOnly
                    variant="secondary"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(codes.join('\n'))
                        .then(() => toast('Codes copied'))
                    }
                  >
                    Copy codes
                  </Button>
                  <Button onClick={() => setCodes(null)}>I have saved them</Button>
                </div>
              </>
            )}
          </Modal>

          <Modal
            open={disabling}
            onClose={closeOff}
            title="Turn off two-step check?"
            sub={
              me.localLogin
                ? 'Enter your password and a current code to turn it off.'
                : 'Enter a current code from your authenticator app to turn it off.'
            }
          >
            <form onSubmit={turnOff} noValidate>
              {mfa.message && <Alert tone="danger">{mfa.message}</Alert>}
              <div className="form-grid">
                {me.localLogin && (
                  <TextField
                    label="Password"
                    type="password"
                    autoComplete="current-password"
                    value={offPassword}
                    onChange={(e) => setOffPassword(e.target.value)}
                    required
                  />
                )}
                <TextField
                  label="6-digit code"
                  inputMode="numeric"
                  value={offCode}
                  onChange={(e) => setOffCode(e.target.value)}
                  required
                />
              </div>
              <div className="modal-actions">
                <Button type="button" variant="ghost" onClick={closeOff}>
                  Keep it on
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  loading={mfa.pending}
                  disabled={(me.localLogin && !offPassword) || !/^\d{6}$/.test(offCode.trim())}
                >
                  Turn off
                </Button>
              </div>
            </form>
          </Modal>
          <YourDataCard />
        </>
      )}
      {tab === 'devices' && (
        <>
          <Card title="Where you are signed in">
            {sessions.isPending ? (
              <Skeleton lines={2} />
            ) : sessions.isError ? (
              <Alert tone="danger">{sessions.error.message}</Alert>
            ) : (
              <ul className="list">
                {sessions.data.sessions.map((s) => (
                  <li key={s.id}>
                    <span>
                      {agent(s.userAgent)}
                      {s.current && (
                        <>
                          {' '}
                          <Badge tone="success">This device</Badge>
                        </>
                      )}
                      <br />
                      <span className="muted small">
                        Last active {showDate(s.lastActiveAt)}
                        {s.ip ? ` · ${s.ip}` : ''}
                      </span>
                    </span>
                    {!s.current && (
                      <Button
                        small
                        variant="ghost"
                        onClick={() =>
                          void mfa.run(async () => {
                            await api(`/me/sessions/${s.id}`, { method: 'DELETE' });
                            await qc.invalidateQueries();
                            toast('Signed out of that device');
                          })
                        }
                      >
                        Sign out
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {sessions.data?.sessions.some((x) => !x.current) && (
              <div className="modal-actions">
                <Button
                  small
                  variant="secondary"
                  loading={signingOutAll}
                  onClick={() => {
                    setSigningOutAll(true);
                    void mfa
                      .run(async () => {
                        const others = (sessions.data?.sessions ?? []).filter((x) => !x.current);
                        await Promise.all(
                          others.map((x) => api(`/me/sessions/${x.id}`, { method: 'DELETE' })),
                        );
                        await qc.invalidateQueries();
                        toast('Signed out of all other devices');
                      })
                      .finally(() => setSigningOutAll(false));
                  }}
                >
                  Sign out other devices
                </Button>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}
