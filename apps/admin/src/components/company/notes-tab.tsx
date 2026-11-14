'use client';
import {
  Badge,
  Button,
  Card,
  Icon,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useEffect, useState } from 'react';
import { act, ApiError, get } from '@/lib/api';
import { day, when } from '@/lib/companies';
import type { CompanyDetail } from '@/lib/company-detail';

interface StaffRow {
  id: string;
  name: string;
}

/** Notes, tags, follow-ups and who looks after this business. For staff only: the business never sees any of it. */
export function NotesTab({ detail: d, reload }: { detail: CompanyDetail; reload: () => void }) {
  const toast = useToast();
  const base = `/admin/companies/${d.company.id}`;
  const canWrite = d.permissions.includes('notes:write');
  const [note, setNote] = useState('');
  const [tags, setTags] = useState(d.tools.tags.join(', '));
  const [dueOn, setDueOn] = useState('');
  const [fuNote, setFuNote] = useState('');
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    get<{ staff: StaffRow[] }>('/admin/companies/facets')
      .then((r) => setStaff(r.staff))
      .catch(() => setStaff([]));
  }, []);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try {
      await fn();
      toast(ok);
      reload();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'That did not work. Please try again.', 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="two-col">
        <Card title="Who looks after this business">
          {canWrite ? (
            <SelectField
              label="Staff owner"
              value={d.tools.assignee?.id ?? ''}
              disabled={busy}
              onChange={(e) =>
                run(
                  () => act('PUT', `${base}/assignee`, { staffId: e.target.value || null }),
                  'Saved',
                )
              }
            >
              <option value="">Nobody</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectField>
          ) : (
            <p>{d.tools.assignee?.name ?? 'Nobody yet.'}</p>
          )}
        </Card>
        <Card title="Tags">
          <div className="chips">
            {d.tools.tags.length === 0 && <span className="muted">No tags.</span>}
            {d.tools.tags.map((t) => (
              <Badge key={t}>{t}</Badge>
            ))}
          </div>
          {canWrite && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  () =>
                    act('PUT', `${base}/tags`, {
                      tags: tags
                        .split(',')
                        .map((t) => t.trim())
                        .filter(Boolean),
                    }),
                  'Tags saved',
                );
              }}
            >
              <TextField
                label="Edit tags"
                hint="Separate with commas. Up to 10, letters and numbers."
                value={tags}
                onChange={(e) => setTags(e.target.value)}
              />
              <Button type="submit" small variant="secondary" loading={busy}>
                Save tags
              </Button>
            </form>
          )}
        </Card>
      </div>

      <Card title="Follow-ups">
        {d.tools.followups.length === 0 ? (
          <p className="muted">Nothing to follow up.</p>
        ) : (
          <ul className="list">
            {d.tools.followups.map((f) => (
              <li key={f.id}>
                <span>
                  <strong>{day(f.dueOn)}</strong>: {f.note}
                  {f.assignedTo && <span className="muted small"> ({f.assignedTo.name})</span>}
                </span>
                {f.done ? (
                  <Badge tone="success">Done</Badge>
                ) : (
                  canWrite && (
                    <Button
                      type="button"
                      small
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        run(() => act('POST', `${base}/followups/${f.id}/done`), 'Marked done')
                      }
                    >
                      <Icon name="check" size="sm" /> Done
                    </Button>
                  )
                )}
              </li>
            ))}
          </ul>
        )}
        {canWrite && (
          <form
            className="toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await act('POST', `${base}/followups`, { dueOn, note: fuNote });
                setDueOn('');
                setFuNote('');
              }, 'Follow-up added');
            }}
          >
            <TextField
              label="Due on"
              type="date"
              value={dueOn}
              required
              onChange={(e) => setDueOn(e.target.value)}
            />
            <TextField
              label="What to do"
              grow
              value={fuNote}
              maxLength={300}
              required
              onChange={(e) => setFuNote(e.target.value)}
            />
            <Button type="submit" variant="secondary" loading={busy}>
              Add
            </Button>
          </form>
        )}
      </Card>

      <Card title="Internal notes">
        {canWrite && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await act('POST', `${base}/notes`, { body: note });
                setNote('');
              }, 'Note added');
            }}
          >
            <TextAreaField
              label="Add a note"
              rows={3}
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button type="submit" small loading={busy} disabled={!note.trim()}>
              Add note
            </Button>
          </form>
        )}
        {d.tools.notes.length === 0 ? (
          <p className="muted">No notes yet.</p>
        ) : (
          <ul className="list">
            {d.tools.notes.map((n) => (
              <li key={n.id}>
                <span>
                  <strong>{n.by}</strong>: {n.body}
                </span>
                <span className="muted small">{when(n.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
