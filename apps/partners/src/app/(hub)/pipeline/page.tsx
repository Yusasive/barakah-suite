'use client';

import {
  Alert,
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

interface Prospect {
  id: string;
  business_name: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  stage: 'prospect' | 'contacted' | 'demo' | 'registered' | 'onboarded' | 'paying' | 'lost';
  next_action: string | null;
  next_action_date: string | null;
  notes: string | null;
  updated_at: string;
}

const STAGES: Prospect['stage'][] = [
  'prospect',
  'contacted',
  'demo',
  'registered',
  'onboarded',
  'paying',
  'lost',
];

export default function PartnerPipelinePage() {
  const toast = useToast();
  const [rows, setRows] = useState<Prospect[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Prospect | null>(null);
  const [businessName, setBusinessName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [stage, setStage] = useState<Prospect['stage']>('prospect');
  const [nextAction, setNextAction] = useState('');
  const [nextActionDate, setNextActionDate] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await get<{ prospects: Prospect[] }>('/partner/prospects');
      setRows(res.prospects);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function startNew() {
    setEditing(null);
    setBusinessName('');
    setContactName('');
    setContactEmail('');
    setContactPhone('');
    setStage('prospect');
    setNextAction('');
    setNextActionDate('');
    setNotes('');
    setOpen(true);
  }

  function startEdit(p: Prospect) {
    setEditing(p);
    setBusinessName(p.business_name);
    setContactName(p.contact_name ?? '');
    setContactEmail(p.contact_email ?? '');
    setContactPhone(p.contact_phone ?? '');
    setStage(p.stage);
    setNextAction(p.next_action ?? '');
    setNextActionDate(p.next_action_date ?? '');
    setNotes(p.notes ?? '');
    setOpen(true);
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        businessName: businessName.trim(),
        contactName: contactName.trim() || undefined,
        contactEmail: contactEmail.trim() || undefined,
        contactPhone: contactPhone.trim() || undefined,
        stage,
        nextAction: nextAction.trim() || undefined,
        nextActionDate: nextActionDate || undefined,
        notes: notes.trim() || undefined,
      };
      if (editing) {
        await act('PATCH', `/partner/prospects/${editing.id}`, payload);
        toast('Prospect updated', 'success');
      } else {
        await act('POST', '/partner/prospects', payload);
        toast('Prospect added to pipeline', 'success');
      }
      setOpen(false);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(id: string) {
    setBusy(true);
    try {
      await act('DELETE', `/partner/prospects/${id}`);
      toast('Prospect removed', 'success');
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
        title="My Customers / Pipeline"
        sub="Manage prospects from initial outreach through demo, registration, onboarding, and paid subscription."
        actions={<Button onClick={startNew}>Add prospect</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <Card>
        {!rows ? (
          <Skeleton lines={5} />
        ) : rows.length === 0 ? (
          <EmptyState icon="users" title="Your pipeline is empty">
            Add your first prospective business to track follow-ups, demos, and conversions.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Contact</th>
                  <th>Stage</th>
                  <th>Next Action</th>
                  <th>Notes</th>
                  <th className="num-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.business_name}</strong>
                    </td>
                    <td>
                      <div>{p.contact_name ?? '—'}</div>
                      <div className="small muted">
                        {[p.contact_email, p.contact_phone].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={p.stage} />
                    </td>
                    <td>
                      <div>{p.next_action ?? '—'}</div>
                      {p.next_action_date && (
                        <div className="small muted">{p.next_action_date}</div>
                      )}
                    </td>
                    <td className="small muted">{p.notes ?? '—'}</td>
                    <td className="num-col">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        <Button small variant="secondary" onClick={() => startEdit(p)}>
                          Edit
                        </Button>
                        <Button
                          small
                          variant="danger"
                          loading={busy}
                          onClick={() => onDelete(p.id)}
                        >
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={open}
        title={editing ? `Edit ${editing.business_name}` : 'Add Prospect'}
        onClose={() => setOpen(false)}
      >
        <form onSubmit={onSave} className="stack-form">
          <TextField
            label="Business name"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            required
          />
          <TextField
            label="Contact person"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
          />
          <TextField
            label="Contact email"
            type="email"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
          />
          <TextField
            label="Contact phone"
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
          />
          <SelectField
            label="Pipeline stage"
            value={stage}
            onChange={(e) => setStage(e.target.value as Prospect['stage'])}
          >
            {STAGES.map((s) => (
              <option key={s} value={s}>
                {s.charAt(0).toUpperCase() + s.slice(1)}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Next action"
            value={nextAction}
            onChange={(e) => setNextAction(e.target.value)}
            placeholder="Schedule product demo"
          />
          <TextField
            label="Next action date"
            type="date"
            value={nextActionDate}
            onChange={(e) => setNextActionDate(e.target.value)}
          />
          <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save prospect
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
