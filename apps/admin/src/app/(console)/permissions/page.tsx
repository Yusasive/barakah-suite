'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { humanize } from '@/components/console';
import { act, ApiError, get } from '@/lib/api';

const AREA_ICON: Record<string, string> = {
  companies: 'building-2',
  subscriptions: 'credit-card',
  support: 'life-buoy',
  notes: 'file-text',
  bulk: 'mail',
  approvals: 'check-check',
  kyc: 'shield-check',
  vendors: 'store',
  partners: 'handshake',
  agents: 'handshake',
  funding: 'hand-coins',
  plans: 'credit-card',
  finance: 'landmark',
  broadcasts: 'bell',
  settings: 'settings',
};
const areaOf = (perm: string) => perm.split(':')[0] ?? perm;

/** Permissions grouped by area (the part before the colon), each group with a select-all switch. */
function PermissionPicker({
  all,
  value,
  onChange,
}: {
  all: string[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const groups = new Map<string, string[]>();
  for (const p of [...all].sort()) groups.set(areaOf(p), [...(groups.get(areaOf(p)) ?? []), p]);
  return (
    <fieldset className="perm-picker">
      <legend>
        Permissions{' '}
        <span className="muted small">
          ({value.length} of {all.length} chosen)
        </span>
      </legend>
      <div className="perm-groups">
        {[...groups].map(([area, perms]) => {
          const on = perms.filter((p) => value.includes(p)).length;
          return (
            <div key={area} className="perm-group">
              <label className="check-row perm-group-head">
                <input
                  type="checkbox"
                  checked={on === perms.length}
                  ref={(el) => {
                    if (el) el.indeterminate = on > 0 && on < perms.length;
                  }}
                  onChange={() =>
                    onChange(
                      on === perms.length
                        ? value.filter((p) => !perms.includes(p))
                        : [...new Set([...value, ...perms])],
                    )
                  }
                />
                <Icon name={AREA_ICON[area] ?? 'key-round'} size="sm" />
                <strong>{humanize(area)}</strong>
                <span className="muted small">
                  {on}/{perms.length}
                </span>
              </label>
              {perms.map((p) => (
                <label key={p} className="check-row perm-item">
                  <input
                    type="checkbox"
                    checked={value.includes(p)}
                    onChange={() =>
                      onChange(value.includes(p) ? value.filter((x) => x !== p) : [...value, p])
                    }
                  />
                  <span>{humanize(p.split(':')[1] ?? p)}</span>
                  <span className="perm-chip">{p}</span>
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

interface RoleRow {
  key: string;
  name: string;
  description: string | null;
  permissions: string[];
  is_system: boolean;
  is_active: boolean;
  staff_count: number;
}

export default function AdminPermissionsPage() {
  const toast = useToast();
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [allPerms, setAllPerms] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPerms, setNewPerms] = useState<string[]>([]);

  const [editTarget, setEditTarget] = useState<RoleRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editPerms, setEditPerms] = useState<string[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<RoleRow | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await get<{ roles: RoleRow[]; allPermissions: string[] }>('/admin/roles');
      setRoles(res.roles);
      setAllPerms(res.allPermissions);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load roles');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitCreate(e: FormEvent) {
    e.preventDefault();
    setBusyKey('create');
    try {
      await act('POST', '/admin/roles', {
        key: newKey.trim().toLowerCase(),
        name: newName.trim(),
        description: newDesc.trim() || undefined,
        permissions: newPerms,
      });
      toast('Role created', 'success');
      setCreateOpen(false);
      setNewKey('');
      setNewName('');
      setNewDesc('');
      setNewPerms([]);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyKey(null);
    }
  }

  function openEdit(r: RoleRow) {
    setEditTarget(r);
    setEditName(r.name);
    setEditDesc(r.description ?? '');
    setEditPerms(r.permissions ?? []);
  }

  async function submitEdit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setBusyKey(editTarget.key);
    try {
      await act('PATCH', `/admin/roles/${editTarget.key}`, {
        name: editName.trim(),
        description: editDesc.trim() || null,
        permissions: editTarget.key === 'super_admin' ? undefined : editPerms,
      });
      toast(`Updated role "${editTarget.name}"`, 'success');
      setEditTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyKey(null);
    }
  }

  async function toggleActive(r: RoleRow) {
    setBusyKey(r.key);
    try {
      await act('PATCH', `/admin/roles/${r.key}`, { isActive: !r.is_active });
      toast(`Role ${r.is_active ? 'disabled' : 'enabled'}`, 'info');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyKey(null);
    }
  }

  async function deleteRole(r: RoleRow) {
    setBusyKey(r.key);
    try {
      await act('DELETE', `/admin/roles/${r.key}`);
      toast(`Deleted role "${r.name}"`, 'info');
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <>
      <PageHead
        title="Platform Roles & Permissions"
        sub="Dynamic admin role matrix across all platform capabilities. Built-in super admin access stays protected."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size="sm" />
            Create role
          </Button>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && (
        <Card>
          <Skeleton lines={6} />
        </Card>
      )}

      {!loading && roles.length === 0 && !error && (
        <Card>
          <EmptyState icon="shield-check" title="No roles yet" />
        </Card>
      )}

      {!loading && roles.length > 0 && (
        <div className="role-grid">
          {roles.map((r) => {
            const open = expanded[r.key] ?? false;
            const perms = [...r.permissions].sort();
            return (
              <Card key={r.key} className={`role-card${r.is_active ? '' : ' retired'}`}>
                <div className="plan-card-head">
                  <div style={{ display: 'grid', gap: 4, minInlineSize: 0 }}>
                    <h3>{r.name}</h3>
                    <span className="mono muted">{r.key}</span>
                  </div>
                  <div className="role-meta">
                    {r.is_system && <Badge tone="info">System</Badge>}
                    <Badge tone={r.is_active ? 'success' : 'warning'}>
                      {r.is_active ? 'Active' : 'Disabled'}
                    </Badge>
                  </div>
                </div>
                {r.description && (
                  <p className="small muted" style={{ margin: 0 }}>
                    {r.description}
                  </p>
                )}
                <div className="plan-facts">
                  <span>
                    <Icon name="users" size="sm" /> {r.staff_count} staff
                  </span>
                  <span>
                    <Icon name="key-round" size="sm" /> {perms.length} permission
                    {perms.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="perm-chips">
                  {(open ? perms : perms.slice(0, 8)).map((p) => (
                    <span key={p} className="perm-chip">
                      {p}
                    </span>
                  ))}
                  {perms.length > 8 && (
                    <button
                      type="button"
                      className="link-btn"
                      aria-expanded={open}
                      onClick={() => setExpanded((x) => ({ ...x, [r.key]: !open }))}
                    >
                      {open ? 'Show fewer' : `+${perms.length - 8} more`}
                    </button>
                  )}
                </div>
                <div className="plan-card-foot">
                  {!r.is_system && (
                    <Button
                      small
                      variant="danger"
                      disabled={busyKey === r.key}
                      onClick={() => setDeleteTarget(r)}
                    >
                      <Icon name="trash-2" size="sm" />
                      Delete
                    </Button>
                  )}
                  {r.key !== 'super_admin' && (
                    <Button
                      small
                      variant="secondary"
                      loading={busyKey === r.key}
                      onClick={() => void toggleActive(r)}
                    >
                      {r.is_active ? 'Disable' : 'Enable'}
                    </Button>
                  )}
                  <Button small variant="secondary" onClick={() => openEdit(r)}>
                    <Icon name="pencil" size="sm" />
                    Edit
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create admin role" wide>
        <form onSubmit={submitCreate} className="stack-form">
          <TextField
            label="Role key (lowercase letters, digits, underscores)"
            required
            placeholder="e.g. compliance_auditor"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
          />
          <TextField
            label="Display name"
            required
            placeholder="Compliance Auditor"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <TextField
            label="Description"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
          />
          <PermissionPicker all={allPerms} value={newPerms} onChange={setNewPerms} />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyKey === 'create'}>
              Create role
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={`Edit role · ${editTarget?.name ?? ''}`}
        wide
      >
        <form onSubmit={submitEdit} className="stack-form">
          <TextField
            label="Display name"
            required
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
          />
          <TextField
            label="Description"
            value={editDesc}
            onChange={(e) => setEditDesc(e.target.value)}
          />
          {editTarget?.key === 'super_admin' ? (
            <Alert tone="info">Super admin always holds every permission.</Alert>
          ) : (
            <PermissionPicker all={allPerms} value={editPerms} onChange={setEditPerms} />
          )}
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyKey === editTarget?.key}>
              Save role
            </Button>
          </div>
        </form>
      </Modal>
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={`Delete the ${deleteTarget?.name ?? ''} role?`}
        sub="This cannot be undone. Staff who hold this role must be moved to another role first."
      >
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={busyKey === deleteTarget?.key}
            onClick={() => deleteTarget && void deleteRole(deleteTarget)}
          >
            Delete role
          </Button>
        </div>
      </Modal>
    </>
  );
}
