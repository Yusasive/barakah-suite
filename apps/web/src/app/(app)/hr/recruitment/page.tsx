'use client';
import { ExportCsv } from '@/components/list-export';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
} from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { JobForm } from '@/components/job-form';
import { Pager, PartyCell, SearchBox } from '@/components/list-kit';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import {
  APPLICATION_STAGES,
  type ApplicationRow,
  type Job,
  JOB_TYPES,
  STAGE_LABEL,
  STAGE_TONE,
} from '@/lib/talent-types';
import { useDebounced } from '@/lib/use-debounced';

const PAGE = 25;
interface Dash {
  jobs: { total: number; open: number; closed: number; draft: number };
  applications: {
    total: number;
    new: number;
    shortlisted: number;
    inProgress: number;
    hired: number;
  };
  upcomingInterviews: number;
  byJob: Array<{
    jobId: string;
    title: string;
    status: string;
    applications: number;
    hired: number;
  }>;
}
const JOB_TONE = { open: 'success', draft: 'neutral', closed: 'warning' } as const;

export default function RecruitmentPage() {
  const { can } = useSession();
  const [creating, setCreating] = useState(false);
  const [jobStatus, setJobStatus] = useState('');
  const [appStatus, setAppStatus] = useState('');
  const [appJob, setAppJob] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const term = useDebounced(search, 300);
  const enabled = can('hr:recruitment:read');
  const dash = useApi<Dash>('/hr/recruitment/dashboard', undefined, { enabled });
  const jobs = useApi<{ jobs: Job[] }>(
    '/hr/recruitment/jobs',
    jobStatus ? { status: jobStatus } : undefined,
    { enabled },
  );
  const apps = useApi<{ total: number; applications: ApplicationRow[] }>(
    '/hr/recruitment/applications',
    {
      ...(appStatus ? { status: appStatus } : {}),
      ...(appJob ? { jobId: appJob } : {}),
      ...(term.trim() ? { search: term.trim() } : {}),
      limit: PAGE,
      offset,
    },
    { enabled },
  );
  if (!enabled)
    return <Alert tone="warning">Recruitment is open to HR and recruitment officers only.</Alert>;
  const d = dash.data;

  return (
    <>
      <PageHead
        title="Recruitment"
        sub="Publish vacancies, share the application link, and take applicants from application to hire."
        actions={
          can('hr:recruitment:create') && (
            <Button onClick={() => setCreating(true)}>
              <Icon name="plus" size="sm" /> New job opening
            </Button>
          )
        }
      />
      {dash.isPending ? (
        <Skeleton lines={2} />
      ) : d ? (
        <div className="stats">
          <Stat
            icon="briefcase"
            label="Job openings"
            value={String(d.jobs.total)}
            hint={`${d.jobs.open} open · ${d.jobs.closed} closed · ${d.jobs.draft} draft`}
          />
          <Stat
            icon="users"
            label="Applications"
            value={String(d.applications.total)}
            hint={`${d.applications.new} new`}
          />
          <Stat
            icon="users"
            label="Shortlisted"
            value={String(d.applications.shortlisted)}
            hint={`${d.applications.inProgress} in the process`}
          />
          <Stat icon="hourglass" label="Interviews ahead" value={String(d.upcomingInterviews)} />
          <Stat icon="circle-check" label="Hired" value={String(d.applications.hired)} />
        </div>
      ) : null}

      {d && d.byJob.some((j) => j.applications > 0) && (
        <Card>
          <h2>Applications by job opening</h2>
          <ul className="bar-list">
            {d.byJob
              .filter((j) => j.applications > 0)
              .map((j) => {
                const max = Math.max(...d.byJob.map((x) => x.applications), 1);
                return (
                  <li key={j.jobId}>
                    <Link className="link" href={`/hr/recruitment/jobs/${j.jobId}`}>
                      {j.title}
                    </Link>
                    <span className="bar" aria-hidden="true">
                      <span style={{ inlineSize: `${(j.applications / max) * 100}%` }} />
                    </span>
                    <span className="small">
                      {j.applications}
                      {j.hired ? ` · ${j.hired} hired` : ''}
                    </span>
                  </li>
                );
              })}
          </ul>
        </Card>
      )}

      <Card>
        <div className="card-head">
          <h2>Job openings</h2>
          <SelectField
            label="Show"
            value={jobStatus}
            onChange={(e) => setJobStatus(e.target.value)}
          >
            <option value="">All</option>
            <option value="open">Open</option>
            <option value="draft">Draft</option>
            <option value="closed">Closed</option>
          </SelectField>
        </div>
        {jobs.isPending ? (
          <Skeleton lines={3} />
        ) : (jobs.data?.jobs.length ?? 0) === 0 ? (
          <EmptyState title="No job openings yet" icon="users">
            Create one, publish it, and share its link wherever you advertise.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <caption className="visually-hidden">Job openings</caption>
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Type</th>
                  <th>Deadline</th>
                  <th>Status</th>
                  <th className="num-col">Applied</th>
                  <th className="num-col">Shortlisted</th>
                  <th className="num-col">Hired</th>
                </tr>
              </thead>
              <tbody>
                {jobs.data!.jobs.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <Link className="link" href={`/hr/recruitment/jobs/${j.id}`}>
                        <strong>{j.title}</strong>
                      </Link>
                      {j.departmentName && (
                        <span className="muted small block-line">{j.departmentName}</span>
                      )}
                    </td>
                    <td>{JOB_TYPES[j.employmentType] ?? j.employmentType}</td>
                    <td>{j.deadline ? showDate(j.deadline) : '—'}</td>
                    <td>
                      <Badge tone={JOB_TONE[j.status]}>{j.status}</Badge>
                    </td>
                    <td className="num-col">{j.applications}</td>
                    <td className="num-col">{j.shortlisted}</td>
                    <td className="num-col">
                      {j.hired} / {j.positions}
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
          <h2>Applicants</h2>
          <ExportCsv
            preset="applicants"
            query={{ status: appStatus, jobId: appJob, search: term.trim() }}
          />
        </div>
        <div className="toolbar">
          <SearchBox
            value={search}
            onChange={(v) => {
              setSearch(v);
              setOffset(0);
            }}
            placeholder="Name, e-mail or phone"
          />
          <SelectField
            label="Job"
            value={appJob}
            onChange={(e) => {
              setAppJob(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All jobs</option>
            {(jobs.data?.jobs ?? []).map((j) => (
              <option key={j.id} value={j.id}>
                {j.title}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Stage"
            value={appStatus}
            onChange={(e) => {
              setAppStatus(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All stages</option>
            {APPLICATION_STAGES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </SelectField>
        </div>
        {apps.isPending ? (
          <Skeleton lines={4} />
        ) : (apps.data?.applications.length ?? 0) === 0 ? (
          <p className="muted">No applicants match.</p>
        ) : (
          <>
            <div className="table-wrap stack">
              <table className="table">
                <caption className="visually-hidden">Applicants</caption>
                <thead>
                  <tr>
                    <th>Applicant</th>
                    <th>Job</th>
                    <th>Applied</th>
                    <th>Stage</th>
                    <th className="num-col">Rating</th>
                  </tr>
                </thead>
                <tbody>
                  {apps.data!.applications.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <Link className="link" href={`/hr/recruitment/applications/${a.id}`}>
                          <PartyCell name={a.fullName} />
                        </Link>
                        <span className="muted small block-line">{a.email}</span>
                      </td>
                      <td>{a.jobTitle}</td>
                      <td>{showDate(String(a.submittedAt).slice(0, 10))}</td>
                      <td>
                        <Badge tone={STAGE_TONE[a.status]}>{STAGE_LABEL[a.status]}</Badge>
                        {a.nextInterview && (
                          <span className="muted small block-line">
                            Interview{' '}
                            {new Date(a.nextInterview).toLocaleString('en-NG', {
                              timeZone: 'Africa/Lagos',
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}
                          </span>
                        )}
                      </td>
                      <td className="num-col">{a.rating ? `${a.rating}/5` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              offset={offset}
              shown={apps.data!.applications.length}
              size={PAGE}
              more={offset + apps.data!.applications.length < apps.data!.total}
              onChange={setOffset}
            />
          </>
        )}
      </Card>

      {creating && <JobForm open={creating} onClose={() => setCreating(false)} />}
    </>
  );
}
