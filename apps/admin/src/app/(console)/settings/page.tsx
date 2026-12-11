'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  formatNaira,
  Icon,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  RowActions,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { SectionTabs } from '@/components/console';
import { act, ApiError, get } from '@/lib/api';
import { useSession } from '@/lib/session';

interface PlatformSettings {
  platform_name: string;
  support_email: string;
  default_trial_days: number;
  default_grace_days: number;
  default_partner_share_bps: number;
  maintenance_mode: boolean;
}

interface StaffRow {
  id: string;
  email: string;
  name: string;
  /** a role key from the Permissions page (the four built in, or one staff made) */
  role: string;
  status: 'active' | 'disabled' | 'invited';
  last_login_at: string | null;
  invite_expires_at: string | null;
}

/** a staff role as the Permissions page keeps it */
interface RoleRow {
  key: string;
  name: string;
  description: string | null;
  is_active: boolean;
}

/** What the API says after inviting someone or sending them a new link. */
interface InviteResult {
  email: string;
  inviteExpiresAt: string;
  inviteSent: boolean;
  /** Only when the e-mail could not be sent, so the link can be passed on another way. */
  inviteUrl?: string;
}

const whenExpires = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });

interface NisabRow {
  id: string;
  standard: 'gold' | 'silver';
  weight_grams: string;
  price_per_gram_kobo: string;
  nisab_kobo: string;
  effective_date: string;
  source_note: string;
}

