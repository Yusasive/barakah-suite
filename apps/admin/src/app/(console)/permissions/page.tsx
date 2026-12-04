'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  Modal,
  PageHead,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, ApiError, get } from '@/lib/api';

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

  function togglePerm(list: string[], setList: (next: string[]) => void, perm: string) {
    setList(list.includes(perm) ? list.filter((p) => p !== perm) : [...list, perm]);
  }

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
        actions={<Button onClick={() => setCreateOpen(true)}>Create role</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && <Skeleton lines={6} />}

      {!loading && (
        <Card>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Key</th>
                  <th>Staff</th>
                  <th>Permissions</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {roles.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <strong>{r.name}</strong>
                      {r.description && <div className="small muted">{r.description}</div>}
                    </td>
                    <td>
                      <code>{r.key}</code>
                    </td>
                    <td className="num">{r.staff_count}</td>
                    <td>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, maxWidth: 420 }}>
                        {r.permissions.map((p) => (
                          <Badge key={p} tone="neutral">
                            {p}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td>
                      <Badge tone={r.is_active ? 'success' : 'warning'}>
                        {r.is_active ? 'Active' : 'Disabled'}
                      </Badge>
                      {r.is_system && (
                        <span style={{ marginInlineStart: 6 }}>
                          <Badge tone="info">System</Badge>
                        </span>
                      )}
                    </td>
                    <td>
                      <div className="actions">
                        <Button small variant="secondary" onClick={() => openEdit(r)}>
                          Edit
                        </Button>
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
                        {!r.is_system && (
                          <Button
                            small
                            variant="danger"
                            loading={busyKey === r.key}
                            onClick={() => void deleteRole(r)}
                          >
                            Delete
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create admin role">
        <form onSubmit={submitCreate} style={{ display: 'grid', gap: 12 }}>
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
          <div>
            <p className="small muted" style={{ marginBottom: 6 }}>
              Permissions
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              {allPerms.map((p) => (
                <label
                  key={p}
                  style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}
                >
                  <input
                    type="checkbox"
                    checked={newPerms.includes(p)}
                    onChange={() => togglePerm(newPerms, setNewPerms, p)}
                  />
                  <code>{p}</code>
                </label>
              ))}
            </div>
          </div>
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
      >
        <form onSubmit={submitEdit} style={{ display: 'grid', gap: 12 }}>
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
          {editTarget?.key !== 'super_admin' && (
            <div>
              <p className="small muted" style={{ marginBottom: 6 }}>
                Permissions
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                {allPerms.map((p) => (
                  <label
                    key={p}
                    style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}
                  >
                    <input
                      type="checkbox"
                      checked={editPerms.includes(p)}
                      onChange={() => togglePerm(editPerms, setEditPerms, p)}
                    />
                    <code>{p}</code>
                  </label>
                ))}
              </div>
            </div>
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
    </>
  );
}
