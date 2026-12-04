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
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Ticket {
  id: string;
  ticket_no: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  created_at: string;
  updated_at: string;
}

interface AccessGrant {
  id: string;
  staff_name: string;
  reason: string;
  scope: string;
  expires_at: string;
  revoked_at: string | null;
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
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [grants, setGrants] = useState<AccessGrant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
    setError(null);
    setLoading(true);
    try {
      const res = await api<{ tickets: Ticket[]; accessGrants: AccessGrant[] }>('/support/tickets');
      setTickets(res.tickets);
      setGrants(res.accessGrants);
    } catch (err) {
      setError((err as Error).message);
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
        sub="Open support requests with Mtech Platform Support and monitor any active read-only troubleshooting grants."
        actions={<Button onClick={() => setNewOpen(true)}>New support ticket</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && <Skeleton lines={5} />}

      {!loading && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title="Your Support Tickets">
            {tickets.length === 0 ? (
              <EmptyState title="No support tickets">
                Need help with billing, KYC, or module setup? Open a ticket anytime.
              </EmptyState>
            ) : (
              <div className="table-wrap">
                <table>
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
                            View thread
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Logged Support Access Grants">
            {grants.length === 0 ? (
              <p className="small muted">No platform support staff have accessed your workspace.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Support Staff</th>
                      <th>Scope</th>
                      <th>Reason</th>
                      <th>Expires</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {grants.map((g) => (
                      <tr key={g.id}>
                        <td>
                          <strong>{g.staff_name}</strong>
                        </td>
                        <td>{g.scope}</td>
                        <td>{g.reason}</td>
                        <td>{g.expires_at.slice(0, 16).replace('T', ' ')}</td>
                        <td>
                          <Badge tone={g.revoked_at ? 'neutral' : 'info'}>
                            {g.revoked_at ? 'Revoked' : 'Logged grant'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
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
