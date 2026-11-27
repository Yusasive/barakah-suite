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
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import type { Activity, CrmContact, Lead } from '@/lib/crm-types';
import { lagosToday } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

const fmtDue = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Lagos',
  });

export default function CrmActivitiesPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [status, setStatus] = useState<'open' | 'overdue' | 'done' | ''>('open');
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'call' | 'meeting' | 'task'>('task');
  const [subject, setSubject] = useState('');
  const [dueDate, setDueDate] = useState(lagosToday());
  const [dueTime, setDueTime] = useState('10:00');
  const [leadId, setLeadId] = useState('');
  const [contactId, setContactId] = useState('');
  const [notes, setNotes] = useState('');

  const q = useApi<{ activities: Activity[] }>('/crm/activities', {
    status: status || undefined,
  });
  const leadsQ = useApi<{ leads: Lead[] }>('/crm/leads');
  const contactsQ = useApi<{ contacts: CrmContact[] }>('/crm/contacts', { limit: 200 });

  const activities = q.data?.activities ?? [];

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/crm/activities', {
        method: 'POST',
        body: {
          kind,
          subject: subject.trim(),
          dueAt: `${dueDate}T${dueTime}:00+01:00`,
          leadId: leadId || null,
          contactId: contactId || null,
          notes: notes.trim() || undefined,
        },
      });
      toast('Activity scheduled');
      setOpen(false);
      setSubject('');
      setNotes('');
      await qc.invalidateQueries();
    });
  };

  const toggle = (a: Activity) =>
    void s.run(async () => {
      await api(`/crm/activities/${a.id}/complete`, {
        method: 'POST',
        body: { done: !a.completedAt },
      });
      toast(a.completedAt ? 'Marked open' : 'Completed');
      await qc.invalidateQueries();
    });

  return (
    <>
      <PageHead
        title="Activities"
        sub="Calls, meetings, and follow-up tasks linked to leads and contacts."
        actions={
          can('crm:lead:create') && (
            <Button onClick={() => setOpen(true)}>
              <Icon name="plus" size="sm" /> Schedule activity
            </Button>
          )
        }
      />

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        <div className="toolbar">
          <SelectField
            label="Filter"
            value={status}
            onChange={(e) => setStatus(e.target.value as 'open' | 'overdue' | 'done' | '')}
          >
            <option value="open">Open</option>
            <option value="overdue">Overdue</option>
            <option value="done">Completed</option>
            <option value="">All</option>
          </SelectField>
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : activities.length === 0 ? (
          <EmptyState icon="clock" title="No activities here">
            Schedule a call, meeting, or task so follow-ups never slip through the cracks.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Subject</th>
                  <th>Related to</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {activities.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Badge tone="neutral">{a.kind}</Badge>
                    </td>
                    <td>
                      <strong>{a.subject}</strong>
                      {a.notes && <div className="muted">{a.notes}</div>}
                    </td>
                    <td>{a.leadTitle ?? a.contactName ?? '—'}</td>
                    <td>{fmtDue(a.dueAt)}</td>
                    <td>
                      {a.completedAt ? (
                        <Badge tone="success">Done</Badge>
                      ) : a.overdue ? (
                        <Badge tone="danger">Overdue</Badge>
                      ) : (
                        <Badge tone="info">Open</Badge>
                      )}
                    </td>
                    <td className="num-col">
                      {can('crm:lead:edit') && (
                        <Button small variant="secondary" onClick={() => toggle(a)}>
                          {a.completedAt ? 'Reopen' : 'Mark done'}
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

      <Modal open={open} onClose={() => setOpen(false)} title="Schedule activity" error={s.message}>
        <form onSubmit={create}>
          <div className="form-grid">
            <SelectField
              label="Type"
              value={kind}
              onChange={(e) => setKind(e.target.value as 'call' | 'meeting' | 'task')}
            >
              <option value="task">Task</option>
              <option value="call">Call</option>
              <option value="meeting">Meeting</option>
            </SelectField>
            <TextField
              label="Subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Send revised quotation"
              required
            />
            <TextField
              label="Due date"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              required
            />
            <TextField
              label="Due time (Lagos)"
              type="time"
              value={dueTime}
              onChange={(e) => setDueTime(e.target.value)}
              required
            />
            <SelectField
              label="Lead (optional)"
              value={leadId}
              onChange={(e) => setLeadId(e.target.value)}
            >
              <option value="">None</option>
              {(leadsQ.data?.leads ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title} ({l.name})
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Contact (optional)"
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
            >
              <option value="">None</option>
              {(contactsQ.data?.contacts ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            <div className="full">
              <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save activity
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