export default function AdminSettingsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'platform' | 'staff' | 'nisab'>('platform');
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [staffRows, setStaffRows] = useState<StaffRow[] | null>(null);
  const [nisabRows, setNisabRows] = useState<NisabRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Settings form
  const [platformName, setPlatformName] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [trialDays, setTrialDays] = useState('14');
  const [graceDays, setGraceDays] = useState('7');
  const [maintenanceMode, setMaintenanceMode] = useState(false);

  // Invite staff modal, and what happened to the invitation
  const [staffOpen, setStaffOpen] = useState(false);
  const [sName, setSName] = useState('');
  const [sEmail, setSEmail] = useState('');
  const [sRole, setSRole] = useState('support');
  const [roles, setRoles] = useState<RoleRow[]>([]);
  // changing a staff member's role
  const [roleTarget, setRoleTarget] = useState<StaffRow | null>(null);
  const [newRole, setNewRole] = useState('');
  const [invite, setInvite] = useState<InviteResult | null>(null);
  // someone already set up, about to have their sign-in reset by a new link
  const [resetting, setResetting] = useState<StaffRow | null>(null);
  const { state: session } = useSession();
  const myId = session.status === 'ready' ? session.staff.id : null;

  // Nisab form
  const [nStd, setNStd] = useState<'gold' | 'silver'>('gold');
  const [nPrice, setNPrice] = useState('110000');
  const [nDate, setNDate] = useState(new Date().toISOString().slice(0, 10));
  const [nNote, setNNote] = useState('Updated spot benchmark');

  const load = useCallback(async () => {
    try {
      const [cfg, st, ni, rl] = await Promise.all([
        get<PlatformSettings>('/admin/settings'),
        get<{ staff: StaffRow[] }>('/admin/staff'),
        get<{ rates: NisabRow[] }>('/admin/nisab'),
        // every role on the Permissions page, the built-in four and any staff made
        get<{ roles: RoleRow[] }>('/admin/roles'),
      ]);
      setRoles(rl.roles);
      setSettings(cfg);
      setPlatformName(cfg.platform_name);
      setSupportEmail(cfg.support_email);
      setTrialDays(String(cfg.default_trial_days));
      setGraceDays(String(cfg.default_grace_days));
      setMaintenanceMode(cfg.maintenance_mode);
      setStaffRows(st.staff);
      setNisabRows(ni.rates);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Only Super Admins can manage platform settings and staff accounts.'
          : (e as Error).message,
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('PATCH', '/admin/settings', {
        platformName: platformName.trim(),
        supportEmail: supportEmail.trim(),
        defaultTrialDays: Number(trialDays),
        defaultGraceDays: Number(graceDays),
        maintenanceMode,
      });
      toast('Platform settings saved', 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function createStaff(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await act<InviteResult>('POST', '/admin/staff', {
        name: sName.trim(),
        email: sEmail.trim(),
        role: sRole,
      });
      showInvite(res);
      setStaffOpen(false);
      setSName('');
      setSEmail('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  function showInvite(r: InviteResult) {
    if (r.inviteSent)
      toast(
        `Invitation sent to ${r.email}. The link works once, until ${whenExpires(r.inviteExpiresAt)}.`,
        'success',
      );
    else setInvite(r);
  }

  async function resendInvite(row: StaffRow) {
    setBusy(true);
    try {
      const res = await act<Omit<InviteResult, 'email'>>(
        'POST',
        `/admin/staff/${row.id}/resend-invite`,
      );
      showInvite({ ...res, email: row.email });
      setResetting(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  const roleName = (key: string) => roles.find((r) => r.key === key)?.name ?? key;
  const activeRoles = roles.filter((r) => r.is_active);

  async function changeRole(e: FormEvent) {
    e.preventDefault();
    if (!roleTarget || newRole === roleTarget.role) return setRoleTarget(null);
    setBusy(true);
    try {
      await act('PATCH', `/admin/staff/${roleTarget.id}`, { role: newRole });
      toast(
        `${roleTarget.name} is now ${roleName(newRole)}. It applies from their next action.`,
        'success',
      );
      setRoleTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function toggleStaff(row: StaffRow) {
    setBusy(true);
    try {
      await act('PATCH', `/admin/staff/${row.id}`, {
        // an invited person is switched off (cancelling the link); only a disabled account is switched back on
        status: row.status === 'disabled' ? 'active' : 'disabled',
      });
      toast(`Updated ${row.email}`, 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function publishNisab(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const kobo = parseNairaToKobo(nPrice) ?? 0n;
      await act('POST', '/admin/nisab', {
        standard: nStd,
        pricePerGramKobo: Number(kobo),
        effectiveDate: nDate,
        sourceNote: nNote.trim(),
      });
      toast(`Published new ${nStd} Nisab benchmark`, 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Settings, Staff & Nisab"
        sub="Platform defaults, two-factor authenticated admin staff accounts, and global Gold/Silver Zakah Nisab benchmarks."
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <SectionTabs
        label="Settings sections"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'platform', label: 'Platform defaults', icon: 'settings' },
          { key: 'staff', label: 'Staff & roles', icon: 'user-cog', count: staffRows?.length },
          { key: 'nisab', label: 'Zakah nisab benchmarks', icon: 'scale' },
        ]}
      />

      {tab === 'platform' && (
        <Card title="Global Platform Defaults">
          {!settings ? (
            <Skeleton lines={5} />
          ) : (
            <form onSubmit={saveSettings} className="stack-form" style={{ maxWidth: 680 }}>
              <TextField
                label="Platform display name"
                value={platformName}
                onChange={(e) => setPlatformName(e.target.value)}
                required
              />
              <TextField
                label="Support email"
                type="email"
                value={supportEmail}
                onChange={(e) => setSupportEmail(e.target.value)}
                required
              />
              <div className="form-grid">
                <TextField
                  label="Default trial days"
                  type="number"
                  min={0}
                  hint="New businesses start with this trial"
                  value={trialDays}
                  onChange={(e) => setTrialDays(e.target.value)}
                />
                <TextField
                  label="Grace days"
                  type="number"
                  min={0}
                  hint="Days allowed after a missed payment"
                  value={graceDays}
                  onChange={(e) => setGraceDays(e.target.value)}
                />
              </div>
              {/* partner pay is the Commission Rates versions; the old single "partner share" here set nothing */}
              <p className="small muted" style={{ margin: 0 }}>
                Partner commission is set by rate version in{' '}
                <Link className="link" href="/partners?tab=rates">
                  Partners, Commission Rates
                </Link>
                .
              </p>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={maintenanceMode}
                  onChange={(e) => setMaintenanceMode(e.target.checked)}
                />
                <span>
                  Show the maintenance banner
                  <span className="cell-sub">
                    Every business sees a notice that work is under way.
                  </span>
                </span>
              </label>
              <div className="actions" style={{ justifyContent: 'flex-end' }}>
                <Button type="submit" loading={busy}>
                  Save defaults
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}

      {tab === 'staff' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Platform Staff Accounts</h2>
              <p className="small muted">Every staff member uses mandatory TOTP 2FA.</p>
            </div>
            <Button onClick={() => setStaffOpen(true)}>Add staff member</Button>
          </div>

          {!staffRows ? (
            <Skeleton lines={4} />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Staff</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Last sign-in</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {staffRows.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.name}</strong>
                        <div className="small muted">{s.email}</div>
                      </td>
                      <td>
                        <Badge tone="info">{roleName(s.role)}</Badge>
                      </td>
                      <td>
                        {s.status === 'invited' ? (
                          <>
                            <Badge tone="warning">Invited</Badge>
                            {s.invite_expires_at && (
                              <div className="small muted">
                                {new Date(s.invite_expires_at) > new Date()
                                  ? `link works until ${whenExpires(s.invite_expires_at)}`
                                  : 'link has expired'}
                              </div>
                            )}
                          </>
                        ) : (
                          <StatusBadge status={s.status} />
                        )}
                      </td>
                      <td className="small">{s.last_login_at?.slice(0, 10) ?? 'Never'}</td>
                      <td className="num-col">
                        <RowActions
                          title={s.name}
                          sub={s.email}
                          actions={[
                            {
                              label: 'Change role',
                              icon: 'user-cog',
                              // nobody changes their own role (the server refuses it too)
                              hidden: s.id === myId,
                              onSelect: () => {
                                setRoleTarget(s);
                                setNewRole(s.role);
                              },
                            },
                            {
                              label: 'Resend invitation',
                              icon: 'send',
                              hidden: s.id === myId,
                              onSelect: () =>
                                s.status === 'invited' ? resendInvite(s) : setResetting(s),
                            },
                            {
                              label:
                                s.status === 'invited'
                                  ? 'Cancel invitation'
                                  : s.status === 'active'
                                    ? 'Disable'
                                    : 'Enable',
                              danger: s.status !== 'disabled',
                              onSelect: () => toggleStaff(s),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'nisab' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title="Publish New Nisab Rate (85g Gold / 595g Silver)">
            <form onSubmit={publishNisab} className="form-row">
              <SelectField
                label="Standard"
                value={nStd}
                onChange={(e) => setNStd(e.target.value as 'gold' | 'silver')}
              >
                <option value="gold">Gold (85g)</option>
                <option value="silver">Silver (595g)</option>
              </SelectField>
              <MoneyField
                label="Price per gram"
                value={nPrice}
                onChange={(e) => setNPrice(e.target.value)}
              />
              <TextField
                label="Effective date"
                type="date"
                value={nDate}
                onChange={(e) => setNDate(e.target.value)}
                required
              />
              <TextField
                label="Source note"
                value={nNote}
                onChange={(e) => setNNote(e.target.value)}
                required
              />
              <Button type="submit" loading={busy}>
                Publish benchmark
              </Button>
            </form>
          </Card>

          <Card title="Historical Nisab Benchmarks">
            {!nisabRows ? (
              <Skeleton lines={4} />
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Standard</th>
                      <th className="num-col">Weight</th>
                      <th className="num-col">Price / gram</th>
                      <th className="num-col">Total Nisab</th>
                      <th>Effective</th>
                      <th>Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {nisabRows.map((n) => (
                      <tr key={n.id}>
                        <td>
                          <Badge tone={n.standard === 'gold' ? 'warning' : 'neutral'}>
                            {n.standard}
                          </Badge>
                        </td>
                        <td className="num num-col">{n.weight_grams}g</td>
                        <td className="num num-col">{formatNaira(n.price_per_gram_kobo)}</td>
                        <td className="num num-col">
                          <strong>{formatNaira(n.nisab_kobo)}</strong>
                        </td>
                        <td className="num">{n.effective_date}</td>
                        <td className="small muted">{n.source_note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      <Modal
        open={staffOpen}
        title="Invite platform staff member"
        onClose={() => setStaffOpen(false)}
      >
        <form onSubmit={createStaff} className="stack-form">
          <TextField
            label="Full name"
            value={sName}
            onChange={(e) => setSName(e.target.value)}
            required
          />
          <p className="small muted">
            They get an e-mail with a link to choose their own password and set up two-step sign-in
            by scanning a QR code with an authenticator app. You never see their password.
          </p>
          <TextField
            label="Work email"
            type="email"
            value={sEmail}
            onChange={(e) => setSEmail(e.target.value)}
            required
          />
          <SelectField
            label="Role"
            value={sRole}
            onChange={(e) => setSRole(e.target.value)}
            hint={roles.find((r) => r.key === sRole)?.description ?? undefined}
          >
            {activeRoles.map((r) => (
              <option key={r.key} value={r.key}>
                {r.name}
              </option>
            ))}
          </SelectField>
          <p className="small muted" style={{ margin: 0 }}>
            Roles and what each may do are set on the{' '}
            <Link className="link" href="/permissions">
              Permissions
            </Link>{' '}
            page.
          </p>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setStaffOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              <Icon name="send" size="sm" /> Send invitation
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(roleTarget)}
        title={`Change ${roleTarget?.name ?? ''}'s role`}
        onClose={() => setRoleTarget(null)}
      >
        {roleTarget && (
          <form onSubmit={changeRole} className="stack-form">
            <p className="small muted" style={{ margin: 0 }}>
              Now: <strong>{roleName(roleTarget.role)}</strong>. What they may do follows the new
              role from their next action. The change is recorded in the audit log.
            </p>
            <SelectField
              label="New role"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value)}
              hint={roles.find((r) => r.key === newRole)?.description ?? undefined}
            >
              {activeRoles.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.name}
                </option>
              ))}
            </SelectField>
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button variant="secondary" type="button" onClick={() => setRoleTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy} disabled={newRole === roleTarget.role}>
                Change role
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(resetting)}
        title={`Send ${resetting?.name ?? ''} a new set-up link?`}
        onClose={() => setResetting(null)}
      >
        {resetting && (
          <div className="stack-form">
            <Alert tone="warning">
              {resetting.name} already has a password and authenticator. Sending a new link clears
              both and signs them out straight away. They then choose a new password and scan a new
              QR code from the e-mail. Use this when they joined before invitations, or have lost
              their phone or password.
            </Alert>
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button variant="secondary" onClick={() => setResetting(null)} disabled={busy}>
                Cancel
              </Button>
              <Button variant="danger" loading={busy} onClick={() => resendInvite(resetting)}>
                <Icon name="send" size="sm" /> Reset and send link
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(invite)}
        title="Invitation created, but not e-mailed"
        onClose={() => setInvite(null)}
      >
        {invite && (
          <div className="stack-form">
            <p>
              The e-mail to {invite.email} could not be sent. Pass them this link yourself,
              privately. It works once, until {whenExpires(invite.inviteExpiresAt)}.
            </p>
            <div className="small" style={{ wordBreak: 'break-all' }}>
              <code>{invite.inviteUrl}</code>
            </div>
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              {invite.inviteUrl && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(invite.inviteUrl!)
                      .then(() => toast('Link copied', 'success'))
                  }
                >
                  <Icon name="copy" size="sm" /> Copy link
                </Button>
              )}
              <Button onClick={() => setInvite(null)}>Done</Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
