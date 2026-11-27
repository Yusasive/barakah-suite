'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { MemberAvatar } from '@/components/avatar';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import { api, ApiError } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { messageFor } from '@/lib/messages';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Branch, Invitation, Member, RoleRow, Subscription } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function UsersPage() {
  const { can, state } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const members = useApi<{ members: Member[] }>('/org/users');
  const invites = useApi<{ invitations: Invitation[] }>('/org/invitations');
  const roles = useApi<{ roles: RoleRow[] }>('/org/roles', undefined, {
    enabled: can('org:role:read'),
  });
  const sub = useApi<Subscription>('/billing/subscription', undefined, {
    enabled: can('billing:subscription:read'),
  });
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  // A person can be kept to one branch, so each branch works on its own; with one branch there is nothing to choose.
  const branchesQ = useApi<{ branches: Branch[] }>('/org/branches', undefined, {
    enabled: can('org:branch:read'),
  });
  const branchList = (branchesQ.data?.branches ?? []).filter((b) => b.isActive);
  const multiBranch = branchList.length > 1;
  const [inviting, setInviting] = useState(false);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<'all' | 'active' | 'deactivated'>('all');
  const [confirm, setConfirm] = useState<string | null>(null);
  const act = useSubmit();
  const invite = useSubmit();
  if (state.status !== 'ready') return null;
  const me = state.me;
  const refresh = () => qc.invalidateQueries();
  const q = search.trim().toLowerCase();
  const visible = (members.data?.members ?? []).filter(
    (m) =>
      (show === 'all' || m.status === show) &&
      (!q || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)),
  );

  const sendInvite = (e: FormEvent) => {
    e.preventDefault();
    if (!roleId) return;
    void invite.run(async () => {
      await api('/org/invitations', { method: 'POST', body: { email: email.trim(), roleId } });
      setEmail('');
      setInviting(false);
      await refresh();
      toast(`Invitation sent to ${email.trim()}`);
    });
  };
  const limit = invite.error instanceof ApiError && invite.error.code === 'USER_LIMIT_REACHED';

  return (
    <>
      <PageHead
        title="Users"
        sub={
          sub.data
            ? `${sub.data.usage.users} of ${sub.data.usage.userLimit ?? 'unlimited'} seats in use on ${sub.data.plan.name}.`
            : 'People who can use this business.'
        }
        actions={
          can('org:user:create') && (
            <Button onClick={() => setInviting(true)}>Invite someone</Button>
          )
        }
      />
      {members.data && (
        <div className="stats">
          <Stat
            label="People"
            icon="users"
            value={members.data.members.filter((m) => m.status === 'active').length}
            hint="Active in this business"
          />
          <Stat
            label="Waiting to join"
            icon="inbox"
            chip="gold"
            value={invites.data ? invites.data.invitations.length : '…'}
            hint="Invited, not yet accepted"
          />
          {sub.data && sub.data.usage.userLimit !== null && (
            <Stat
              label="Seats free"
              icon="user-cog"
              chip={sub.data.usage.userLimit - sub.data.usage.users <= 0 ? 'red' : 'blue'}
              value={Math.max(0, sub.data.usage.userLimit - sub.data.usage.users)}
              hint={`${sub.data.usage.users} of ${sub.data.usage.userLimit} in use`}
            />
          )}
        </div>
      )}
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      <div className="toolbar">
        <TextField
          grow
          label="Search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Name or e-mail"
        />
        <div className="segmented" role="group" aria-label="Show people">
          {(
            [
              ['all', 'All'],
              ['active', 'Active'],
              ['deactivated', 'Not active'],
            ] as const
          ).map(([v, label]) => (
            <button key={v} type="button" aria-pressed={show === v} onClick={() => setShow(v)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {members.isPending ? (
        <Skeleton lines={4} />
      ) : members.isError ? (
        <Alert tone="danger">{members.error.message}</Alert>
      ) : visible.length === 0 ? (
        <EmptyState icon="users" title="No one matches">
          Try another name, or show everyone.
        </EmptyState>
      ) : (
        <div
          className="table-wrap stack"
          tabIndex={0}
          role="region"
          aria-label="People in this business"
        >
          <table className="table compact">
            <caption className="visually-hidden">People in this business</caption>
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                {multiBranch && <th>Branch</th>}
                <th>Status</th>
                <th>Two-step</th>
                <th>Last active</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((m) => {
                const self = m.userId === me.id;
                return (
                  <tr key={m.id}>
                    <td>
                      <span className="party">
                        <MemberAvatar userId={m.userId} name={m.name} version={m.avatarVersion} />
                        <span>
                          {m.name} {self && <Badge>You</Badge>}
                          <br />
                          <span className="muted small">{m.email}</span>
                        </span>
                      </span>
                    </td>
                    <td>
                      {can('org:user:edit') && !self && m.status === 'active' && roles.data ? (
                        <select
                          className="select"
                          style={{ minWidth: 120 }}
                          aria-label={`Role for ${m.name}`}
                          value={m.role.id}
                          onChange={(e) => {
                            // Read the choice now: once the save starts, the (controlled) dropdown can snap back to the old role
                            // until the list refreshes, so reading it afterwards names the wrong role.
                            const chosen = e.target.value;
                            const chosenName = roles.data!.roles.find((r) => r.id === chosen)?.name;
                            void act.run(async () => {
                              await api(`/org/users/${m.id}`, {
                                method: 'PATCH',
                                body: { roleId: chosen },
                              });
                              await refresh();
                              toast(`${m.name} is now ${chosenName}`);
                            });
                          }}
                        >
                          {roles.data.roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        m.role.name
                      )}
                    </td>
                    {multiBranch && (
                      <td>
                        {can('org:user:edit') && !self && m.status === 'active' ? (
                          <select
                            className="select"
                            aria-label={`Branch for ${m.name}`}
                            value={m.branchIds?.length === 1 ? m.branchIds[0] : ''}
                            onChange={(e) => {
                              const chosen = e.target.value;
                              const label =
                                branchList.find((b) => b.id === chosen)?.name ?? 'every branch';
                              void act.run(async () => {
                                await api(`/org/users/${m.id}`, {
                                  method: 'PATCH',
                                  body: { branchIds: chosen ? [chosen] : null },
                                });
                                await refresh();
                                toast(`${m.name} now works in ${label}`);
                              });
                            }}
                          >
                            <option value="">All branches</option>
                            {m.branchIds && m.branchIds.length > 1 && (
                              <option value="" disabled>
                                {m.branchIds.length} branches
                              </option>
                            )}
                            {branchList.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                        ) : m.branchIds?.length ? (
                          m.branchIds
                            .map((id) => branchList.find((b) => b.id === id)?.name ?? '—')
                            .join(', ')
                        ) : (
                          <span className="muted">All</span>
                        )}
                      </td>
                    )}
                    <td>
                      <StatusBadge status={m.status === 'deactivated' ? 'cancelled' : m.status} />
                    </td>
                    <td>
                      {m.twoFactorEnabled ? (
                        <Badge tone="success">On</Badge>
                      ) : (
                        <span className="muted">Off</span>
                      )}
                    </td>
                    <td>{showDate(m.lastUsedAt)}</td>
                    <td>
                      {can('org:user:edit') &&
                        !self &&
                        (m.status === 'active' ? (
                          <Button small variant="ghost" onClick={() => setConfirm(m.id)}>
                            Deactivate
                          </Button>
                        ) : m.status === 'deactivated' ? (
                          <Button
                            small
                            variant="secondary"
                            loading={act.pending}
                            onClick={() =>
                              void act.run(async () => {
                                await api(`/org/users/${m.id}/reactivate`, {
                                  method: 'POST',
                                  body: {},
                                });
                                await refresh();
                                toast(`${m.name} is active again`);
                              })
                            }
                          >
                            Reactivate
                          </Button>
                        ) : null)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {(() => {
        const target = members.data?.members.find((x) => x.id === confirm);
        return (
          <ConfirmDialog
            open={Boolean(target)}
            title={`Deactivate ${target?.name ?? 'this person'}?`}
            confirmLabel={`Deactivate ${(target?.name ?? '').split(' ')[0]}`}
            pending={act.pending}
            onClose={() => setConfirm(null)}
            onConfirm={() =>
              void act.run(async () => {
                await api(`/org/users/${confirm}/deactivate`, { method: 'POST', body: {} });
                setConfirm(null);
                await refresh();
                toast(`${target?.name} was deactivated`);
              })
            }
          >
            They lose access to this business straight away, and cannot use it again until you
            reactivate them. Everything they did stays on record.
          </ConfirmDialog>
        );
      })()}
      {can('org:user:create') && (
        <Modal
          open={inviting}
          onClose={() => setInviting(false)}
          title="Invite someone"
          sub="They get an e-mail with a link to join."
        >
          {Boolean(invite.error) && !limit && (
            <Alert tone="danger">{messageFor(invite.error)}</Alert>
          )}
          {limit && (
            <Alert tone="warning">
              Your plan has no free seats.{' '}
              <Link className="link" href="/billing">
                Upgrade to add more people
              </Link>
              .
            </Alert>
          )}
          <form onSubmit={sendInvite} noValidate>
            <div className="form-grid">
              <TextField
                label="Email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <SelectField
                label="Role"
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                required
                hint="Decides what they can see and do."
              >
                <option value="">Choose a role…</option>
                {roles.data?.roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </SelectField>
            </div>
            <div className="modal-actions">
              <Button
                allowReadOnly
                type="button"
                variant="ghost"
                onClick={() => setInviting(false)}
              >
                Cancel
              </Button>
              <Button type="submit" loading={invite.pending} disabled={!email.trim() || !roleId}>
                Send invitation
              </Button>
            </div>
          </form>
        </Modal>
      )}

      <Card title="Waiting to join">
        {invites.isPending ? (
          <Skeleton lines={2} />
        ) : invites.data && invites.data.invitations.length === 0 ? (
          <EmptyState icon="inbox" title="No pending invitations">
            People you invite appear here until they accept.
          </EmptyState>
        ) : invites.data ? (
          <div
            className="table-wrap stack"
            tabIndex={0}
            role="region"
            aria-label="Pending invitations"
          >
            <table className="table">
              <caption className="visually-hidden">Pending invitations</caption>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Expires</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {invites.data.invitations.map((i) => (
                  <tr key={i.id}>
                    <td>{i.email}</td>
                    <td>{i.role.name}</td>
                    <td>{showDate(i.expiresAt)}</td>
                    <td>
                      {can('org:user:edit') && (
                        <Button
                          small
                          variant="ghost"
                          onClick={() =>
                            void act.run(async () => {
                              await api(`/org/invitations/${i.id}`, { method: 'DELETE' });
                              await refresh();
                              toast('Invitation withdrawn');
                            })
                          }
                        >
                          Withdraw
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
    </>
  );
}
