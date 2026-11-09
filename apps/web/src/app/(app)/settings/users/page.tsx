'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHead,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { messageFor } from '@/lib/messages';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Invitation, Member, RoleRow, Subscription } from '@/lib/types';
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
  const [confirm, setConfirm] = useState<string | null>(null);
  const act = useSubmit();
  const invite = useSubmit();
  if (state.status !== 'ready') return null;
  const me = state.me;
  const refresh = () => qc.invalidateQueries();

  const sendInvite = (e: FormEvent) => {
    e.preventDefault();
    if (!roleId) return;
    void invite.run(async () => {
      await api('/org/invitations', { method: 'POST', body: { email: email.trim(), roleId } });
      setEmail('');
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
      />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      {members.isPending ? (
        <Skeleton lines={4} />
      ) : members.isError ? (
        <Alert tone="danger">{members.error.message}</Alert>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="People in this business">
          <table className="table">
            <caption className="visually-hidden">People in this business</caption>
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Two-step</th>
                <th>Last active</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {members.data.members.map((m) => {
                const self = m.userId === me.id;
                return (
                  <tr key={m.id}>
                    <td>
                      {m.name}
                      {self && <Badge>You</Badge>}
                      <br />
                      <span className="muted small">{m.email}</span>
                    </td>
                    <td>
                      {can('org:user:edit') && !self && m.status === 'active' && roles.data ? (
                        <select
                          className="select"
                          style={{ minWidth: 140 }}
                          aria-label={`Role for ${m.name}`}
                          value={m.role.id}
                          onChange={(e) =>
                            void act.run(async () => {
                              await api(`/org/users/${m.id}`, {
                                method: 'PATCH',
                                body: { roleId: e.target.value },
                              });
                              await refresh();
                              toast(
                                `${m.name} is now ${roles.data!.roles.find((r) => r.id === e.target.value)?.name}`,
                              );
                            })
                          }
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
                    <td>
                      <StatusBadge status={m.status === 'deactivated' ? 'cancelled' : m.status} />
                    </td>
                    <td>{m.twoFactorEnabled ? 'On' : <span className="muted">Off</span>}</td>
                    <td>{showDate(m.lastUsedAt)}</td>
                    <td>
                      {can('org:user:edit') &&
                        !self &&
                        (m.status === 'active' ? (
                          confirm === m.id ? (
                            <span style={{ display: 'inline-flex', gap: 6 }}>
                              <Button
                                small
                                variant="danger"
                                loading={act.pending}
                                onClick={() =>
                                  void act.run(async () => {
                                    await api(`/org/users/${m.id}/deactivate`, {
                                      method: 'POST',
                                      body: {},
                                    });
                                    setConfirm(null);
                                    await refresh();
                                    toast(`${m.name} was deactivated`);
                                  })
                                }
                              >
                                Deactivate {m.name.split(' ')[0]}
                              </Button>
                              <Button small variant="ghost" onClick={() => setConfirm(null)}>
                                Keep
                              </Button>
                            </span>
                          ) : (
                            <Button small variant="ghost" onClick={() => setConfirm(m.id)}>
                              Deactivate
                            </Button>
                          )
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

      {can('org:user:create') && (
        <Card title="Invite someone">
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
            <Button type="submit" loading={invite.pending} disabled={!email.trim() || !roleId}>
              Send invitation
            </Button>
          </form>
        </Card>
      )}

      <Card title="Waiting to join">
        {invites.isPending ? (
          <Skeleton lines={2} />
        ) : invites.data && invites.data.invitations.length === 0 ? (
          <EmptyState icon="inbox" title="No pending invitations">
            People you invite appear here until they accept.
          </EmptyState>
        ) : invites.data ? (
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Pending invitations">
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
