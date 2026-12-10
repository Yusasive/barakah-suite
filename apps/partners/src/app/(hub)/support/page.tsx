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
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  type Tone,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, get } from '@/lib/api';
import { showDate } from '@/lib/format';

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

/** what each kind of message is about, and the icon it shows with */
const KIND: Record<string, [string, string]> = {
  renewal: ['Renewal', 'calendar'],
  commission: ['Commission', 'coins'],
  payout: ['Payout', 'banknote'],
  kyc: ['Your account', 'shield-check'],
  training: ['Training', 'sparkles'],
  campaign: ['News', 'send'],
  release: ['What is new', 'sparkles'],
};

const TOPICS: Array<[string, string]> = [
  ['general', 'Something else'],
  ['commission', 'My commission'],
  ['payout', 'A withdrawal or payment'],
  ['kyc', 'My account or identity check'],
  ['attribution', 'A business not credited to me'],
  ['technical', 'Something is not working'],
];
const topic = (k: string) => TOPICS.find(([v]) => v === k)?.[1] ?? k;

const STATUS: Record<string, [string, Tone]> = {
  open: ['Waiting for us', 'warning'],
  in_progress: ['We are on it', 'info'],
  resolved: ['Answered', 'success'],
  closed: ['Closed', 'neutral'],
};

export default function PartnerSupportPage() {
  const toast = useToast();
  const [tickets, setTickets] = useState<TicketRow[] | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('general');
  const [message, setMessage] = useState('');
  const [tried, setTried] = useState(false);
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

  const subjectOk = subject.trim().length >= 3;
  const messageOk = message.trim().length >= 10;

  async function onCreateTicket(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!subjectOk || !messageOk) return;
    setBusy(true);
    try {
      await act('POST', '/partner/support/tickets', {
        subject: subject.trim(),
        category,
        message: message.trim(),
      });
      toast('Sent. Our partner team will reply here.', 'success');
      setOpen(false);
      setSubject('');
      setMessage('');
      setTried(false);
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

  const unread = (alerts ?? []).filter((a) => !a.read_at).length;

  return (
    <>
      <PageHead
        title="Messages and help"
        sub="News from Barakah about your account and commission, and your questions to our partner team."
        actions={
          <Button onClick={() => setOpen(true)}>
            <Icon name="life-buoy" size="sm" /> Ask for help
          </Button>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <Card>
        <div className="card-head">
          <h2>Messages from Barakah</h2>
          {unread > 0 && <Badge tone="info">{unread} new</Badge>}
        </div>
        {!alerts ? (
          <Skeleton lines={4} />
        ) : alerts.length === 0 ? (
          <EmptyState icon="bell" title="No messages yet">
            Updates about your account, commission and renewals arrive here.
          </EmptyState>
        ) : (
          <ul className="ph-messages">
            {alerts.map((a) => {
              const [kind, icon] = KIND[a.kind] ?? [a.kind, 'bell'];
              return (
                <li key={a.id} className={a.read_at ? undefined : 'unread'}>
                  <span className="ph-msg-icon" aria-hidden="true">
                    <Icon name={icon} size="sm" />
                  </span>
                  <div className="ph-msg-body">
                    <div className="ph-msg-head">
                      <strong>
                        {!a.read_at && <span className="visually-hidden">New: </span>}
                        {a.title}
                      </strong>
                      <span className="small muted">
                        {kind} · {showDate(a.created_at)}
                      </span>
                    </div>
                    <p>{a.body}</p>
                  </div>
                  {!a.read_at && (
                    <Button small variant="ghost" onClick={() => void markRead(a.id)}>
                      Mark as read
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Your questions">
        {!tickets ? (
          <Skeleton lines={4} />
        ) : tickets.length === 0 ? (
          <EmptyState
            icon="life-buoy"
            title="No questions yet"
            action={
              <Button variant="secondary" onClick={() => setOpen(true)}>
                Ask for help
              </Button>
            }
          >
            Stuck on something? Ask our partner team, and the answer appears here.
          </EmptyState>
        ) : (
          <ul className="ph-tickets">
            {tickets.map((tk) => {
              const [label, tone] = STATUS[tk.status] ?? [tk.status, 'neutral' as Tone];
              return (
                <li key={tk.id}>
                  <div className="ph-msg-head">
                    <strong>{tk.subject}</strong>
                    <Badge tone={tone}>{label}</Badge>
                  </div>
                  <span className="small muted">
                    {topic(tk.category)} · sent {showDate(tk.created_at)}
                  </span>
                  <p>{tk.message}</p>
                  {tk.admin_reply && (
                    <div className="ph-reply">
                      <span className="small">
                        <strong>Barakah partner team</strong>
                      </span>
                      <p>{tk.admin_reply}</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Modal open={open} title="Ask our partner team" onClose={() => setOpen(false)}>
        <form onSubmit={onCreateTicket} className="stack-form" noValidate>
          <SelectField
            label="It is about"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {TOPICS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            required
            maxLength={160}
            error={tried && !subjectOk ? 'Give it a short subject.' : undefined}
          />
          <TextAreaField
            label="Your question"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            required
            maxLength={2000}
            hint="Include names, amounts and dates where they help."
            error={
              tried && !messageOk ? 'Please say a little more (at least 10 characters).' : undefined
            }
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Send
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
