'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  PageHead,
  SelectField,
  Skeleton,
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
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const s = useSubmit();
  if (!can('org:role:read'))
    return <Alert tone="warning">You do not have permission to see roles. Ask the owner.</Alert>;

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
      toast('Role created. Now choose what it can do.');
      router.push(`/settings/roles/${r.id}`);
    });
  };

  return (
    <>
      <PageHead
        title="Roles"
        sub="What each kind of person can see and do."
        actions={
          can('org:role:create') && (
            <Button onClick={() => setAdding((a) => !a)}>{adding ? 'Close' : 'New role'}</Button>
          )
        }
      />
      {adding && (
        <Card title="New role">
          {s.message && <Alert tone="danger">{s.message}</Alert>}
          <form onSubmit={create} noValidate>
            <div className="form-grid">
              <TextField
                label="Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <TextField
                label="Description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <SelectField
                label="Start from"
                value={copyFrom}
                onChange={(e) => setCopyFrom(e.target.value)}
                hint="Copying an existing role saves time. You can change everything afterwards."
              >
                <option value="">Nothing (an empty role)</option>
                {q.data?.roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </SelectField>
            </div>
            <Button type="submit" loading={s.pending} disabled={name.trim().length < 2}>
              Create role
            </Button>
          </form>
        </Card>
      )}
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Roles">
          <table className="table">
            <caption className="visually-hidden">Roles</caption>
            <thead>
              <tr>
                <th>Role</th>
                <th>Permissions</th>
                <th>People</th>
              </tr>
            </thead>
            <tbody>
              {q.data.roles.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link className="link" href={`/settings/roles/${r.id}`}>
                      {r.name}
                    </Link>
                    {r.isSystem && <Badge>Built in</Badge>}
                    {r.description && (
                      <>
                        <br />
                        <span className="muted small">{r.description}</span>
                      </>
                    )}
                  </td>
                  <td>{r.permissionCount}</td>
                  <td>{r.memberCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
