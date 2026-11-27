'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  formatNaira,
  Icon,
  PageHead,
  Skeleton,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import { JobForm } from '@/components/job-form';
import { PartyCell } from '@/components/list-kit';
import { api } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import {
  APPLICATION_STAGES,
  type ApplicationRow,
  type Job,
  JOB_TYPES,
  STAGE_TONE,
} from '@/lib/talent-types';
import { useSubmit } from '@/lib/use-submit';

/** One vacancy: its details, publishing and closing, the link to share, and its applicants grouped by stage. */
export default function JobPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const router = useRouter();
  const s = useSubmit();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const q = useApi<Job>(`/hr/recruitment/jobs/${id}`);
  const apps = useApi<{ total: number; applications: ApplicationRow[] }>(
    '/hr/recruitment/applications',
    {
      jobId: id,
      limit: 200,
    },
  );
  if (q.isPending) return <Skeleton lines={6} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That job opening was not found.' : q.error.message}
      </Alert>
    );
  const j = q.data;
  const setStatus = (status: 'open' | 'closed') =>
    void s.run(async () => {
      await api(`/hr/recruitment/jobs/${id}`, { method: 'PATCH', body: { status } });
      await qc.invalidateQueries();
      toast(
        status === 'open'
          ? 'Published. Share the link to start taking applications.'
          : 'Closed to new applications',
      );
    });
  const copy = () =>
    void navigator.clipboard.writeText(j.publicUrl).then(
      () => toast('Link copied'),
      () => toast('Could not copy. Select the link and copy it.', 'danger'),
    );
  const byStage = APPLICATION_STAGES.map((st) => ({
    ...st,
    rows: (apps.data?.applications ?? []).filter((a) => a.status === st.key),
  })).filter((g) => g.rows.length > 0);
  const salary =
    j.salaryMin || j.salaryMax
      ? `${j.salaryMin ? formatNaira(j.salaryMin) : ''}${j.salaryMin && j.salaryMax ? ' to ' : ''}${j.salaryMax ? formatNaira(j.salaryMax) : ''}${j.showSalary ? '' : ' (not shown to applicants)'}`
      : null;

  return (
    <>
      <PageHead
        title={j.title}
        sub={[
          j.departmentName,
          JOB_TYPES[j.employmentType],
          j.location,
          `${j.positions} position${j.positions === 1 ? '' : 's'}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <div className="actions">
            {can('hr:recruitment:edit') && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            {can('hr:recruitment:edit') && j.status !== 'open' && (
              <Button loading={s.pending} onClick={() => setStatus('open')}>
                {j.status === 'draft' ? 'Publish' : 'Reopen'}
              </Button>
            )}
            {can('hr:recruitment:edit') && j.status === 'open' && (
              <Button variant="secondary" loading={s.pending} onClick={() => setStatus('closed')}>
                Close applications
              </Button>
            )}
            {can('hr:recruitment:delete') && j.applications === 0 && (
              <Button variant="ghost" onClick={() => setDeleting(true)}>
                Delete
              </Button>
            )}
            <Link href="/hr/recruitment" className="btn btn-ghost">
              Back to recruitment
            </Link>
          </div>
        }
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        <div className="card-head">
          <h2>Application link</h2>
          <Badge
            tone={j.status === 'open' ? 'success' : j.status === 'draft' ? 'neutral' : 'warning'}
          >
            {j.status}
          </Badge>
        </div>
        {j.status === 'draft' ? (
          <p className="muted">Publish the job to open this link to applicants.</p>
        ) : j.status === 'closed' ? (
          <p className="muted">The link tells applicants this job has closed.</p>
        ) : (
          <p className="muted small">
            Share this link on your website, social media and job boards. Applicants apply without
            an account.
          </p>
        )}
        <div className="share-link">
          <input
            className="input mono"
            readOnly
            value={j.publicUrl}
            aria-label="Application link"
            onFocus={(e) => e.target.select()}
          />
          <Button allowReadOnly variant="secondary" onClick={copy}>
            Copy link
          </Button>
          {j.status !== 'draft' && (
            <a
              className="btn btn-ghost"
              href={j.publicUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="arrow-up-right" size="sm" /> Open
            </a>
          )}
        </div>
      </Card>

      <div className="cols-3-1">
        <Card>
          <h2>Description</h2>
          <p className="prewrap">{j.description}</p>
          {j.requirements && (
            <>
              <h3>Qualifications and requirements</h3>
              <p className="prewrap">{j.requirements}</p>
            </>
          )}
          {j.questions.length > 0 && (
            <>
              <h3>Extra questions</h3>
              <ol>
                {j.questions.map((qn) => (
                  <li key={qn.id}>
                    {qn.label} {qn.required && <span className="muted small">(required)</span>}
                  </li>
                ))}
              </ol>
            </>
          )}
        </Card>
        <Card>
          <dl className="kv compact">
            <dt>Deadline</dt>
            <dd>{j.deadline ? showDate(j.deadline) : 'None'}</dd>
            <dt>Salary</dt>
            <dd>{salary ?? 'Not stated'}</dd>
            <dt>Applications</dt>
            <dd>{j.applications}</dd>
            <dt>Hired</dt>
            <dd>
              {j.hired} of {j.positions}
            </dd>
          </dl>
        </Card>
      </div>

      <Card>
        <h2>Applicants</h2>
        {byStage.length === 0 ? (
          <p className="muted">Nobody has applied yet.</p>
        ) : (
          byStage.map((g) => (
            <section key={g.key} className="stage-group">
              <h3>
                <Badge tone={STAGE_TONE[g.key]}>{g.label}</Badge>{' '}
                <span className="muted small">{g.rows.length}</span>
              </h3>
              <ul className="todo-list">
                {g.rows.map((a) => (
                  <li key={a.id}>
                    <Link className="link" href={`/hr/recruitment/applications/${a.id}`}>
                      <PartyCell name={a.fullName} />
                    </Link>
                    <span className="muted small">
                      {' '}
                      applied {showDate(String(a.submittedAt).slice(0, 10))}
                      {a.rating ? ` · rated ${a.rating}/5` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </Card>

      {editing && <JobForm job={j} open={editing} onClose={() => setEditing(false)} />}
      <ConfirmDialog
        open={deleting}
        title="Delete this job opening?"
        confirmLabel="Delete"
        pending={s.pending}
        onClose={() => setDeleting(false)}
        onConfirm={() =>
          void s.run(async () => {
            await api(`/hr/recruitment/jobs/${id}`, { method: 'DELETE' });
            await qc.invalidateQueries();
            toast('Job opening deleted');
            router.push('/hr/recruitment');
          })
        }
      >
        It has no applications. This cannot be undone.
      </ConfirmDialog>
    </>
  );
}
