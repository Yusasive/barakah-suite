'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { Attachments } from '@/components/attachments';
import { StepTrail } from '@/components/list-kit';
import { api } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import {
  type Application,
  APPLICATION_STAGES,
  type ApplicationStatus,
  type Interview,
  STAGE_LABEL,
  STAGE_TONE,
} from '@/lib/talent-types';
import { useSubmit } from '@/lib/use-submit';

const PIPELINE: ApplicationStatus[] = [
  'received',
  'under_review',
  'shortlisted',
  'interview_scheduled',
  'interview_completed',
  'offer_extended',
  'hired',
];
const MODE: Record<string, string> = {
  in_person: 'In person',
  phone: 'Phone',
  video: 'Video call',
};
const REC: Record<string, string> = { hire: 'Hire', maybe: 'Maybe', no_hire: 'Do not hire' };
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    timeZone: 'Africa/Lagos',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

/** One applicant: everything they sent, where they are in the process, interviews and feedback, and hiring them. */
export default function ApplicationPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<Application>(`/hr/recruitment/applications/${id}`);
  const s = useSubmit();
  const [next, setNext] = useState<ApplicationStatus | ''>('');
  const [note, setNote] = useState('');
  const [notify, setNotify] = useState(true);
  const [scheduling, setScheduling] = useState(false);
  const [hiring, setHiring] = useState(false);
  const [rating, setRating] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  if (q.isPending) return <Skeleton lines={8} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That application was not found.' : q.error.message}
      </Alert>
    );
  const a = q.data;
  const edit = can('hr:recruitment:edit');
  const closed = ['hired', 'rejected', 'withdrawn'].includes(a.status) || Boolean(a.employeeId);
  const at = PIPELINE.indexOf(a.status);

  const move = (e: FormEvent) => {
    e.preventDefault();
    if (!next) return;
    void s.run(async () => {
      await api(`/hr/recruitment/applications/${id}/status`, {
        method: 'POST',
        body: { status: next, ...(note.trim() ? { note: note.trim() } : {}), notify },
      });
      await qc.invalidateQueries();
      toast(`Moved to ${STAGE_LABEL[next]}${notify ? '; the applicant has been e-mailed' : ''}`);
      setNext('');
      setNote('');
    });
  };
  const saveNotes = () =>
    void s.run(async () => {
      await api(`/hr/recruitment/applications/${id}`, {
        method: 'PATCH',
        body: {
          ...(rating !== null ? { rating: rating ? Number(rating) : null } : {}),
          ...(notes !== null ? { notes: notes.trim() || null } : {}),
        },
      });
      await qc.invalidateQueries();
      setRating(null);
      setNotes(null);
      toast('Saved');
    });
  const setInterview = (iv: Interview, status: 'completed' | 'cancelled') =>
    void s.run(async () => {
      await api(`/hr/recruitment/interviews/${iv.id}`, {
        method: 'PATCH',
        body: { status, notifyApplicant: status === 'cancelled' },
      });
      await qc.invalidateQueries();
      toast(
        status === 'completed'
          ? 'Interview marked as held'
          : 'Interview cancelled; the applicant has been told',
      );
    });

  return (
    <>
      <PageHead
        title={a.fullName}
        sub={`Applied for ${a.jobTitle} on ${showDate(String(a.submittedAt).slice(0, 10))}`}
        actions={
          <div className="actions">
            {edit && !closed && (
              <Button variant="secondary" onClick={() => setScheduling(true)}>
                Schedule interview
              </Button>
            )}
            {can('hr:recruitment:approve') &&
              can('hr:employee:create') &&
              !a.employeeId &&
              !['rejected', 'withdrawn'].includes(a.status) && (
                <Button onClick={() => setHiring(true)}>Make employee</Button>
              )}
            {a.employeeId && (
              <Link className="btn btn-primary" href={`/hr/employees/${a.employeeId}`}>
                Open employee profile
              </Link>
            )}
            <Link href={`/hr/recruitment/jobs/${a.jobId}`} className="btn btn-ghost">
              Back to the job
            </Link>
          </div>
        }
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {at >= 0 ? (
        <StepTrail steps={PIPELINE.map((p) => STAGE_LABEL[p])} at={at} label="Recruitment stage" />
      ) : (
        <Alert tone={a.status === 'rejected' ? 'danger' : 'info'}>
          This application is {STAGE_LABEL[a.status].toLowerCase()}.
        </Alert>
      )}

      <div className="cols-3-1">
        <div className="stack">
          <Card>
            <h2>Applicant</h2>
            <dl className="kv compact">
              <dt>E-mail</dt>
              <dd>
                <a className="link" href={`mailto:${a.email}`}>
                  {a.email}
                </a>
              </dd>
              <dt>Phone</dt>
              <dd>
                <a className="link" href={`tel:${a.phone.replace(/\s/g, '')}`}>
                  {a.phone}
                </a>
              </dd>
              <dt>Address</dt>
              <dd>{a.address}</dd>
              <dt>Education</dt>
              <dd className="prewrap">{a.education}</dd>
              <dt>Work experience</dt>
              <dd className="prewrap">{a.experience}</dd>
              {a.answers.map((x) => (
                <FragmentKV key={x.question} k={x.question} v={x.answer || '—'} />
              ))}
            </dl>
            {a.coverLetter && (
              <>
                <h3>Cover letter</h3>
                <p className="prewrap">{a.coverLetter}</p>
              </>
            )}
          </Card>
          <Attachments type="job_application_cv" id={a.id} canAdd={false} title="CV" />
          <Attachments
            type="job_application"
            id={a.id}
            canAdd={false}
            title="Supporting documents"
          />

          <Card>
            <h2>Interviews</h2>
            {a.interviews.length === 0 ? (
              <p className="muted">None scheduled.</p>
            ) : (
              <ul className="plan-list">
                {a.interviews.map((iv) => (
                  <li key={iv.id}>
                    <div className="plan-head">
                      <strong>{when(iv.scheduledAt)}</strong>
                      <Badge
                        tone={
                          iv.status === 'completed'
                            ? 'success'
                            : iv.status === 'cancelled'
                              ? 'neutral'
                              : 'info'
                        }
                      >
                        {iv.status}
                      </Badge>
                      <span className="muted small">
                        {MODE[iv.mode]} · {iv.durationMinutes} min
                        {iv.location ? ` · ${iv.location}` : ''}
                      </span>
                      {edit && iv.status === 'scheduled' && (
                        <span className="actions">
                          <Button
                            small
                            variant="ghost"
                            onClick={() => setInterview(iv, 'completed')}
                          >
                            Mark held
                          </Button>
                          <Button
                            small
                            variant="ghost"
                            onClick={() => setInterview(iv, 'cancelled')}
                          >
                            Cancel
                          </Button>
                        </span>
                      )}
                    </div>
                    <ul className="todo-list">
                      {iv.panel.map((p) => (
                        <li key={p.userId}>
                          <strong>{p.name}</strong>{' '}
                          {p.submittedAt ? (
                            <>
                              <Badge
                                tone={
                                  p.recommendation === 'hire'
                                    ? 'success'
                                    : p.recommendation === 'no_hire'
                                      ? 'danger'
                                      : 'warning'
                                }
                              >
                                {REC[p.recommendation ?? ''] ?? p.recommendation}
                              </Badge>{' '}
                              <span className="muted small">{p.rating}/5</span>
                              <p className="small">{p.feedback}</p>
                            </>
                          ) : (
                            <span className="muted small">no feedback yet</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="stack">
          {edit && !closed && (
            <Card>
              <h2>Move to</h2>
              <form onSubmit={move}>
                <SelectField
                  label="Stage"
                  value={next}
                  onChange={(e) => setNext(e.target.value as ApplicationStatus)}
                  required
                >
                  <option value="">Choose…</option>
                  {APPLICATION_STAGES.filter((x) => x.key !== a.status && x.key !== 'hired').map(
                    (x) => (
                      <option key={x.key} value={x.key}>
                        {x.label}
                      </option>
                    ),
                  )}
                </SelectField>
                <TextAreaField
                  label="Note"
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  hint="Kept in the history; included in the e-mail if you send one."
                />
                <label className="check">
                  <input
                    type="checkbox"
                    checked={notify}
                    onChange={(e) => setNotify(e.target.checked)}
                  />
                  E-mail the applicant
                </label>
                <Button type="submit" loading={s.pending} disabled={!next}>
                  Move
                </Button>
              </form>
              <p className="muted small">
                To hire, use “Make employee”: it records the hire and creates their employee profile
                together.
              </p>
            </Card>
          )}
          <Card>
            <h2>Assessment</h2>
            <SelectField
              label="Your rating"
              value={rating ?? (a.rating ? String(a.rating) : '')}
              onChange={(e) => setRating(e.target.value)}
              disabled={!edit}
            >
              <option value="">Not rated</option>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} / 5
                </option>
              ))}
            </SelectField>
            <TextAreaField
              label="Notes"
              rows={4}
              value={notes ?? a.notes ?? ''}
              onChange={(e) => setNotes(e.target.value)}
              disabled={!edit}
              hint="Seen only by recruitment staff."
            />
            {edit && (
              <Button
                variant="secondary"
                loading={s.pending}
                disabled={rating === null && notes === null}
                onClick={saveNotes}
              >
                Save
              </Button>
            )}
          </Card>
          <Card>
            <h2>History</h2>
            <ol className="timeline">
              {a.history.map((h, i) => (
                <li key={i}>
                  <strong>
                    {h.to ? (STAGE_LABEL[h.to as ApplicationStatus] ?? h.to) : 'Note'}
                  </strong>
                  <span className="muted small">
                    {' '}
                    {when(h.at)}
                    {h.by ? ` · ${h.by}` : ''}
                  </span>
                  {h.note && <p className="small">{h.note}</p>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>

      <ScheduleModal open={scheduling} onClose={() => setScheduling(false)} applicationId={a.id} />
      {hiring && <HireModal application={a} onClose={() => setHiring(false)} />}
    </>
  );
}

function FragmentKV({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd className="prewrap">{v}</dd>
    </>
  );
}

function ScheduleModal({
  open,
  onClose,
  applicationId,
}: {
  open: boolean;
  onClose: () => void;
  applicationId: string;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const s = useSubmit();
  const team = useApi<{ people: Array<{ userId: string; name: string }> }>(
    '/hr/recruitment/team',
    undefined,
    { enabled: open },
  );
  const [date, setDate] = useState('');
  const [time, setTime] = useState('10:00');
  const [duration, setDuration] = useState('45');
  const [mode, setMode] = useState('in_person');
  const [location, setLocation] = useState('');
  const [panel, setPanel] = useState<string[]>([]);
  const [notify, setNotify] = useState(true);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api(`/hr/recruitment/applications/${applicationId}/interviews`, {
        method: 'POST',
        body: {
          // Lagos time, which is what everyone in the company reads
          scheduledAt: `${date}T${time}:00+01:00`,
          durationMinutes: Number(duration) || 45,
          mode,
          location: location.trim() || null,
          interviewerIds: panel,
          notifyApplicant: notify,
        },
      });
      await qc.invalidateQueries();
      toast(
        notify
          ? 'Interview scheduled; the applicant and the panel have been told'
          : 'Interview scheduled; the panel has been told',
      );
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title="Schedule an interview" wide error={s.message}>
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <div className="form-grid">
          <TextField
            label="Date"
            type="date"
            min={lagosToday()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
          <TextField
            label="Time (Lagos)"
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            required
          />
          <SelectField label="How" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="in_person">In person</option>
            <option value="phone">Phone</option>
            <option value="video">Video call</option>
          </SelectField>
          <TextField
            label="Length (minutes)"
            inputMode="numeric"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
          />
          <div className="full">
            <TextField
              label={
                mode === 'video'
                  ? 'Meeting link'
                  : mode === 'phone'
                    ? 'Number to call, or who calls'
                    : 'Where'
              }
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </div>
          <fieldset className="full plain-fieldset">
            <legend className="label">Interviewers</legend>
            <div className="check-grid">
              {(team.data?.people ?? []).map((p) => (
                <label className="check" key={p.userId}>
                  <input
                    type="checkbox"
                    checked={panel.includes(p.userId)}
                    onChange={(e) =>
                      setPanel((x) =>
                        e.target.checked ? [...x, p.userId] : x.filter((y) => y !== p.userId),
                      )
                    }
                  />
                  {p.name}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="check full">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            E-mail the invitation to the applicant
          </label>
        </div>
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending} disabled={panel.length === 0}>
            Schedule
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function HireModal({ application: a, onClose }: { application: Application; onClose: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const s = useSubmit();
  const depts = useApi<{ departments: Array<{ id: string; name: string; isActive: boolean }> }>(
    '/hr/departments',
  );
  const desigs = useApi<{ designations: Array<{ id: string; name: string; isActive: boolean }> }>(
    '/hr/designations',
  );
  const emps = useApi<{ employees: Array<{ id: string; fullName: string; staffNo: string }> }>(
    '/hr/employees',
    { status: 'active', limit: 200 },
  );
  const [f, setF] = useState({
    staffNo: '',
    departmentId: a.jobDepartmentId ?? '',
    designationId: '',
    managerId: '',
    employmentType: ['full_time', 'part_time', 'contract'].includes(a.jobEmploymentType)
      ? a.jobEmploymentType
      : 'contract',
    hireDate: lagosToday(),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const r = await api<{ employeeId: string; staffNo: string }>(
        `/hr/recruitment/applications/${a.id}/hire`,
        {
          method: 'POST',
          body: {
            ...(f.staffNo.trim() ? { staffNo: f.staffNo.trim() } : {}),
            departmentId: f.departmentId || null,
            designationId: f.designationId || null,
            managerId: f.managerId || null,
            employmentType: f.employmentType,
            hireDate: f.hireDate,
          },
        },
      );
      await qc.invalidateQueries();
      toast(
        `${a.fullName} is now employee ${r.staffNo}, onboarding. Complete their profile, then set them to Active.`,
      );
      router.push(`/hr/employees/${r.employeeId}`);
    });
  };
  return (
    <Modal open onClose={onClose} title={`Make ${a.fullName} an employee`} wide error={s.message}>
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <p className="muted small">
          Their name, e-mail, phone and address are carried over. The profile starts as{' '}
          <b>Onboarding</b>: add the shift, bank and next of kin, then set it to Active.
        </p>
        <div className="form-grid">
          <TextField
            label="Staff number"
            value={f.staffNo}
            onChange={set('staffNo')}
            hint="Blank: the next EMP- number."
          />
          <TextField
            label="Start date"
            type="date"
            value={f.hireDate}
            onChange={set('hireDate')}
            required
          />
          <SelectField label="Department" value={f.departmentId} onChange={set('departmentId')}>
            <option value="">None</option>
            {(depts.data?.departments ?? [])
              .filter((d) => d.isActive)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </SelectField>
          <SelectField label="Designation" value={f.designationId} onChange={set('designationId')}>
            <option value="">None</option>
            {(desigs.data?.designations ?? [])
              .filter((d) => d.isActive)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </SelectField>
          <SelectField label="Reports to" value={f.managerId} onChange={set('managerId')}>
            <option value="">Nobody yet</option>
            {(emps.data?.employees ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName} ({m.staffNo})
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Employment type"
            value={f.employmentType}
            onChange={set('employmentType')}
          >
            <option value="full_time">Full time</option>
            <option value="part_time">Part time</option>
            <option value="contract">Contract</option>
          </SelectField>
        </div>
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            Make employee
          </Button>
        </div>
      </form>
    </Modal>
  );
}
