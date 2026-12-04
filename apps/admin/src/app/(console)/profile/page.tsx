'use client';
import { Alert, Badge, Button, Card, PageHead, TextField, useToast } from '@barakah/ui';
import { type FormEvent, useEffect, useState } from 'react';
import { act, ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function AdminProfilePage() {
  const { state, logout } = useSession();
  const toast = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busyProfile, setBusyProfile] = useState(false);
  const [busyPwd, setBusyPwd] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (state.status === 'ready') {
      setName(state.staff.name);
      setEmail(state.staff.email);
    }
  }, [state]);

  if (state.status !== 'ready') return null;

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setBusyProfile(true);
    setError(null);
    try {
      await act('PATCH', '/admin/auth/profile', { name: name.trim(), email: email.trim() });
      toast('Profile updated', 'success');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not update profile';
      setError(msg);
      toast(msg, 'danger');
    } finally {
      setBusyProfile(false);
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 12) {
      setError('New password must be at least 12 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setBusyPwd(true);
    try {
      await act('POST', '/admin/auth/change-password', { currentPassword, newPassword });
      toast('Password changed. Please sign in again.', 'success');
      await logout();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not change password';
      setError(msg);
      toast(msg, 'danger');
    } finally {
      setBusyPwd(false);
    }
  }

  return (
    <>
      <PageHead
        title="Staff Profile & Security"
        sub="Manage your staff account name, e-mail address, and password."
        actions={<Badge tone="info">{state.staff.role}</Badge>}
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <div className="cols-2">
        <Card title="Profile details">
          <form onSubmit={saveProfile} style={{ display: 'grid', gap: 12 }}>
            <TextField
              label="Full name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <TextField
              label="Work e-mail"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button type="submit" loading={busyProfile}>
                Save profile
              </Button>
            </div>
          </form>
        </Card>

        <Card title="Change password">
          <p className="small muted">
            Updating your password revokes all active sessions and signs you out cleanly.
          </p>
          <form onSubmit={changePassword} style={{ display: 'grid', gap: 12 }}>
            <TextField
              label="Current password"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
            <TextField
              label="New password (min 12 chars)"
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <TextField
              label="Confirm new password"
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button type="submit" loading={busyPwd}>
                Update password
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
