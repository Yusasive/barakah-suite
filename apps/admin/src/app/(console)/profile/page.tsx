'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { humanize, roleLabel, StaffAvatar } from '@/components/console';
import { act, ApiError, get } from '@/lib/api';
import { prepareAvatar, problemWith } from '@/lib/avatar-image';
import { idleWords, useSession } from '@/lib/session';

interface ProfileDetail {
  id: string;
  name: string;
  email: string;
  role: string;
  permissions?: string[];
  avatarVersion: number | null;
  phone: string | null;
  jobTitle: string | null;
  department: string | null;
  location: string | null;
  timezone: string | null;
  bio: string | null;
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
  sessions: {
    startedAt: string;
    lastSeenAt: string;
    ip: string | null;
    userAgent: string | null;
  }[];
  activity: { at: string; action: string; summary: string; ip: string | null }[];
}

type Form = {
  name: string;
  email: string;
  phone: string;
  jobTitle: string;
  department: string;
  location: string;
  timezone: string;
  bio: string;
};

const DEPARTMENTS = [
  'Operations',
  'Customer support',
  'Compliance & KYC',
  'Finance',
  'Partnerships',
  'Engineering',
  'Product',
  'Marketing',
  'Leadership',
];
const COMMON_ZONES = [
  'Africa/Lagos',
  'Africa/Accra',
  'Africa/Nairobi',
  'Africa/Johannesburg',
  'Africa/Cairo',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Riyadh',
  'America/New_York',
  'UTC',
];

const when = (iso: string | null, withTime = true) =>
  iso
    ? new Date(iso).toLocaleString('en-NG', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
        timeZone: 'Africa/Lagos',
      })
    : 'Never';

