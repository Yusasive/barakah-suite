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
  TextAreaField,
  TextField,
  type Tone,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { act, get } from '@/lib/api';
import { count, daysUntil, showDate } from '@/lib/format';

interface Prospect {
  id: string;
  business_name: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  stage: Stage;
  next_action: string | null;
  next_action_date: string | null;
  notes: string | null;
  updated_at: string;
}
type Stage = 'prospect' | 'contacted' | 'demo' | 'registered' | 'onboarded' | 'paying' | 'lost';

/** the stages in the order a lead moves through them, in a partner's words */
const STAGES: Array<{ key: Stage; label: string; tone: Tone; hint: string }> = [
  { key: 'prospect', label: 'New lead', tone: 'neutral', hint: 'Not contacted yet' },
  { key: 'contacted', label: 'Contacted', tone: 'info', hint: 'You have spoken to them' },
  { key: 'demo', label: 'Demo booked', tone: 'info', hint: 'Showing them Barakah Suite' },
  { key: 'registered', label: 'Signed up', tone: 'warning', hint: 'Account made, not set up' },
  { key: 'onboarded', label: 'Set up', tone: 'success', hint: 'Using it, not paying yet' },
  { key: 'paying', label: 'Paying', tone: 'success', hint: 'Paying for a plan: you earn' },
  { key: 'lost', label: 'Lost', tone: 'danger', hint: 'Decided not to go ahead' },
];
const stageOf = (k: Stage) => STAGES.find((s) => s.key === k) ?? STAGES[0]!;
const nextStage = (k: Stage) => {
  const i = STAGES.findIndex((s) => s.key === k);
  return k === 'lost' || k === 'paying' ? null : (STAGES[i + 1] ?? null);
};

/** when the next step is due, as a badge when it needs attention */
function Due({ day }: { day: string | null }) {
  const d = daysUntil(day);
  if (d === null) return null;
  if (d < 0) return <Badge tone="danger">{`Overdue by ${count(-d, 'day')}`}</Badge>;
  if (d === 0) return <Badge tone="warning">Today</Badge>;
  if (d === 1) return <Badge tone="info">Tomorrow</Badge>;
  return <span className="small muted">{showDate(day)}</span>;
}

const EMPTY = {
  businessName: '',
  contactName: '',
  contactEmail: '',
  contactPhone: '',
  stage: 'prospect' as Stage,
  nextAction: '',
  nextActionDate: '',
  notes: '',
};

