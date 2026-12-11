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
  RowActions,
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CompanySelect } from '@/components/company-select';
import { PAGE_SIZE, Pager, SectionTabs } from '@/components/console';
import { act, ApiError, get, qs } from '@/lib/api';
import { useSession } from '@/lib/session';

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
  /** the business's rating of how it was handled, once resolved (1 to 5) */
  satisfaction_rating?: number | null;
  satisfaction_comment?: string | null;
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
  staff_id: string;
  staff_name: string;
  status: 'requested' | 'approved' | 'denied';
  duration_minutes: number;
  decided_at: string | null;
  last_session_at: string | null;
  reason: string;
  scope: string;
  expires_at: string;
  revoked_at: string | null;
  is_active: boolean;
  created_at: string;
}

const whenShort = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Lagos',
  });

function grantState(g: AccessGrantRow): {
  tone: 'info' | 'success' | 'neutral' | 'danger' | 'warning';
  label: string;
} {
  if (g.revoked_at) return { tone: 'neutral', label: 'Ended' };
  if (g.status === 'denied') return { tone: 'danger', label: g.decided_at ? 'Refused' : 'Lapsed' };
  if (g.status === 'requested') return { tone: 'warning', label: 'Awaiting the business' };
  return g.is_active
    ? { tone: 'success', label: 'Approved' }
    : { tone: 'neutral', label: 'Expired' };
}

