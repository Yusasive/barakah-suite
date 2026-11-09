'use client';
import { Alert, Badge, Button, Card, PageHead, Skeleton, TextField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { expandGrants, groupPermissions } from '@/lib/permissions';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { RoleDetail } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function RolePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can, state } = useSession();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const role = useApi<RoleDetail>(`/org/roles/${id}`);
  const catalogue = useApi<{ permissions: string[] }>('/org/permissions');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState(false);
  const save = useSubmit();
  const remove = useSubmit();
  const groups = useMemo(
    () => groupPermissions(catalogue.data?.permissions ?? []),
    [catalogue.data],
  );

  useEffect(() => {
    if (role.data && !loaded) {
      setName(role.data.name);
      setDescription(role.data.description ?? '');
      setPicked(expandGrants(role.data.permissions));
      setLoaded(true);
    }
  }, [role.data, loaded]);

  if (state.status !== 'ready') return null;
  if (role.isPending || catalogue.isPending) return <Skeleton lines={6} />;
  if (role.isError) return <Alert tone="danger">{role.error.message}</Alert>;
  const r = role.data;
  const editable = !r.isSystem && can('org:role:edit');
  const mine = new Set(state.access?.permissions ?? []);
  const owner = r.permissions.includes('*:*:*');

  const toggle = (p: string) =>
    setPicked((s) => {
      const n = new Set(s);
      n.has(p) ? n.delete(p) : n.add(p);
      return n;
    });
  const doSave = () =>
    void save.run(async () => {
      await api(`/org/roles/${id}`, {
        method: 'PATCH',
        body: {
          name: name.trim(),
          description: description.trim() || null,
          permissions: [...picked].sort(),
        },
      });
      await qc.invalidateQueries();
      toast('Role saved');
    });

  return (
    <>
      <PageHead
        title={r.name}
        sub={
          r.isSystem
            ? 'A built-in role. It cannot be changed; copy it to make your own.'
            : (r.description ?? undefined)
        }
        actions={
          <Link className="btn btn-ghost" href="/settings/roles">
            All roles
          </Link>
        }
      />
      {save.message && <Alert tone="danger">{save.message}</Alert>}
      {owner ? (
        <Card>
          <p style={{ margin: 0 }}>
            The Owner holds <strong>every permission</strong>, including ones added later.
          </p>
        </Card>
      ) : (
        <>
          {editable && (
            <Card>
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
              </div>
              <p className="muted small" style={{ marginBottom: 0 }}>
                You can only give what you hold yourself, so permissions you do not have are greyed
                out.
              </p>
            </Card>
          )}
          {groups.map((g) => (
            <Card key={g.module} title={g.module}>
              <div
                className="table-wrap"
                tabIndex={0}
                role="region"
                aria-label={`${g.module} permissions`}
              >
                <table className="table">
                  <caption className="visually-hidden">{g.module} permissions</caption>
                  <thead>
                    <tr>
                      <th>Area</th>
                      <th>What it allows</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.resources.map((res) => (
                      <tr key={res.key}>
                        <td>{res.label}</td>
                        <td>
                          <span style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
                            {res.actions.map((a) => {
                              const p = `${res.key}:${a}`;
                              const can_ = editable && mine.has(p);
                              return editable ? (
                                <label
                                  key={p}
                                  className="check"
                                  title={
                                    can_
                                      ? undefined
                                      : 'You do not hold this permission, so you cannot give it.'
                                  }
                                >
                                  <input
                                    type="checkbox"
                                    checked={picked.has(p)}
                                    disabled={!can_ && !picked.has(p)}
                                    onChange={() => toggle(p)}
                                  />{' '}
                                  {a}
                                </label>
                              ) : picked.has(p) ? (
                                <Badge key={p} tone="success">
                                  {a}
                                </Badge>
                              ) : null;
                            })}
                            {!editable &&
                              !res.actions.some((a) => picked.has(`${res.key}:${a}`)) && (
                                <span className="muted">—</span>
                              )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
          {editable && (
            <div style={{ display: 'flex', gap: 12, justifyContent: 'space-between' }}>
              <div>
                {can('org:role:delete') && (
                  <Button
                    variant="danger"
                    loading={remove.pending}
                    onClick={() =>
                      void remove.run(async () => {
                        await api(`/org/roles/${id}`, { method: 'DELETE' });
                        await qc.invalidateQueries();
                        toast('Role deleted');
                        router.push('/settings/roles');
                      })
                    }
                  >
                    Delete role
                  </Button>
                )}
                {remove.message && <Alert tone="danger">{remove.message}</Alert>}
              </div>
              <Button loading={save.pending} onClick={doSave} disabled={name.trim().length < 2}>
                Save role
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