function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.round(hrs / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** A readable device name from a user-agent string: "Chrome on macOS". */
function device(ua: string | null): { label: string; mobile: boolean } {
  if (!ua) return { label: 'Unknown device', mobile: false };
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser';
  const os = /iPhone|iPad/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'an unknown system';
  return { label: `${browser} on ${os}`, mobile: /Mobile|iPhone|Android/.test(ua) };
}

const ACTIVITY_ICON: Record<string, string> = {
  signed_in: 'lock-open',
  signed_out: 'log-out',
  sign_in_failed: 'triangle-alert',
  'staff.profile_updated': 'pencil',
  'staff.password_changed': 'key-round',
  'staff.avatar_updated': 'camera',
  'staff.avatar_removed': 'camera',
  'staff.sessions_ended': 'lock',
};

/** 0 to 4: length, mixed case, digits and symbols. */
function strength(p: string): number {
  if (!p) return 0;
  let s = p.length >= 12 ? 1 : 0;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++;
  if (/\d/.test(p)) s++;
  if (/[^A-Za-z0-9]/.test(p) || p.length >= 16) s++;
  return Math.max(1, s);
}
const STRENGTH = ['', 'Weak', 'Fair', 'Good', 'Strong'];

export default function AdminProfilePage() {
  const { state, logout, updateStaff, idleSeconds } = useSession();
  const toast = useToast();
  const [profile, setProfile] = useState<ProfileDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busyProfile, setBusyProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busyPwd, setBusyPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);

  const fileInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [confirmEndAll, setConfirmEndAll] = useState(false);
  const [busyEndAll, setBusyEndAll] = useState(false);
  const [allSessions, setAllSessions] = useState(false);
  const [allActivity, setAllActivity] = useState(false);

  const load = useCallback(async () => {
    try {
      const p = await get<ProfileDetail>('/admin/auth/profile');
      setProfile(p);
      setForm({
        name: p.name,
        email: p.email,
        phone: p.phone ?? '',
        jobTitle: p.jobTitle ?? '',
        department: p.department ?? '',
        location: p.location ?? '',
        timezone: p.timezone ?? '',
        bio: p.bio ?? '',
      });
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof ApiError ? e.message : 'Your profile could not be loaded.');
    }
  }, []);
  useEffect(() => {
    if (state.status === 'ready') void load();
  }, [state.status, load]);

  const zones = useMemo(() => {
    const all =
      typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return [...new Set([...COMMON_ZONES, ...all])];
  }, []);

  if (state.status !== 'ready') return null;
  const staff = state.staff;

  const set = (k: keyof Form) => (v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const dirty =
    !!profile &&
    !!form &&
    (form.name !== profile.name ||
      form.email !== profile.email ||
      form.phone !== (profile.phone ?? '') ||
      form.jobTitle !== (profile.jobTitle ?? '') ||
      form.department !== (profile.department ?? '') ||
      form.location !== (profile.location ?? '') ||
      form.timezone !== (profile.timezone ?? '') ||
      form.bio !== (profile.bio ?? ''));

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusyProfile(true);
    setProfileError(null);
    try {
      await act('PATCH', '/admin/auth/profile', {
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone,
        jobTitle: form.jobTitle,
        department: form.department,
        location: form.location,
        timezone: form.timezone,
        bio: form.bio,
      });
      updateStaff({ name: form.name.trim(), email: form.email.trim().toLowerCase() });
      toast('Profile saved', 'success');
      await load();
    } catch (err) {
      setProfileError(err instanceof ApiError ? err.message : 'Your profile could not be saved.');
    } finally {
      setBusyProfile(false);
    }
  }

  async function choosePhoto(file: File | undefined) {
    setPhotoError(null);
    if (!file) return;
    const bad = problemWith(file);
    if (bad) {
      setPhotoError(bad);
      return;
    }
    setBusyPhoto(true);
    try {
      const { dataBase64, preview: blob } = await prepareAvatar(file);
      const url = URL.createObjectURL(blob);
      setPreview(url);
      const r = await act<{ avatarVersion: number }>('PUT', '/admin/auth/avatar', { dataBase64 });
      updateStaff({ avatarVersion: r.avatarVersion });
      toast('Profile picture updated', 'success');
      await load();
    } catch (err) {
      setPreview(null);
      setPhotoError(err instanceof Error ? err.message : 'That picture could not be used.');
    } finally {
      setBusyPhoto(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function removePhoto() {
    setBusyPhoto(true);
    setPhotoError(null);
    try {
      await act('DELETE', '/admin/auth/avatar');
      setPreview(null);
      updateStaff({ avatarVersion: null });
      toast('Profile picture removed', 'success');
      await load();
    } catch (err) {
      setPhotoError(err instanceof ApiError ? err.message : 'The picture could not be removed.');
    } finally {
      setBusyPhoto(false);
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setPwdError(null);
    if (newPassword.length < 12) {
      setPwdError('The new password needs at least 12 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('The new password and its confirmation do not match.');
      return;
    }
    setBusyPwd(true);
    try {
      await act('POST', '/admin/auth/change-password', { currentPassword, newPassword });
      toast('Password changed. Please sign in again.', 'success');
      await logout();
    } catch (err) {
      setPwdError(err instanceof ApiError ? err.message : 'Your password could not be changed.');
    } finally {
      setBusyPwd(false);
    }
  }

  async function endAllSessions() {
    setBusyEndAll(true);
    try {
      await act('POST', '/admin/auth/sessions/end-all');
      toast('Signed out of every device', 'success');
      await logout();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Could not end your sessions', 'danger');
      setBusyEndAll(false);
    }
  }

  const score = strength(newPassword);
  const shownStaff = { ...staff, avatarVersion: profile?.avatarVersion ?? staff.avatarVersion };
  const headline = [profile?.jobTitle, profile?.department].filter(Boolean).join(' · ');

  return (
    <>
      {loadError && <Alert tone="danger">{loadError}</Alert>}

      <Card className="staff-hero" aria-label="Profile summary">
        <div className="profile-cover" aria-hidden="true" />
        <div className="profile-main">
          <div className="profile-photo">
            <StaffAvatar staff={shownStaff} size={104} preview={preview} />
            <button
              type="button"
              className="photo-btn"
              onClick={() => fileInput.current?.click()}
              disabled={busyPhoto}
              aria-label={
                shownStaff.avatarVersion ? 'Change profile picture' : 'Add profile picture'
              }
              title={shownStaff.avatarVersion ? 'Change picture' : 'Add a picture'}
            >
              <Icon name="camera" size="sm" />
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/heic"
              className="visually-hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => void choosePhoto(e.target.files?.[0])}
            />
          </div>
          <div className="profile-id">
            <h1>{staff.name}</h1>
            <span className="muted">{headline || roleLabel(staff.role)}</span>
            <div className="meta">
              <span>
                <Icon name="mail" size="sm" /> {staff.email}
              </span>
              {profile?.phone && (
                <span>
                  <Icon name="phone" size="sm" /> {profile.phone}
                </span>
              )}
              {profile?.location && (
                <span>
                  <Icon name="map-pin" size="sm" /> {profile.location}
                </span>
              )}
              {profile && (
                <span>
                  <Icon name="calendar" size="sm" /> Joined {when(profile.createdAt, false)}
                </span>
              )}
            </div>
          </div>
          <div className="profile-actions">
            <Badge tone="info">{roleLabel(staff.role)}</Badge>
            <Badge tone="success">Two-step sign-in on</Badge>
          </div>
        </div>
        <div style={{ padding: '0 var(--s-6) var(--s-5)', display: 'grid', gap: 8 }}>
          <div className="actions">
            <Button
              small
              variant="secondary"
              loading={busyPhoto}
              onClick={() => fileInput.current?.click()}
            >
              <Icon name="upload" size="sm" />
              {shownStaff.avatarVersion ? 'Change picture' : 'Upload a picture'}
            </Button>
            {shownStaff.avatarVersion ? (
              <Button small variant="ghost" disabled={busyPhoto} onClick={() => void removePhoto()}>
                <Icon name="trash-2" size="sm" />
                Remove picture
              </Button>
            ) : null}
            <span className="muted small">JPEG or PNG. It is cropped to a square.</span>
          </div>
          {photoError && <Alert tone="danger">{photoError}</Alert>}
        </div>
      </Card>

      <div className="profile-grid">
        <div style={{ display: 'grid', gap: 'var(--s-5)' }}>
          <Card>
            <div className="card-head">
              <div>
                <h2>Personal and work details</h2>
                <p className="muted small">
                  Colleagues see these in the audit log and on approvals you take part in.
                </p>
              </div>
            </div>
            {!form ? (
              <Skeleton lines={6} />
            ) : (
              <form onSubmit={saveProfile} className="stack-form">
                {profileError && <Alert tone="danger">{profileError}</Alert>}
                <div className="form-grid">
                  <TextField
                    label="Full name"
                    required
                    minLength={2}
                    maxLength={120}
                    autoComplete="name"
                    value={form.name}
                    onChange={(e) => set('name')(e.target.value)}
                  />
                  <TextField
                    label="Work e-mail"
                    type="email"
                    required
                    autoComplete="email"
                    value={form.email}
                    onChange={(e) => set('email')(e.target.value)}
                  />
                  <TextField
                    label="Phone"
                    type="tel"
                    autoComplete="tel"
                    maxLength={32}
                    placeholder="+234 800 000 0000"
                    value={form.phone}
                    onChange={(e) => set('phone')(e.target.value)}
                  />
                  <TextField
                    label="Job title"
                    maxLength={120}
                    autoComplete="organization-title"
                    placeholder="e.g. Head of Operations"
                    value={form.jobTitle}
                    onChange={(e) => set('jobTitle')(e.target.value)}
                  />
                  <SelectField
                    label="Department"
                    value={form.department}
                    onChange={(e) => set('department')(e.target.value)}
                  >
                    <option value="">Not set</option>
                    {[...new Set([...DEPARTMENTS, form.department].filter(Boolean))].map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </SelectField>
                  <TextField
                    label="Location"
                    maxLength={120}
                    placeholder="e.g. Lagos, Nigeria"
                    value={form.location}
                    onChange={(e) => set('location')(e.target.value)}
                  />
                  <SelectField
                    label="Time zone"
                    value={form.timezone}
                    onChange={(e) => set('timezone')(e.target.value)}
                  >
                    <option value="">Not set</option>
                    {zones.map((z) => (
                      <option key={z} value={z}>
                        {z.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </SelectField>
                </div>
                <TextAreaField
                  label="About you"
                  hint={`${form.bio.length}/600 · A line or two on what you look after.`}
                  maxLength={600}
                  rows={3}
                  value={form.bio}
                  onChange={(e) => set('bio')(e.target.value)}
                />
                <div className="actions" style={{ justifyContent: 'flex-end' }}>
                  {dirty && <span className="muted small">You have unsaved changes</span>}
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!dirty || busyProfile}
                    onClick={() => void load()}
                  >
                    Discard
                  </Button>
                  <Button type="submit" loading={busyProfile} disabled={!dirty}>
                    Save profile
                  </Button>
                </div>
              </form>
            )}
          </Card>

          <Card>
            <div className="card-head">
              <div>
                <h2>Change password</h2>
                <p className="muted small">
                  Changing it ends every session, this one included, so you sign in again.
                </p>
              </div>
              <Icon name="key-round" />
            </div>
            <form onSubmit={changePassword} className="stack-form">
              {pwdError && <Alert tone="danger">{pwdError}</Alert>}
              <TextField
                label="Current password"
                type="password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
              <div className="form-grid">
                <div style={{ display: 'grid', gap: 6 }}>
                  <TextField
                    label="New password"
                    type="password"
                    required
                    minLength={12}
                    autoComplete="new-password"
                    hint="At least 12 characters."
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                  {newPassword && (
                    <div aria-live="polite" style={{ display: 'grid', gap: 4 }}>
                      <div className="strength" data-score={score} aria-hidden="true">
                        <span />
                        <span />
                        <span />
                        <span />
                      </div>
                      <span className="muted small">Strength: {STRENGTH[score]}</span>
                    </div>
                  )}
                </div>
                <TextField
                  label="Confirm new password"
                  type="password"
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  error={
                    confirmPassword && confirmPassword !== newPassword
                      ? 'Does not match the new password'
                      : undefined
                  }
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
              <div className="actions" style={{ justifyContent: 'flex-end' }}>
                <Button type="submit" loading={busyPwd}>
                  Update password
                </Button>
              </div>
            </form>
          </Card>
        </div>

        <div style={{ display: 'grid', gap: 'var(--s-5)' }}>
          <Card>
            <div className="card-head">
              <h2>Account</h2>
              <Icon name="shield-check" />
            </div>
            {!profile ? (
              <Skeleton lines={4} />
            ) : (
              <>
                <dl className="kv">
                  <dt>Role</dt>
                  <dd>{roleLabel(profile.role)}</dd>
                  <dt>Status</dt>
                  <dd>
                    <Badge tone={profile.status === 'active' ? 'success' : 'danger'}>
                      {humanize(profile.status)}
                    </Badge>
                  </dd>
                  <dt>Two-step sign-in</dt>
                  <dd>Authenticator app (required for staff)</dd>
                  <dt>Last sign-in</dt>
                  <dd>{when(profile.lastLoginAt)}</dd>
                  <dt>Member since</dt>
                  <dd>{when(profile.createdAt, false)}</dd>
                  {profile.timezone && (
                    <>
                      <dt>Time zone</dt>
                      <dd>{profile.timezone.replace(/_/g, ' ')}</dd>
                    </>
                  )}
                </dl>
                {profile.bio && (
                  <p className="small" style={{ margin: 0 }}>
                    {profile.bio}
                  </p>
                )}
                {profile.permissions && profile.permissions.length > 0 && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <span className="mini-title" style={{ margin: 0 }}>
                      What your role allows ({profile.permissions.length})
                    </span>
                    <div className="perm-chips">
                      {[...profile.permissions].sort().map((p) => (
                        <span key={p} className="perm-chip">
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </Card>

          <Card>
            <div className="card-head">
              <div>
                <h2>Where you are signed in</h2>
                <p className="muted small">
                  Sessions end after {idleWords(idleSeconds)} without activity.
                </p>
              </div>
            </div>
            {!profile ? (
              <Skeleton lines={3} />
            ) : profile.sessions.length === 0 ? (
              <p className="muted small">No other open sessions.</p>
            ) : (
              <ul className="session-list">
                {profile.sessions.slice(0, allSessions ? undefined : 4).map((s, i) => {
                  const d = device(s.userAgent);
                  return (
                    <li key={`${s.startedAt}-${i}`}>
                      <span className="list-icon" aria-hidden="true">
                        <Icon name={d.mobile ? 'smartphone' : 'monitor'} size="sm" />
                      </span>
                      <span className="list-body">
                        <strong>{d.label}</strong>
                        <span className="muted">
                          {s.ip ? `${s.ip} · ` : ''}signed in {when(s.startedAt)}
                        </span>
                        <span className="muted">Last active {ago(s.lastSeenAt)}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {profile && profile.sessions.length > 4 && (
              <Button small variant="ghost" onClick={() => setAllSessions((v) => !v)}>
                {allSessions ? 'Show fewer' : `Show all ${profile.sessions.length} sessions`}
              </Button>
            )}
            <Button variant="secondary" onClick={() => setConfirmEndAll(true)}>
              <Icon name="log-out" size="sm" />
              Sign out of every device
            </Button>
          </Card>

          <Card>
            <div className="card-head">
              <h2>Your recent activity</h2>
              <Icon name="history" />
            </div>
            {!profile ? (
              <Skeleton lines={4} />
            ) : profile.activity.length === 0 ? (
              <EmptyState icon="activity" title="Nothing recorded yet" />
            ) : (
              <ul className="activity-list">
                {profile.activity.slice(0, allActivity ? undefined : 6).map((a, i) => (
                  <li key={`${a.at}-${i}`}>
                    <span className="list-icon" aria-hidden="true">
                      <Icon name={ACTIVITY_ICON[a.action] ?? 'activity'} size="sm" />
                    </span>
                    <span className="list-body">
                      <span>{a.summary}</span>
                      <span className="muted">
                        {when(a.at)}
                        {a.ip ? ` · ${a.ip}` : ''}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {profile && profile.activity.length > 6 && (
              <Button small variant="ghost" onClick={() => setAllActivity((v) => !v)}>
                {allActivity ? 'Show fewer' : 'Show more'}
              </Button>
            )}
          </Card>
        </div>
      </div>

      <Modal
        open={confirmEndAll}
        onClose={() => setConfirmEndAll(false)}
        title="Sign out of every device?"
        sub="Every open session ends, this one included. You will need your password and authenticator code to sign in again."
      >
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={() => setConfirmEndAll(false)}>
            Cancel
          </Button>
          <Button variant="danger" loading={busyEndAll} onClick={() => void endAllSessions()}>
            Sign out everywhere
          </Button>
        </div>
      </Modal>
    </>
  );
}