export default function AdminSupportPage() {
  const { state } = useSession();
  const myId = state.status === 'ready' ? state.staff.id : null;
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
  const [tOff, setTOff] = useState(0);
  const [gOff, setGOff] = useState(0);
  const [totals, setTotals] = useState<{ t?: number; g?: number }>({});

  const load = useCallback(async () => {
    try {
      const [tR, gR] = await Promise.all([
        get<{ tickets: TicketRow[]; total: number }>(
          `/admin/support/tickets${qs({ status: statusFilter, search, limit: PAGE_SIZE, offset: tOff })}`,
        ),
        get<{ grants: AccessGrantRow[]; total: number }>(
          `/admin/support/access-grants?limit=${PAGE_SIZE}&offset=${gOff}`,
        ),
      ]);
      setTickets(tR.tickets);
      setGrants(gR.grants);
      setTotals({ t: tR.total, g: gR.total });
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Your role cannot access support tickets.'
          : (e as Error).message,
      );
    }
  }, [statusFilter, search, tOff, gOff]);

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

  /** reload the open ticket and its messages, keeping the status and priority the person has picked */
  async function refreshThread(id: string) {
    const detail = await get<{ ticket: TicketRow; messages: TicketMessage[] }>(
      `/admin/support/tickets/${id}`,
    );
    setActiveTicket(detail.ticket);
    setMessages(detail.messages);
  }

  // a status or priority picked but not saved yet
  const metaChanged =
    activeTicket !== null &&
    (editStatus !== activeTicket.status || editPriority !== activeTicket.priority);

  async function sendReply(e: FormEvent) {
    e.preventDefault();
    if (!activeTicket || !replyBody.trim()) return;
    setBusy(true);
    try {
      await act('POST', `/admin/support/tickets/${activeTicket.id}/reply`, {
        body: replyBody.trim(),
        isInternal,
      });
      // a status picked before replying (say, Resolved) is saved with the reply, not quietly dropped
      if (metaChanged)
        await act('PATCH', `/admin/support/tickets/${activeTicket.id}`, {
          status: editStatus,
          priority: editPriority,
        });
      toast(
        `${isInternal ? 'Internal note added' : 'Reply sent to customer'}${
          metaChanged ? `, and the ticket is now ${editStatus.replace(/_/g, ' ')}` : ''
        }`,
        'success',
      );
      setReplyBody('');
      setIsInternal(false);
      await refreshThread(activeTicket.id);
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
      toast(`Ticket is now ${editStatus.replace(/_/g, ' ')}`, 'success');
      await refreshThread(activeTicket.id);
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
      toast('Request sent. The business owner has been e-mailed to approve it', 'success');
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

  async function openView(id: string) {
    setBusy(true);
    try {
      const r = await act<{ url: string; companyName: string }>(
        'POST',
        `/admin/support/access-grants/${id}/session`,
      );
      window.open(r.url, '_blank', 'noopener,noreferrer');
      toast(`Opened a read-only view of ${r.companyName}`, 'success');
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
        sub="Triage customer tickets with internal staff notes (invisible to tenants), and ask businesses for time-limited, read-only access when you need to see their account."
        actions={<Button onClick={() => setGrantOpen(true)}>Request access to an account</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <SectionTabs
        label="Support sections"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'tickets', label: 'Tickets', icon: 'life-buoy', count: totals.t },
          {
            key: 'grants',
            label: 'Account access',
            icon: 'key-round',
            count: grants?.filter((g) => g.is_active || (g.status === 'requested' && !g.revoked_at))
              .length,
          },
        ]}
      />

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
                      onClick={() => {
                        setStatusFilter(s);
                        setTOff(0);
                      }}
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
                        {t.satisfaction_rating != null && (
                          <div className="small muted">Rated {t.satisfaction_rating}/5</div>
                        )}
                      </td>
                      <td className="num num-col">{t.message_count}</td>
                      <td className="num-col">
                        <RowActions
                          title={t.subject}
                          sub={`${t.ticket_no} · ${t.company_name}`}
                          actions={[{ label: 'Open thread', onSelect: () => openThread(t) }]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager total={totals.t} offset={tOff} onChange={setTOff} noun="tickets" />
        </Card>
      )}

      {tab === 'grants' && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Account access requests</h2>
              <p className="small muted">
                The business approves each request. Access is read-only, ends on its own, and the
                business can end it at any time.
              </p>
            </div>
          </div>
          {!grants ? (
            <Skeleton lines={4} />
          ) : grants.length === 0 ? (
            <EmptyState icon="shield-check" title="No access requested yet">
              Ask a business for read-only access when a ticket needs you to see their account.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Business</th>
                    <th>Requested by</th>
                    <th>Reason</th>
                    <th>Access</th>
                    <th>Status</th>
                    <th>
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {grants.map((g) => {
                    const st = grantState(g);
                    const mine = g.staff_id === myId;
                    return (
                      <tr key={g.id}>
                        <td>
                          <strong>{g.company_name}</strong>
                          <span className="cell-sub">Asked {whenShort(g.created_at)}</span>
                        </td>
                        <td>{g.staff_name}</td>
                        <td>{g.reason}</td>
                        <td className="small">
                          {g.duration_minutes} min
                          <span className="cell-sub">
                            {g.status === 'approved' && g.is_active
                              ? `Ends ${whenShort(g.expires_at)}`
                              : g.status === 'requested' && !g.revoked_at
                                ? `Request lapses ${whenShort(g.expires_at)}`
                                : g.last_session_at
                                  ? `Last viewed ${whenShort(g.last_session_at)}`
                                  : ''}
                          </span>
                        </td>
                        <td>
                          <Badge tone={st.tone}>{st.label}</Badge>
                        </td>
                        <td>
                          <div className="row-actions">
                            {g.is_active && mine && (
                              <Button small loading={busy} onClick={() => void openView(g.id)}>
                                <Icon name="eye" size="sm" />
                                Open read-only view
                              </Button>
                            )}
                            {(g.is_active || (g.status === 'requested' && !g.revoked_at)) && (
                              <Button
                                small
                                variant="danger"
                                loading={busy}
                                onClick={() => revokeGrant(g.id)}
                              >
                                {g.status === 'requested' ? 'Withdraw' : 'End access'}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pager total={totals.g} offset={gOff} onChange={setGOff} noun="requests" />
        </Card>
      )}

      <Modal
        open={Boolean(activeTicket)}
        title={activeTicket ? `${activeTicket.ticket_no} · ${activeTicket.subject}` : ''}
        onClose={() => setActiveTicket(null)}
      >
        {activeTicket && (
          <div className="stack-form">
            {activeTicket?.satisfaction_rating != null && (
              <Alert tone={activeTicket.satisfaction_rating >= 4 ? 'success' : 'warning'}>
                <span>
                  <strong>Customer rating: {activeTicket.satisfaction_rating} out of 5.</strong>
                  {activeTicket.satisfaction_comment && <> “{activeTicket.satisfaction_comment}”</>}
                </span>
              </Alert>
            )}
            <div className="form-row">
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
              <Button
                small
                variant={metaChanged ? 'primary' : 'secondary'}
                loading={busy}
                disabled={!metaChanged}
                onClick={saveTicketMeta}
              >
                Save status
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

            <form onSubmit={sendReply} className="stack-form">
              <TextAreaField
                label="Reply or internal note"
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                required
              />
              <label className="check-row">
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
                  {isInternal
                    ? 'Save internal note'
                    : metaChanged
                      ? `Send reply and mark ${editStatus.replace(/_/g, ' ')}`
                      : 'Send reply'}
                </Button>
              </div>
            </form>
          </div>
        )}
      </Modal>

      <Modal
        open={grantOpen}
        title="Request read-only access to an account"
        onClose={() => setGrantOpen(false)}
      >
        <form onSubmit={createGrant} className="stack-form">
          <Alert tone="info">
            The business owner is e-mailed and must approve before you can see anything. Access is
            read-only, starts when they approve, and ends after the chosen time or whenever they end
            it. Everything is recorded in both audit logs.
          </Alert>
          <CompanySelect label="Company" value={gTenantId} onChange={setGTenantId} required />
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
            <option value="120">2 hours (most allowed)</option>
          </SelectField>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setGrantOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Send request
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
