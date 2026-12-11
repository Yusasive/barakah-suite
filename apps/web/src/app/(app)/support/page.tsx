'use client';
import {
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
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { TicketRating } from '@/components/ticket-rating';

interface Ticket {
  id: string;
  ticket_no: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  created_at: string;
  updated_at: string;
  satisfaction_rating?: number | null;
  satisfaction_comment?: string | null;
}

interface AccessGrant {
  id: string;
  staff_name: string;
  reason: string;
  scope: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
  status: 'requested' | 'approved' | 'denied' | 'lapsed';
  duration_minutes: number;
  decided_at: string | null;
  last_session_at: string | null;
  is_active: boolean;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

function grantBadge(g: AccessGrant): {
  tone: 'warning' | 'success' | 'neutral' | 'danger';
  label: string;
} {
  if (g.revoked_at) return { tone: 'neutral', label: 'Ended' };
  if (g.status === 'requested') return { tone: 'warning', label: 'Waiting for your answer' };
  if (g.status === 'denied') return { tone: 'danger', label: 'Refused' };
  if (g.status === 'lapsed') return { tone: 'neutral', label: 'Not answered' };
  return g.is_active
    ? { tone: 'success', label: 'Access open' }
    : { tone: 'neutral', label: 'Finished' };
}

interface TicketMessage {
  id: string;
  sender_type: string;
  sender_name: string;
  body: string;
  created_at: string;
}

export default function TenantSupportPage() {
  const toast = useToast();
  const { can, state } = useSession();
  // staff in a support view never answer their own access request
  const canDecide = can('org:settings:edit') && !(state.status === 'ready' && state.me.support);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [grants, setGrants] = useState<AccessGrant[]>([]);
  const [loading, setLoading] = useState(true);

  const [newOpen, setNewOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('general');
  const [priority, setPriority] = useState('normal');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const [activeTicket, setActiveTicket] = useState<Ticket | null>(null);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [replyBody, setReplyBody] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ tickets: Ticket[]; accessGrants: AccessGrant[] }>('/support/tickets');
      setTickets(res.tickets);
      setGrants(res.accessGrants);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function openThread(t: Ticket) {
    setActiveTicket(t);
    setReplyBody('');
    try {
      const res = await api<{ ticket: Ticket; messages: TicketMessage[] }>(
        `/support/tickets/${t.id}`,
      );
      setActiveTicket(res.ticket);
      setMessages(res.messages);
    } catch (err) {
      toast((err as Error).message, 'danger');
    }
  }

  async function createTicket(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/support/tickets', {
        method: 'POST',
        body: { subject: subject.trim(), category, priority, message: message.trim() },
      });
      toast('Support ticket opened', 'success');
      setNewOpen(false);
      setSubject('');
      setMessage('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function decide(g: AccessGrant, decision: 'approve' | 'deny' | 'revoke') {
    setDeciding(g.id);
    try {
      await api(`/support/access-grants/${g.id}/${decision}`, { method: 'POST' });
      toast(
        decision === 'approve'
          ? `${g.staff_name} can now view your account (read-only) for ${g.duration_minutes} minutes`
          : decision === 'deny'
            ? 'Request refused'
            : 'Access ended',
        'success',
      );
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setDeciding(null);
    }
  }

  async function sendReply(e: FormEvent) {
    e.preventDefault();
    if (!activeTicket || !replyBody.trim()) return;
    setBusy(true);
    try {
      await api(`/support/tickets/${activeTicket.id}/reply`, {
        method: 'POST',
        body: { body: replyBody.trim() },
      });
      toast('Reply sent', 'success');
      setReplyBody('');
      await openThread(activeTicket);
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
        title="Help & Support"
        sub="Open support requests, and decide when Barakah support may look at your account."
        actions={<Button onClick={() => setNewOpen(true)}>New support ticket</Button>}
      />

      {loading && <Skeleton lines={5} />}

      {!loading && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title="Your Support Tickets">
            {tickets.length === 0 ? (
              <EmptyState title="No support tickets">
                Need help with billing, KYC, or module setup? Open a ticket anytime.
              </EmptyState>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>Subject</th>
                      <th>Category</th>
                      <th>Priority</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {tickets.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <code>{t.ticket_no}</code>
                        </td>
                        <td>
                          <strong>{t.subject}</strong>
                        </td>
                        <td>{t.category}</td>
                        <td>
                          <Badge tone={t.priority === 'urgent' ? 'danger' : 'info'}>
                            {t.priority}
                          </Badge>
                        </td>
                        <td>
                          <StatusBadge status={t.status} />
                        </td>
                        <td>
                          <Button small variant="secondary" onClick={() => void openThread(t)}>
                            {(t.status === 'resolved' || t.status === 'closed') &&
                            t.satisfaction_rating == null
                              ? 'Rate how we did'
                              : 'View thread'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <div className="card-head">
              <div>
                <h2>Access to your account</h2>
                <p className="small muted">
                  Barakah support can only see your account if you allow it. Access is read-only,
                  ends by itself, and you can end it at any time. Every visit is in your audit log.
                </p>
              </div>
            </div>
            {grants.length === 0 ? (
              <p className="small muted">Barakah support has never asked to view your account.</p>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Asked by</th>
                      <th>Reason</th>
                      <th>For how long</th>
                      <th>Status</th>
                      <th>
                        <span className="visually-hidden">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {grants.map((g) => {
                      const b = grantBadge(g);
                      const pending = g.status === 'requested' && !g.revoked_at;
                      return (
                        <tr key={g.id}>
                          <td>
                            <strong>{g.staff_name}</strong>
                            <div className="small muted">
                              Barakah support · {when(g.created_at)}
                            </div>
                          </td>
                          <td>{g.reason}</td>
                          <td>
                            {g.duration_minutes} minutes
                            <div className="small muted">
                              {g.is_active
                                ? `Until ${when(g.expires_at)}`
                                : g.last_session_at
                                  ? `Viewed ${when(g.last_session_at)}`
                                  : pending
                                    ? `Answer by ${when(g.expires_at)}`
                                    : ''}
                            </div>
                          </td>
                          <td>
                            <Badge tone={b.tone}>{b.label}</Badge>
                          </td>
                          <td>
                            {canDecide && pending && (
                              <div className="actions" style={{ justifyContent: 'flex-end' }}>
                                <Button
                                  small
                                  variant="secondary"
                                  allowReadOnly
                                  disabled={deciding === g.id}
                                  onClick={() => void decide(g, 'deny')}
                                >
                                  Refuse
                                </Button>
                                <Button
                                  small
                                  allowReadOnly
                                  loading={deciding === g.id}
                                  onClick={() => void decide(g, 'approve')}
                                >
                                  Allow read-only access
                                </Button>
                              </div>
                            )}
                            {canDecide && g.is_active && !g.revoked_at && (
                              <div className="actions" style={{ justifyContent: 'flex-end' }}>
                                <Button
                                  small
                                  variant="danger"
                                  allowReadOnly
                                  loading={deciding === g.id}
                                  onClick={() => void decide(g, 'revoke')}
                                >
                                  End access now
                                </Button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      <Modal open={newOpen} onClose={() => setNewOpen(false)} title="New support ticket">
        <form onSubmit={createTicket} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Subject"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Brief summary of the issue"
          />
          <div className="form-row">
            <SelectField
              label="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="general">General</option>
              <option value="billing">Billing</option>
              <option value="technical">Technical</option>
              <option value="kyc">KYC &amp; Verification</option>
              <option value="funding">Halal Funding</option>
              <option value="vendor">Vendor Network</option>
            </SelectField>
            <SelectField
              label="Priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
            >
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </SelectField>
          </div>
          <TextAreaField
            label="Details"
            required
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setNewOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Submit ticket
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(activeTicket)}
        onClose={() => setActiveTicket(null)}
        title={`${activeTicket?.ticket_no ?? ''} · ${activeTicket?.subject ?? ''}`}
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
            {messages.map((m) => (
              <div
                key={m.id}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <strong>{m.sender_name}</strong>
                  <span className="small muted">{m.created_at.slice(0, 16).replace('T', ' ')}</span>
                </div>
                <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{m.body}</p>
              </div>
            ))}
          </div>
          {activeTicket &&
            (activeTicket.status === 'resolved' || activeTicket.status === 'closed') && (
              <TicketRating
                key={activeTicket.id}
                ticketId={activeTicket.id}
                rating={activeTicket.satisfaction_rating ?? null}
                comment={activeTicket.satisfaction_comment ?? null}
                onRated={() => {
                  void openThread(activeTicket);
                  void load();
                }}
              />
            )}
          {activeTicket?.status !== 'closed' && (
            <form onSubmit={sendReply} style={{ display: 'grid', gap: 10 }}>
              <TextAreaField
                label="Reply"
                required
                rows={3}
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
              />
              <div className="actions" style={{ justifyContent: 'flex-end' }}>
                <Button type="submit" loading={busy}>
                  Send reply
                </Button>
              </div>
            </form>
          )}
        </div>
      </Modal>
    </>
  );
}