export default function PartnerPipelinePage() {
  const toast = useToast();
  const [rows, setRows] = useState<Prospect[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Stage | 'all'>('all');
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Prospect | null>(null);
  const [f, setF] = useState(EMPTY);
  const [removing, setRemoving] = useState<Prospect | null>(null);
  const [deleting, setDeleting] = useState(false);
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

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

  // what needs doing first: overdue follow-ups, then the soonest, then the rest; lost leads last
  const sorted = useMemo(() => {
    const due = (p: Prospect) => daysUntil(p.next_action_date) ?? Number.POSITIVE_INFINITY;
    return [...(rows ?? [])].sort(
      (a, b) =>
        Number(a.stage === 'lost') - Number(b.stage === 'lost') ||
        due(a) - due(b) ||
        a.business_name.localeCompare(b.business_name),
    );
  }, [rows]);
  const shown = filter === 'all' ? sorted : sorted.filter((p) => p.stage === filter);
  const counts = useMemo(() => {
    const c = new Map<Stage, number>();
    for (const p of rows ?? []) c.set(p.stage, (c.get(p.stage) ?? 0) + 1);
    return c;
  }, [rows]);
  const overdue = (rows ?? []).filter(
    (p) => p.stage !== 'lost' && (daysUntil(p.next_action_date) ?? 0) < 0,
  ).length;

  function startNew() {
    setEditing(null);
    setF(EMPTY);
    setOpen(true);
  }

  function startEdit(p: Prospect) {
    setEditing(p);
    setF({
      businessName: p.business_name,
      contactName: p.contact_name ?? '',
      contactEmail: p.contact_email ?? '',
      contactPhone: p.contact_phone ?? '',
      stage: p.stage,
      nextAction: p.next_action ?? '',
      nextActionDate: p.next_action_date ?? '',
      notes: p.notes ?? '',
    });
    setOpen(true);
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!f.businessName.trim()) return;
    setSaving(true);
    try {
      const payload = {
        businessName: f.businessName.trim(),
        contactName: f.contactName.trim() || undefined,
        contactEmail: f.contactEmail.trim() || undefined,
        contactPhone: f.contactPhone.trim() || undefined,
        stage: f.stage,
        nextAction: f.nextAction.trim() || undefined,
        nextActionDate: f.nextActionDate || undefined,
        notes: f.notes.trim() || undefined,
      };
      if (editing) {
        await act('PATCH', `/partner/prospects/${editing.id}`, payload);
        toast(`${payload.businessName} updated`, 'success');
      } else {
        await act('POST', '/partner/prospects', payload);
        toast(`${payload.businessName} added to your pipeline`, 'success');
      }
      setOpen(false);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setSaving(false);
    }
  }

  async function advance(p: Prospect, to: Stage) {
    await act('PATCH', `/partner/prospects/${p.id}`, { stage: to });
    toast(`${p.business_name}: ${stageOf(to).label}`, 'success');
    await load();
  }

  async function onDelete() {
    if (!removing) return;
    setDeleting(true);
    try {
      await act('DELETE', `/partner/prospects/${removing.id}`);
      toast(`${removing.business_name} removed`, 'success');
      setRemoving(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <PageHead
        title="My customers"
        sub="Every business you are talking to, from first contact to paying customer."
        actions={
          <Button onClick={startNew}>
            <Icon name="plus" size="sm" /> Add a lead
          </Button>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {overdue > 0 && (
        <Alert tone="warning">
          <span>
            <strong>{count(overdue, 'follow-up')} overdue.</strong> They are at the top of the list.
          </span>
        </Alert>
      )}

      {rows && rows.length > 0 && (
        <div className="ph-filter" role="group" aria-label="Show leads at a stage">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            All <span className="ph-count">{rows.length}</span>
          </button>
          {STAGES.filter((s) => counts.get(s.key)).map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={filter === s.key}
              onClick={() => setFilter(s.key)}
            >
              {s.label} <span className="ph-count">{counts.get(s.key)}</span>
            </button>
          ))}
        </div>
      )}

      <Card>
        {!rows ? (
          <Skeleton lines={5} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon="users"
            title="No leads yet"
            action={
              <Button onClick={startNew}>
                <Icon name="plus" size="sm" /> Add your first lead
              </Button>
            }
          >
            Note down each business you talk to, with the next thing to do and when. Overdue
            follow-ups rise to the top, so nobody is forgotten.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <caption className="visually-hidden">Your leads</caption>
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Stage</th>
                  <th>Next step</th>
                  <th className="num-col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => {
                  const st = stageOf(p.stage);
                  const next = nextStage(p.stage);
                  return (
                    <tr key={p.id}>
                      <td data-label="Business">
                        <strong>{p.business_name}</strong>
                        {(p.contact_name || p.contact_phone || p.contact_email) && (
                          <div className="small muted">
                            {[p.contact_name, p.contact_phone, p.contact_email]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </td>
                      <td data-label="Stage">
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </td>
                      <td data-label="Next step">
                        <div>{p.next_action ?? <span className="muted">Nothing planned</span>}</div>
                        <Due day={p.next_action_date} />
                        {p.notes && <div className="small muted ph-note">{p.notes}</div>}
                      </td>
                      <td data-label="" className="num-col">
                        <RowActions
                          title={p.business_name}
                          sub={st.label}
                          actions={[
                            { label: 'Edit details', icon: 'pencil', onSelect: () => startEdit(p) },
                            {
                              label: next ? `Move to ${next.label}` : 'Move on',
                              icon: 'arrow-right',
                              hidden: !next,
                              onSelect: () => (next ? advance(p, next.key) : undefined),
                            },
                            {
                              label: 'Mark as lost',
                              icon: 'x',
                              hidden: p.stage === 'lost' || p.stage === 'paying',
                              onSelect: () => advance(p, 'lost'),
                            },
                            {
                              label: 'Delete',
                              icon: 'x',
                              danger: true,
                              onSelect: () => setRemoving(p),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={open}
        title={editing ? `Edit ${editing.business_name}` : 'Add a lead'}
        onClose={() => setOpen(false)}
      >
        <form onSubmit={onSave} className="stack-form" noValidate>
          <TextField
            label="Business name"
            value={f.businessName}
            onChange={set('businessName')}
            required
            autoFocus
          />
          <div className="form-grid">
            <TextField
              label="Contact person"
              value={f.contactName}
              onChange={set('contactName')}
              hint="Optional."
            />
            <TextField
              label="Phone"
              type="tel"
              value={f.contactPhone}
              onChange={set('contactPhone')}
              hint="Optional. For example +234 803 000 0000"
            />
          </div>
          <TextField
            label="Email"
            type="email"
            value={f.contactEmail}
            onChange={set('contactEmail')}
            hint="Optional."
          />
          <SelectField
            label="Stage"
            value={f.stage}
            onChange={set('stage')}
            hint={stageOf(f.stage).hint}
          >
            {STAGES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </SelectField>
          <div className="form-grid">
            <TextField
              label="Next step"
              value={f.nextAction}
              onChange={set('nextAction')}
              placeholder="Book a demo"
            />
            <TextField
              label="By when"
              type="date"
              value={f.nextActionDate}
              onChange={set('nextActionDate')}
            />
          </div>
          <TextAreaField label="Notes" value={f.notes} onChange={set('notes')} hint="Optional." />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving} disabled={!f.businessName.trim()}>
              {editing ? 'Save changes' : 'Add lead'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={removing !== null}
        title={`Delete ${removing?.business_name ?? 'this lead'}?`}
        onClose={() => setRemoving(null)}
      >
        <p>
          The lead and its notes are removed from your list. This cannot be undone. If they simply
          decided not to go ahead, mark them as lost instead.
        </p>
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={() => setRemoving(null)}>
            Keep it
          </Button>
          <Button variant="danger" loading={deleting} onClick={() => void onDelete()}>
            Delete
          </Button>
        </div>
      </Modal>
    </>
  );
}
