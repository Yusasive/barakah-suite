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
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, get } from '@/lib/api';

interface TicketRow {
  id: string;
  subject: string;
  category: string;
  message: string;
  status: string;
  priority: string;
  admin_reply: string | null;
  created_at: string;
}

interface AlertRow {
  id: string;
  kind: string;
  title: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

export default function PartnerSupportPage() {
  const toast = useToast();
  const [tickets, setTickets] = useState<TicketRow[] | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('general');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await get<{ tickets: TicketRow[]; alerts: AlertRow[] }>('/partner/support');
      setTickets(res.tickets);
      setAlerts(res.alerts);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function onCreateTicket(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/partner/support/tickets', {
        subject: subject.trim(),
        category,
        message: message.trim(),
      });
      toast('Support ticket submitted to Partner Operations', 'success');
      setOpen(false);
      setSubject('');
      setMessage('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function markRead(id: string) {
    await act('POST', `/partner/support/alerts/${id}/read`, {}).catch(() => undefined);
    await load();
  }

  return (
    <>
      <PageHead
        title="Support & Alerts"
        sub="Renewal reminders, commission & KYC updates, campaign notices, and direct Partner Support tickets."
        actions={<Button onClick={() => setOpen(true)}>New support ticket</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <div style={{ display: 'grid', gap: 16 }}>
        <Card title="Alerts & Notifications">
          {!alerts ? (
            <Skeleton lines={4} />
          ) : alerts.length === 0 ? (
            <EmptyState icon="bell" title="No alerts yet" />
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {alerts.map((a) => (
                <div
                  key={a.id}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: '1px solid var(--border, #e5e7eb)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 12,
                    alignItems: 'flex-start',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <Badge tone="neutral">{a.kind}</Badge>
                      <strong>{a.title}</strong>
                      <span className="small muted">
                        {new Date(a.created_at).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="small muted" style={{ margin: '6px 0 0' }}>
                      {a.body}
                    </p>
                  </div>
                  {!a.read_at && (
                    <Button small variant="secondary" onClick={() => markRead(a.id)}>
                      Mark read
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="My Support Tickets">
          {!tickets ? (
            <Skeleton lines={4} />
          ) : tickets.length === 0 ? (
            <EmptyState icon="life-buoy" title="No support tickets opened yet" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Admin Response</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.map((tk) => (
                    <tr key={tk.id}>
                      <td>
                        <strong>{tk.subject}</strong>
                        <div className="small muted">{tk.message}</div>
                      </td>
                      <td style={{ textTransform: 'capitalize' }}>{tk.category}</td>
                      <td>
                        <StatusBadge status={tk.status} />
                      </td>
                      <td className="small">{tk.admin_reply ?? 'Awaiting Partner Support'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Modal open={open} title="Open Partner Support Ticket" onClose={() => setOpen(false)}>
        <form onSubmit={onCreateTicket} className="stack-form">
          <SelectField
            label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="general">General</option>
            <option value="commission">Commission</option>
            <option value="payout">Payout</option>
            <option value="kyc">KYC &amp; Onboarding</option>
            <option value="attribution">Customer Attribution</option>
            <option value="technical">Technical</option>
          </SelectField>
          <TextField
            label="Subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            required
          />
          <TextField
            label="Message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Submit ticket
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
