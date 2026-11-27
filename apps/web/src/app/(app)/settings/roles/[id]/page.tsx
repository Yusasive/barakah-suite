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
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { AVAILABLE_MODULES, expandGrants, groupPermissions } from '@/lib/permissions';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Member, RoleDetail } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const sameSet = (a: Set<string>, b: Set<string>) =>
  a.size === b.size && [...a].every((x) => b.has(x));

export default function RolePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can, state } = useSession();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const role = useApi<RoleDetail>(`/org/roles/${id}`);
  const catalogue = useApi<{ permissions: string[] }>('/org/permissions');
  const members = useApi<{ members: Member[] }>('/org/users', undefined, {
    enabled: can('org:user:read'),
  });
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState<{ name: string; description: string; picked: Set<string> }>();
  const [confirming, setConfirming] = useState(false);
  const save = useSubmit();
  const remove = useSubmit();
  const groups = useMemo(
    () => groupPermissions(catalogue.data?.permissions ?? []),
    [catalogue.data],
  );

  // load the form once from the server, and again after each save so "unsaved" is measured against what is stored
  const shown = useMemo(() => groups.filter((g) => AVAILABLE_MODULES.has(g.key)), [groups]);
  const unavailable = useMemo(() => groups.filter((g) => !AVAILABLE_MODULES.has(g.key)), [groups]);

  useEffect(() => {
    if (role.data && !saved) {
      const s = {
        name: role.data.name,
        description: role.data.description ?? '',
        picked: expandGrants(role.data.permissions),
      };
      setName(s.name);
      setDescription(s.description);
      setPicked(new Set(s.picked));
      setSaved(s);
    }
  }, [role.data, saved]);

  if (state.status !== 'ready') return null;
  if (role.isPending || catalogue.isPending) return <Skeleton lines={6} />;
  if (role.isError) return <Alert tone="danger">{role.error.message}</Alert>;
  const r = role.data;
  const editable = !r.isSystem && can('org:role:edit');
  const mine = new Set(state.access?.permissions ?? []);
  const owner = r.permissions.includes('*:*:*');
  const people = members.data?.members.filter((m) => m.role.id === id) ?? [];
  const dirty = Boolean(
    saved &&
      (name.trim() !== saved.name ||
        description.trim() !== saved.description ||
        !sameSet(picked, saved.picked)),
  );
  const total = (catalogue.data?.permissions ?? []).length;
  // permissions the role holds in modules that have no screens yet: kept as they are, just not shown
  const hiddenHeld = [...picked].filter((p) => !AVAILABLE_MODULES.has(p.split(':')[0]!)).length;

  const toggle = (p: string) =>
    setPicked((s) => {
      const n = new Set(s);
      n.has(p) ? n.delete(p) : n.add(p);
      return n;
    });
  /** Every permission of a module that this person may give. */
  const grantable = (module: string) =>
    (catalogue.data?.permissions ?? []).filter(
      (p) =>
        p.split(':')[0]!.replace(/_/g, ' ').toLowerCase() === module.toLowerCase() && mine.has(p),
    );
  const modulePerms = (module: string) =>
    (catalogue.data?.permissions ?? []).filter(
      (p) => p.split(':')[0]!.replace(/_/g, ' ').toLowerCase() === module.toLowerCase(),
    );
  const setModule = (module: string, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      for (const p of grantable(module)) on ? n.add(p) : n.delete(p);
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
      setSaved({ name: name.trim(), description: description.trim(), picked: new Set(picked) });
      toast('Role saved');
    });
  const discard = () => {
    if (!saved) return;
    setName(saved.name);
    setDescription(saved.description);
    setPicked(new Set(saved.picked));
  };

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
          <>
            {r.isSystem ? <Badge>Built in</Badge> : <Badge tone="info">Your own role</Badge>}
            <Link className="btn btn-ghost" href="/settings/roles">
              All roles
            </Link>
          </>
        }
      />
      {save.message && <Alert tone="danger">{save.message}</Alert>}
      <div className="stats">
        <Stat
          label="Permissions"
          icon="shield-check"
          value={owner ? 'All' : picked.size}
          hint={
            owner
              ? 'Including ones added later'
              : hiddenHeld > 0
                ? `${hiddenHeld} are in modules not available yet`
                : `of ${total} that exist`
          }
        />
        <Stat
          label="People with this role"
          icon="users"
          chip="blue"
          value={members.data ? people.length : '…'}
          hint={people.length === 0 ? 'Nobody yet' : 'Listed below'}
        />
      </div>

      {owner ? (
        <Card>
          <p style={{ margin: 0 }}>
            The Owner holds <strong>every permission</strong>, including ones added later.
          </p>
        </Card>
      ) : (
        <>
          {editable && (
            <Card title="Details">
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
          {shown.map((g, gi) => {
            const all = modulePerms(g.module);
            const on = all.filter((p) => picked.has(p)).length;
            const mayGive = grantable(g.module);
            return (
              <Card key={g.module} className="perm-card">
                <details open={on > 0 || (gi === 0 && picked.size === 0)} className="perm-details">
                  <summary className="card-head perm-summary">
                    <div>
                      <h2>{g.module}</h2>
                      <p className="muted small">
                        {on} of {all.length} allowed
                      </p>
                    </div>
                    <Icon name="chevron-right" className="perm-chevron" />
                  </summary>
                  <div className="perm-body">
                    <div className="perm-tools">
                      {editable && mayGive.length > 0 && (
                        <div className="perm-bulk">
                          <Button
                            small
                            variant="secondary"
                            onClick={() => setModule(g.module, true)}
                          >
                            Allow all
                          </Button>
                          <Button small variant="ghost" onClick={() => setModule(g.module, false)}>
                            Clear
                          </Button>
                        </div>
                      )}
                    </div>
                    <div
                      className="table-wrap stack"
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
                                <span className="perm-actions">
                                  {res.actions.map((a) => {
                                    const p = `${res.key}:${a}`;
                                    const can_ = editable && mine.has(p);
                                    return editable ? (
                                      <label
                                        key={p}
                                        className={`check perm${picked.has(p) ? ' on' : ''}`}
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
                  </div>
                </details>
              </Card>
            );
          })}

          {unavailable.length > 0 && (
            <p className="muted small modules-note">
              Areas for modules that are not available yet are hidden:{' '}
              {unavailable.map((g) => g.module).join(', ')}. A role keeps any permission it already
              has in them.
            </p>
          )}

          <Card title="People with this role">
            {!can('org:user:read') ? (
              <p className="muted small">You do not have permission to see who holds roles.</p>
            ) : members.isPending ? (
              <Skeleton lines={2} />
            ) : people.length === 0 ? (
              <p className="muted small">
                Nobody has this role yet. Give it to someone from{' '}
                <Link className="link" href="/settings/users">
                  Users
                </Link>
                .
              </p>
            ) : (
              <ul className="list">
                {people.map((m) => (
                  <li key={m.id}>
                    <span className="party">
                      <span className="party-badge" aria-hidden="true">
                        {(m.name.trim()[0] ?? '?').toUpperCase()}
                      </span>
                      <span>
                        {m.name}
                        <br />
                        <span className="muted small">{m.email}</span>
                      </span>
                    </span>
                    <Badge tone={m.status === 'active' ? 'success' : 'neutral'}>
                      {m.status === 'active' ? 'Active' : m.status}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {editable && (
            <div className="form-actions role-actions">
              <div className="role-actions-left">
                {can('org:role:delete') && (
                  <Button variant="ghost" onClick={() => setConfirming(true)}>
                    Delete role
                  </Button>
                )}
              </div>
              {dirty && <Badge tone="warning">Unsaved changes</Badge>}
              <Button variant="ghost" onClick={discard} disabled={!dirty}>
                Discard
              </Button>
              <Button
                loading={save.pending}
                onClick={doSave}
                disabled={name.trim().length < 2 || !dirty}
              >
                Save role
              </Button>
            </div>
          )}
        </>
      )}

      <Modal open={confirming} onClose={() => setConfirming(false)} title={`Delete ${r.name}?`}>
        <>
          {remove.message && <Alert tone="danger">{remove.message}</Alert>}
          <p className="muted">
            {people.length > 0
              ? `${people.length} ${people.length === 1 ? 'person has' : 'people have'} this role, so it cannot be deleted yet. Move them to another role from Users first.`
              : 'The role is removed for good. Nobody holds it, so no one loses access.'}
          </p>
          <div className="modal-actions">
            <Button allowReadOnly variant="ghost" onClick={() => setConfirming(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={remove.pending}
              disabled={people.length > 0}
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
          </div>
        </>
      </Modal>
    </>
  );
}
