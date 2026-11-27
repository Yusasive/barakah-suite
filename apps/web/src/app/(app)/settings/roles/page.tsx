'use client';
import {
  Alert,
  Badge,
  Button,
  Icon,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { RoleRow } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function RolesPage() {
  const { can } = useSession();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<{ roles: RoleRow[] }>('/org/roles', undefined, {
    enabled: can('org:role:read'),
  });
  const [creating, setCreating] = useState<{ from: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<RoleRow | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const s = useSubmit();
  const del = useSubmit();
  if (!can('org:role:read'))
    return <Alert tone="warning">You do not have permission to see roles. Ask the owner.</Alert>;

  const open = (from = '', suggested = '') => {
    setName(suggested);
    setDescription('');
    setCopyFrom(from);
    setCreating({ from, name: suggested });
  };
  const create = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const r = await api<{ id: string }>('/org/roles', {
        method: 'POST',
        body: {
          name: name.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(copyFrom ? { copyFromRoleId: copyFrom } : { permissions: [] }),
        },
      });
      await qc.invalidateQueries();
      setCreating(null);
      toast('Role created. Now choose what it can do.');
      router.push(`/settings/roles/${r.id}`);
    });
  };
  const roles = q.data?.roles ?? [];
  const custom = roles.filter((r) => !r.isSystem).length;
  const canDelete = can('org:role:delete');

  return (
    <>
      <PageHead
        title="Roles"
        sub="What each kind of person can see and do."
        actions={can('org:role:create') && <Button onClick={() => open()}>New role</Button>}
      />
      {q.data && (
        <div className="stats">
          <Stat
            label="Roles"
            icon="shield-check"
            value={roles.length}
            hint="Built in and your own"
          />
          <Stat
            label="Your own roles"
            icon="user-cog"
            chip="gold"
            value={custom}
            hint={custom === 0 ? 'Make one for a job of your own' : 'Made by your business'}
          />
          <Stat
            label="People assigned"
            icon="users"
            chip="blue"
            value={roles.reduce((n, r) => n + r.memberCount, 0)}
            hint="Across every role"
          />
        </div>
      )}

      <Modal
        open={creating !== null}
        onClose={() => setCreating(null)}
        title="New role"
        wide
        error={s.message}
      >
        {creating && (
          <form onSubmit={create} noValidate>
            {s.message && <Alert tone="danger">{s.message}</Alert>}
            <div className="form-grid">
              <TextField
                label="Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <SelectField
                label="Start from"
                value={copyFrom}
                onChange={(e) => setCopyFrom(e.target.value)}
                hint="Copying an existing role saves time. You can change everything afterwards."
              >
                <option value="">Nothing (an empty role)</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </SelectField>
            </div>
            <TextAreaField
              label="Description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={300}
              hint="Optional: who this role is for."
            />
            <div className="modal-actions">
              <Button allowReadOnly type="button" variant="ghost" onClick={() => setCreating(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={s.pending} disabled={name.trim().length < 2}>
                Create role
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'role'}?`}
        error={s.message}
      >
        {deleting && (
          <>
            {del.message && <Alert tone="danger">{del.message}</Alert>}
            <p className="muted">
              The role is removed for good. People are never deleted with it: a role that still has
              people assigned cannot be deleted until they are moved to another role.
            </p>
            <div className="modal-actions">
              <Button allowReadOnly variant="ghost" onClick={() => setDeleting(null)}>
                Keep it
              </Button>
              <Button
                variant="danger"
                loading={del.pending}
                onClick={() =>
                  void del.run(async () => {
                    await api(`/org/roles/${deleting.id}`, { method: 'DELETE' });
                    await qc.invalidateQueries();
                    setDeleting(null);
                    toast('Role deleted');
                  })
                }
              >
                Delete role
              </Button>
            </div>
          </>
        )}
      </Modal>

      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : (
        <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Roles">
          <table className="table">
            <caption className="visually-hidden">Roles</caption>
            <thead>
              <tr>
                <th>Role</th>
                <th>Permissions</th>
                <th>People</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id}>
                  <td>
                    <span className="role-name">
                      <Link className="link" href={`/settings/roles/${r.id}`}>
                        {r.name}
                      </Link>
                      {r.isSystem && <Badge>Built in</Badge>}
                      {r.description && <span className="muted small">{r.description}</span>}
                    </span>
                  </td>
                  <td>
                    {r.key === 'owner'
                      ? 'All permissions'
                      : `${r.permissionCount} ${r.permissionCount === 1 ? 'permission' : 'permissions'}`}
                  </td>
                  <td>
                    {r.memberCount} {r.memberCount === 1 ? 'person' : 'people'}
                  </td>
                  <td className="row-actions">
                    <Link className="btn btn-secondary btn-sm" href={`/settings/roles/${r.id}`}>
                      {r.isSystem || !can('org:role:edit') ? 'View' : 'Edit'}
                    </Link>
                    {can('org:role:create') && (
                      <Button
                        small
                        variant="ghost"
                        onClick={() => open(r.id, `Copy of ${r.name}`.slice(0, 80))}
                      >
                        <Icon name="plus" size="sm" /> Copy
                      </Button>
                    )}
                    {canDelete && !r.isSystem && (
                      <Button
                        small
                        variant="ghost"
                        disabled={r.memberCount > 0}
                        title={
                          r.memberCount > 0 ? 'Move its people to another role first' : undefined
                        }
                        onClick={() => setDeleting(r)}
                      >
                        Delete
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
