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
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { act, ApiError, get, qs } from '@/lib/api';

interface TicketRow {
  id: string;
  ticket_no: string;
  tenant_id: string;
  company_name: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  assigned_to: string | null;
  assigned_name: string | null;
  created_at: string;
  updated_at: string;
  message_count: number;
}

interface TicketMessage {
  id: string;
  sender_type: string;
  sender_name: string;
  body: string;
  is_internal: boolean;
  created_at: string;
}

interface AccessGrantRow {
  id: string;
  tenant_id: string;
  company_name: string;
  staff_name: string;
  reason: string;
  scope: string;
  expires_at: string;
  revoked_at: string | null;
  is_active: boolean;
  created_at: string;
}

export default function AdminSupportPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'tickets' | 'grants'>('tickets');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [tickets, setTickets] = useState<TicketRow[] | null>(null);
  const [grants, setGrants] = useState<AccessGrantRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Selected ticket thread modal
  const [activeTicket, setActiveTicket] = useState<TicketRow | null>(null);
  const [messages, setMessages] = useState<TicketMessage[] | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [editStatus, setEditStatus] = useState('in_progress');
  const [editPriority, setEditPriority] = useState('normal');

  // Grant modal
  const [grantOpen, setGrantOpen] = useState(false);
  const [gTenantId, setGTenantId] = useState('');
  const [gReason, setGReason] = useState('');
  const [gDuration, setGDuration] = useState('30');

  const load = useCallback(async () => {
    try {
      const [tR, gR] = await Promise.all([
        get<{ tickets: TicketRow[] }>(
          `/admin/support/tickets${qs({ status: statusFilter, search })}`,
        ),
        get<{ grants: AccessGrantRow[] }>('/admin/support/access-grants'),
      ]);
      setTickets(tR.tickets);
      setGrants(gR.grants);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Your role cannot access support tickets.'
          : (e as Error).message,
      );
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openThread(t: TicketRow) {
    setActiveTicket(t);
    setEditStatus(t.status);
    setEditPriority(t.priority);
    setMessages(null);
    try {
      const detail = await get<{ ticket: TicketRow; messages: TicketMessage[] }>(
        `/admin/support/tickets/${t.id}`,
      );
      setActiveTicket(detail.ticket);
      setMessages(detail.messages);
    } catch (e) {
      toast((e as Error).message, 'danger');
    }
  }

  async function sendReply(e: FormEvent) {
    e.preventDefault();
    if (!activeTicket || !replyBody.trim()) return;
    setBusy(true);
    try {
      await act('POST', `/admin/support/tickets/${activeTicket.id}/reply`, {
        body: replyBody.trim(),
        isInternal,
      });
      toast(isInternal ? 'Internal note added' : 'Reply sent to customer', 'success');
      setReplyBody('');
      setIsInternal(false);
      await openThread(activeTicket);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function saveTicketMeta() {
    if (!activeTicket) return;
    setBusy(true);
    try {
      await act('PATCH', `/admin/support/tickets/${activeTicket.id}`, {
        status: editStatus,
        priority: editPriority,
      });
      toast('Ticket status updated', 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function createGrant(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/admin/support/access-grants', {
        tenantId: gTenantId.trim(),
        reason: gReason.trim(),
        durationMinutes: Number(gDuration || 30),
      });
      toast('Time-limited read-only access opened & logged', 'success');
      setGrantOpen(false);
      setGTenantId('');
      setGReason('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function revokeGrant(id: string) {
    setBusy(true);
    try {
      await act('POST', `/admin/support/access-grants/${id}/revoke`);
      toast('Access grant revoked', 'success');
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
        title="Support & Logged Access"
        sub="Triage customer tickets with internal staff notes (invisible to tenants via RLS) and issue time-limited, reason-logged read-only support access grants."
        actions={<Button onClick={() => setGrantOpen(true)}>Grant time-limited access</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <div className="panel-tabs">
        <button type="button" aria-selected={tab === 'tickets'} onClick={() => setTab('tickets')}>
          Tickets ({tickets?.length ?? 0})
        </button>
        <button type="button" aria-selected={tab === 'grants'} onClick={() => setTab('grants')}>
          Support Access Grants ({grants?.filter((g) => g.is_active).length ?? 0} active)
        </button>
      </div>

      {tab === 'tickets' && (
        <Card>
          <div className="card-head">
            <div className="actions">
              <div className="segmented">
                {['all', 'open', 'in_progress', 'waiting_customer', 'resolved', 'closed'].map(
                  (s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={statusFilter === s}
                      onClick={() => setStatusFilter(s)}
                    >
                      {s.replace(/_/g, ' ')}
                    </button>
                  ),
                )}
              </div>
            </div>
            <TextField
              label=""
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ticket # or company"
            />
          </div>

          {!tickets ? (
            <Skeleton lines={5} />
          ) : tickets.length === 0 ? (
            <EmptyState icon="life-buoy" title="No support tickets found" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Ticket</th>
                    <th>Company</th>
                    <th>Category</th>
                    <th>Priority</th>
                    <th>Status</th>
                    <th className="num-col">Messages</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <strong>{t.ticket_no}</strong>
                        <div className="small muted">{t.subject}</div>
                      </td>
                      <td>{t.company_name}</td>
                      <td>{t.category}</td>
                      <td>
                        <Badge
                          tone={
                            t.priority === 'urgent' || t.priority === 'high' ? 'danger' : 'neutral'
                          }
                        >
                          {t.priority}
                        </Badge>
                      </td>
                      <td>
                        <StatusBadge status={t.status} />
                      </td>
                      <td className="num num-col">{t.message_count}</td>
                      <td className="num-col">
                        <Button small variant="secondary" onClick={() => openThread(t)}>
                          Open thread
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'grants' && (
        <Card title="Time-Limited Read-Only Support Access Grants">
          {!grants ? (
            <Skeleton lines={4} />
          ) : grants.length === 0 ? (
            <EmptyState icon="shield-check" title="No support access grants issued" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Staff member</th>
                    <th>Reason</th>
                    <th>Expires</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {grants.map((g) => (
                    <tr key={g.id}>
                      <td>
                        <strong>{g.company_name}</strong>
                      </td>
                      <td>{g.staff_name}</td>
                      <td>{g.reason}</td>
                      <td className="small num">
                        {g.expires_at.slice(0, 16).replace('T', ' ')} UTC
                      </td>
                      <td>
                        {g.revoked_at ? (
                          <Badge tone="neutral">Revoked</Badge>
                        ) : g.is_active ? (
                          <Badge tone="warning">Active (read-only)</Badge>
                        ) : (
                          <Badge tone="neutral">Expired</Badge>
                        )}
                      </td>
                      <td className="num-col">
                        {g.is_active && (
                          <Button
                            small
                            variant="danger"
                            loading={busy}
                            onClick={() => revokeGrant(g.id)}
                          >
                            Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Modal
        open={Boolean(activeTicket)}
        title={activeTicket ? `${activeTicket.ticket_no} · ${activeTicket.subject}` : ''}
        onClose={() => setActiveTicket(null)}
      >
        {activeTicket && (
          <div className="stack">
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <SelectField
                label="Status"
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value)}
              >
                <option value="open">Open</option>
                <option value="in_progress">In progress</option>
                <option value="waiting_customer">Waiting customer</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
              </SelectField>
              <SelectField
                label="Priority"
                value={editPriority}
                onChange={(e) => setEditPriority(e.target.value)}
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </SelectField>
              <Button small variant="secondary" loading={busy} onClick={saveTicketMeta}>
                Update
              </Button>
            </div>

            <div style={{ display: 'grid', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
              {!messages ? (
                <Skeleton lines={3} />
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 8,
                      padding: 10,
                      background: m.is_internal ? 'var(--surface-2, #fef9c3)' : undefined,
                    }}
                  >
                    <div
                      style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}
                    >
                      <strong>
                        {m.sender_name} ({m.sender_type})
                      </strong>
                      {m.is_internal && (
                        <Badge tone="warning">Internal note (hidden from tenant)</Badge>
                      )}
                    </div>
                    <div className="small">{m.body}</div>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={sendReply} className="stack">
              <TextAreaField
                label="Reply or internal note"
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                required
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={isInternal}
                  onChange={(e) => setIsInternal(e.target.checked)}
                />
                <span className="small">
                  Save as internal staff note (hidden from company via RLS)
                </span>
              </label>
              <div className="actions" style={{ justifyContent: 'flex-end' }}>
                <Button variant="secondary" type="button" onClick={() => setActiveTicket(null)}>
                  Close
                </Button>
                <Button type="submit" loading={busy}>
                  {isInternal ? 'Save internal note' : 'Send reply'}
                </Button>
              </div>
            </form>
          </div>
        )}
      </Modal>

      <Modal
        open={grantOpen}
        title="Issue time-limited support access grant"
        onClose={() => setGrantOpen(false)}
      >
        <form onSubmit={createGrant} className="stack">
          <Alert tone="info">
            Read-only access expires automatically after the chosen duration and is visible to the
            tenant and recorded in the platform audit log.
          </Alert>
          <TextField
            label="Company UUID"
            value={gTenantId}
            onChange={(e) => setGTenantId(e.target.value)}
            required
          />
          <TextAreaField
            label="Justification / Ticket reference"
            value={gReason}
            onChange={(e) => setGReason(e.target.value)}
            required
          />
          <SelectField
            label="Duration"
            value={gDuration}
            onChange={(e) => setGDuration(e.target.value)}
          >
            <option value="15">15 minutes</option>
            <option value="30">30 minutes</option>
            <option value="60">60 minutes</option>
            <option value="120">120 minutes (max)</option>
          </SelectField>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setGrantOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Grant read-only access
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
