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
  Stat,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import {
  APPRAISAL_STAGE_LABEL,
  APPRAISAL_STAGE_TONE,
  type AppraisalRow,
  type Kpi,
  kpiFigure,
  type Plan,
} from '@/lib/talent-types';
import { PlanList } from '@/components/plan-list';
import { useSubmit } from '@/lib/use-submit';

interface Me {
  employee: {
    id: string;
    staffNo: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    status: string;
    employmentType: string;
    hireDate: string;
    department: string | null;
    designation: string | null;
    branch: string | null;
    manager: string | null;
    shift: string | null;
  };
  leave: {
    year: number;
    balances: Array<{
      leaveTypeId: string;
      leaveTypeName: string;
      isPaid: boolean;
      entitled: number;
      used: number;
      remaining: number;
    }>;
  };
  today: {
    clockIn: string | null;
    clockOut: string | null;
    status: string;
    lateMinutes: number;
  } | null;
  todo: {
    appraisalsToDo: number;
    teamReviews: number;
    finalApprovals: number;
    interviewFeedback: number;
    pendingLeave: number;
    teamLeave: number;
    directReports: number;
    openKpis: number;
  };
}
interface LeaveRow {
  id: string;
  leaveTypeName: string;
  startDate: string;
  endDate: string;
  days: number;
  status: string;
  decisionNote: string | null;
  managerStatus: string | null;
  managerName: string | null;
  managerNote: string | null;
}
interface TeamLeave {
  id: string;
  employeeName: string;
  staffNo: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  days: number;
  reason: string | null;
  status: string;
  managerStatus: 'pending' | 'approved' | 'rejected' | 'skipped';
  managerNote: string | null;
  overlaps?: string[];
}
interface MyInterview {
  id: string;
  scheduledAt: string;
  durationMinutes: number;
  mode: string;
  location: string | null;
  status: string;
  applicantName: string;
  jobTitle: string;
  myFeedback: { rating: number; recommendation: string; feedback: string } | null;
}

interface AnnouncementPreview {
  id: string;
  title: string;
  body: string;
  category: 'announcement' | 'memo' | 'policy' | 'event';
  audience: 'all' | 'department' | 'employee';
  departmentName: string | null;
  pinned: boolean;
  authorName: string;
  createdAt: string;
}

interface AnnouncementPreview {
  id: string;
  title: string;
  body: string;
  category: 'announcement' | 'memo' | 'policy' | 'event';
  pinned: boolean;
  authorName: string;
  createdAt: string;
}

const time = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleTimeString('en-NG', {
        timeZone: 'Africa/Lagos',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    timeZone: 'Africa/Lagos',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const LEAVE_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  approved: 'success',
  pending: 'warning',
  rejected: 'danger',
  cancelled: 'neutral',
};

/**
 * My HR: the one HR page every member has. Clock in and out, see leave left and ask for more, record progress on KPIs, do
 * their appraisal, review the people who report to them, and give feedback on interviews they sat on.
 */
export default function MyHrPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const me = useApi<Me>('/hr/me', undefined, { enabled: can('hr:self:read') });
  const leave = useApi<{ requests: LeaveRow[] }>('/hr/me/leave-requests', undefined, {
    enabled: can('hr:self:read'),
  });
  const attendance = useApi<{
    records: Array<{
      id: string;
      workDate: string;
      clockIn: string | null;
      clockOut: string | null;
      status: string;
      lateMinutes: number;
    }>;
  }>('/hr/me/attendance', undefined, { enabled: can('hr:self:read') });
  const appraisals = useApi<{ appraisals: AppraisalRow[] }>('/hr/me/appraisals', undefined, {
    enabled: can('hr:self:read'),
  });
  const team = useApi<{ reviews: AppraisalRow[]; toApprove: AppraisalRow[] }>(
    '/hr/me/team',
    undefined,
    {
      enabled: can('hr:self:read'),
    },
  );
  const kpis = useApi<{ kpis: Kpi[] }>('/hr/me/kpis', undefined, { enabled: can('hr:self:read') });
  const interviews = useApi<{ interviews: MyInterview[] }>('/hr/me/interviews', undefined, {
    enabled: can('hr:self:read'),
  });
  const plans = useApi<{ plans: Plan[] }>('/hr/me/plans', undefined, {
    enabled: can('hr:self:read'),
  });
  const teamLeave = useApi<{ requests: TeamLeave[] }>('/hr/me/team/leave-requests', undefined, {
    enabled: can('hr:self:read'),
  });
  const announcementsQ = useApi<{ announcements: AnnouncementPreview[] }>(
    '/hr/me/announcements',
    undefined,
    { enabled: can('hr:self:read') },
  );
  const [deciding, setDeciding] = useState<{ req: TeamLeave; action: 'approve' | 'reject' } | null>(
    null,
  );

  const clock = useSubmit();
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [progress, setProgress] = useState<Kpi | null>(null);
  const [feedback, setFeedback] = useState<MyInterview | null>(null);

  if (!can('hr:self:read'))
    return <Alert tone="warning">You do not have access to HR self-service. Ask the owner.</Alert>;
  if (me.isPending) return <Skeleton lines={8} />;
  if (me.isError) return <Alert tone="danger">{me.error.message}</Alert>;
  const m = me.data;
  const e = m.employee;
  const refresh = () => qc.invalidateQueries();

  const clockAct = (dir: 'in' | 'out') =>
    void clock.run(async () => {
      await api(`/hr/me/clock-${dir}`, { method: 'POST', body: {} });
      await refresh();
      toast(dir === 'in' ? 'Clocked in' : 'Clocked out');
    });

  const myOpen = (appraisals.data?.appraisals ?? []).filter((a) => a.stage !== 'completed');
  const myDone = (appraisals.data?.appraisals ?? []).filter((a) => a.stage === 'completed');
  const reviews = (team.data?.reviews ?? []).filter((a) => a.stage !== 'completed');
  const pendingFeedback = (interviews.data?.interviews ?? []).filter((i) => !i.myFeedback);

  return (
    <>
      <PageHead
        title={`Hello, ${e.fullName.split(' ')[0]}`}
        sub={[e.staffNo, e.designation, e.department, e.manager ? `Reports to ${e.manager}` : null]
          .filter(Boolean)
          .join(' · ')}
      />
      {clock.message && <Alert tone="danger">{clock.message}</Alert>}

      <div className="cols-3-1">
        <Card>
          <div className="card-head">
            <h2>Today</h2>
            <span className="muted small">{showDate(lagosToday())}</span>
          </div>
          <div className="clock-row">
            <div>
              <p className="muted small">Clock in</p>
              <strong className="clock-time">{time(m.today?.clockIn ?? null)}</strong>
            </div>
            <div>
              <p className="muted small">Clock out</p>
              <strong className="clock-time">{time(m.today?.clockOut ?? null)}</strong>
            </div>
            <div className="clock-actions">
              {!m.today?.clockIn ? (
                <Button loading={clock.pending} onClick={() => clockAct('in')}>
                  <Icon name="clock" size="sm" /> Clock in
                </Button>
              ) : !m.today?.clockOut ? (
                <Button variant="secondary" loading={clock.pending} onClick={() => clockAct('out')}>
                  <Icon name="clock" size="sm" /> Clock out
                </Button>
              ) : (
                <Badge tone="success">Day recorded</Badge>
              )}
              {m.today && m.today.lateMinutes > 0 && (
                <span className="muted small">{m.today.lateMinutes} min late</span>
              )}
            </div>
          </div>
          {e.shift && <p className="muted small">Your shift: {e.shift}</p>}
        </Card>
        <div className="stats">
          <Stat
            label="Leave left"
            value={String(m.leave.balances.reduce((t, b) => t + (b.isPaid ? b.remaining : 0), 0))}
            hint={`Paid days, ${m.leave.year}`}
          />
          <Stat
            label="Waiting for you"
            value={String(
              m.todo.appraisalsToDo +
                m.todo.teamReviews +
                m.todo.finalApprovals +
                m.todo.interviewFeedback +
                m.todo.teamLeave,
            )}
            hint="Leave to decide, appraisals, reviews and interview feedback"
          />
        </div>
      </div>

      <Card>
        <div className="card-head">
          <h2>Announcements &amp; memos</h2>
          {can('hr:employee:read') && (
            <Link className="link small" href="/hr/announcements">
              Manage announcements
            </Link>
          )}
        </div>
        {(announcementsQ.data?.announcements.length ?? 0) === 0 ? (
          <p className="muted small">
            No announcements or memos for you yet. Company-wide and department notices from HR will
            appear here.
          </p>
        ) : (
          <ul className="list">
            {announcementsQ.data!.announcements.slice(0, 5).map((a) => (
              <li key={a.id} style={{ alignItems: 'flex-start' }}>
                <div style={{ display: 'grid', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong>{a.title}</strong>
                    {a.pinned && <Badge tone="warning">Pinned</Badge>}
                    <Badge tone="info">{a.category}</Badge>
                    {a.audience === 'department' && a.departmentName && (
                      <Badge tone="neutral">{a.departmentName}</Badge>
                    )}
                    {a.audience === 'employee' && <Badge tone="success">Direct to you</Badge>}
                  </div>
                  <p className="muted small prewrap">{a.body}</p>
                  <span className="muted small">Posted by {a.authorName}</span>
                </div>
                <span className="muted small" style={{ whiteSpace: 'nowrap' }}>
                  {showDate(a.createdAt.slice(0, 10))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {(myOpen.length > 0 ||
        reviews.length > 0 ||
        (team.data?.toApprove.length ?? 0) > 0 ||
        pendingFeedback.length > 0) && (
        <Card>
          <h2>To do</h2>
          <ul className="todo-list">
            {myOpen.map((a) => (
              <li key={a.id}>
                <Link className="link" href={`/hr/me/appraisals/${a.id}`}>
                  Your appraisal: {a.cycleName}
                </Link>{' '}
                <Badge tone={APPRAISAL_STAGE_TONE[a.stage]}>{APPRAISAL_STAGE_LABEL[a.stage]}</Badge>
                {a.returned && a.stage === 'self_review' && (
                  <Badge tone="warning">Returned to you</Badge>
                )}
                {a.overdue && <Badge tone="danger">Overdue</Badge>}
                <span className="muted small"> due {showDate(a.deadline)}</span>
              </li>
            ))}
            {reviews.map((a) => (
              <li key={a.id}>
                <Link className="link" href={`/hr/me/appraisals/${a.id}`}>
                  Review {a.employeeName}: {a.cycleName}
                </Link>{' '}
                <Badge tone={APPRAISAL_STAGE_TONE[a.stage]}>{APPRAISAL_STAGE_LABEL[a.stage]}</Badge>
                {a.overdue && <Badge tone="danger">Overdue</Badge>}
              </li>
            ))}
            {(team.data?.toApprove ?? []).map((a) => (
              <li key={a.id}>
                <Link className="link" href={`/hr/me/appraisals/${a.id}`}>
                  Approve {a.employeeName}’s appraisal: {a.cycleName}
                </Link>
              </li>
            ))}
            {pendingFeedback.map((i) => (
              <li key={i.id}>
                <button type="button" className="link" onClick={() => setFeedback(i)}>
                  Interview feedback: {i.applicantName} for {i.jobTitle}
                </button>{' '}
                <span className="muted small">{when(i.scheduledAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {(teamLeave.data?.requests.length ?? 0) > 0 && (
        <Card>
          <h2>Leave requests from your team</h2>
          <p className="muted small">
            You decide first. Requests you approve go to HR for the final decision.
          </p>
          <div className="table-wrap stack">
            <table className="table compact">
              <caption className="visually-hidden">Leave requests from your team</caption>
              <thead>
                <tr>
                  <th>Who</th>
                  <th>Leave</th>
                  <th>Dates</th>
                  <th>Your decision</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {teamLeave.data!.requests.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.employeeName}</strong>
                      <span className="muted small block-line">{r.staffNo}</span>
                    </td>
                    <td>
                      {r.leaveType}, {r.days} day{r.days === 1 ? '' : 's'}
                      {r.reason && <span className="muted small block-line">{r.reason}</span>}
                    </td>
                    <td>
                      {showDate(r.startDate)} to {showDate(r.endDate)}
                      {(r.overlaps?.length ?? 0) > 0 && (
                        <span className="small block-line">
                          <Badge tone="warning">Also away: {r.overlaps!.join(', ')}</Badge>
                        </span>
                      )}
                    </td>
                    <td>
                      {r.managerStatus === 'pending' ? (
                        <Badge tone="warning">Waiting for you</Badge>
                      ) : r.managerStatus === 'approved' ? (
                        <Badge tone="success">
                          Approved
                          {r.status === 'approved'
                            ? ', HR approved'
                            : r.status === 'rejected'
                              ? ', HR declined'
                              : ', with HR'}
                        </Badge>
                      ) : r.managerStatus === 'rejected' ? (
                        <Badge tone="danger">Declined</Badge>
                      ) : (
                        <Badge tone="neutral">HR decided ({r.status})</Badge>
                      )}
                    </td>
                    <td className="num-col">
                      {r.managerStatus === 'pending' && r.status === 'pending' && (
                        <span className="actions">
                          <Button small onClick={() => setDeciding({ req: r, action: 'approve' })}>
                            Approve
                          </Button>
                          <Button
                            small
                            variant="ghost"
                            onClick={() => setDeciding({ req: r, action: 'reject' })}
                          >
                            Decline
                          </Button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card>
        <div className="card-head">
          <h2>Leave</h2>
          {can('hr:self:create') && (
            <Button small onClick={() => setLeaveOpen(true)}>
              <Icon name="plus" size="sm" /> Request leave
            </Button>
          )}
        </div>
        <div className="table-wrap stack">
          <table className="table compact">
            <caption className="visually-hidden">Leave balances</caption>
            <thead>
              <tr>
                <th>Leave type</th>
                <th className="num-col">Entitled</th>
                <th className="num-col">Used</th>
                <th className="num-col">Left</th>
              </tr>
            </thead>
            <tbody>
              {m.leave.balances.map((b) => (
                <tr key={b.leaveTypeId}>
                  <td>
                    {b.leaveTypeName} {!b.isPaid && <span className="muted small">(unpaid)</span>}
                  </td>
                  <td className="num-col">{b.entitled}</td>
                  <td className="num-col">{b.used}</td>
                  <td className="num-col">
                    <strong>{b.remaining}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {(leave.data?.requests.length ?? 0) > 0 && (
          <>
            <h3>Your requests</h3>
            <div className="table-wrap stack">
              <table className="table compact">
                <caption className="visually-hidden">Your leave requests</caption>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Dates</th>
                    <th className="num-col">Days</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {leave.data!.requests.map((r) => (
                    <tr key={r.id}>
                      <td>{r.leaveTypeName}</td>
                      <td>
                        {showDate(r.startDate)} to {showDate(r.endDate)}
                      </td>
                      <td className="num-col">{r.days}</td>
                      <td>
                        {r.status === 'pending' && r.managerStatus === 'pending' ? (
                          <Badge tone="warning">With {r.managerName ?? 'your manager'}</Badge>
                        ) : r.status === 'pending' ? (
                          <Badge tone="warning">With HR</Badge>
                        ) : (
                          <Badge tone={LEAVE_TONE[r.status] ?? 'neutral'}>{r.status}</Badge>
                        )}
                        {r.managerStatus === 'approved' && r.status === 'pending' && (
                          <span className="muted small"> manager approved</span>
                        )}
                        {(r.decisionNote ?? r.managerNote) && (
                          <span className="muted small"> {r.decisionNote ?? r.managerNote}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <Card>
        <h2>Your KPIs</h2>
        {(kpis.data?.kpis.length ?? 0) === 0 ? (
          <p className="muted">No targets have been set for you yet.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table compact">
              <caption className="visually-hidden">Your KPIs</caption>
              <thead>
                <tr>
                  <th>KPI</th>
                  <th>Cycle</th>
                  <th className="num-col">Target</th>
                  <th className="num-col">Achieved</th>
                  <th className="num-col">Rate</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {kpis.data!.kpis.map((k) => (
                  <tr key={k.id}>
                    <td>
                      <strong>{k.name}</strong>
                      <span className="muted small"> · weight {k.weight}%</span>
                      {k.deadline && (
                        <span className="muted small"> · by {showDate(k.deadline)}</span>
                      )}
                    </td>
                    <td>{k.cycleName ?? '—'}</td>
                    <td className="num-col">
                      {k.kind === 'milestone' ? 'Done' : kpiFigure(k.target, k.unit)}
                    </td>
                    <td className="num-col">
                      {k.kind === 'milestone'
                        ? k.actual === null
                          ? '—'
                          : k.actual >= 1
                            ? 'Done'
                            : 'Not yet'
                        : kpiFigure(k.verifiedActual ?? k.actual, k.unit)}
                    </td>
                    <td className="num-col">
                      {k.achievement === null ? '—' : `${k.achievement}%`}
                    </td>
                    <td className="num-col">
                      <Button small variant="ghost" onClick={() => setProgress(k)}>
                        Record progress
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <h2>Your appraisals</h2>
        {(appraisals.data?.appraisals.length ?? 0) === 0 ? (
          <p className="muted">No appraisal has been started for you yet.</p>
        ) : (
          <ul className="todo-list">
            {[...myOpen, ...myDone].map((a) => (
              <li key={a.id}>
                <Link className="link" href={`/hr/me/appraisals/${a.id}`}>
                  {a.cycleName}
                </Link>{' '}
                <Badge tone={APPRAISAL_STAGE_TONE[a.stage]}>{APPRAISAL_STAGE_LABEL[a.stage]}</Badge>
                {a.score !== null && (
                  <span className="muted small">
                    {' '}
                    {a.score}% · {a.rating}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {(team.data?.reviews.length ?? 0) > 0 && (
          <>
            <h3>People you review</h3>
            <ul className="todo-list">
              {team.data!.reviews.map((a) => (
                <li key={a.id}>
                  <Link className="link" href={`/hr/me/appraisals/${a.id}`}>
                    {a.employeeName}: {a.cycleName}
                  </Link>{' '}
                  <Badge tone={APPRAISAL_STAGE_TONE[a.stage]}>
                    {APPRAISAL_STAGE_LABEL[a.stage]}
                  </Badge>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {(plans.data?.plans.length ?? 0) > 0 && (
        <Card>
          <h2>Improvement and development plans</h2>
          <PlanList plans={plans.data!.plans} />
        </Card>
      )}

      {(interviews.data?.interviews.length ?? 0) > 0 && (
        <Card>
          <h2>Interviews you sit on</h2>
          <ul className="todo-list">
            {interviews.data!.interviews.map((i) => (
              <li key={i.id}>
                <strong>{i.applicantName}</strong> for {i.jobTitle}{' '}
                <span className="muted small">
                  {when(i.scheduledAt)} · {i.location ?? i.mode.replace('_', ' ')}
                </span>{' '}
                {i.myFeedback ? (
                  <Badge tone="success">Feedback given</Badge>
                ) : (
                  <Button small variant="secondary" onClick={() => setFeedback(i)}>
                    Give feedback
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <h2>Recent attendance</h2>
        {(attendance.data?.records.length ?? 0) === 0 ? (
          <EmptyState title="Nothing recorded yet" icon="clock">
            Clock in above when you start work.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table compact">
              <caption className="visually-hidden">Recent attendance</caption>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>In</th>
                  <th>Out</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {attendance.data!.records.slice(0, 14).map((r) => (
                  <tr key={r.id}>
                    <td>{showDate(r.workDate)}</td>
                    <td>{time(r.clockIn)}</td>
                    <td>{time(r.clockOut)}</td>
                    <td>
                      {r.status.replace('_', ' ')}
                      {r.lateMinutes > 0 && (
                        <span className="muted small"> ({r.lateMinutes} min late)</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <LeaveModal
        open={leaveOpen}
        onClose={() => setLeaveOpen(false)}
        balances={m.leave.balances}
      />
      <TeamLeaveModal deciding={deciding} onClose={() => setDeciding(null)} />
      <ProgressModal kpi={progress} onClose={() => setProgress(null)} />
      <FeedbackModal interview={feedback} onClose={() => setFeedback(null)} />
    </>
  );
}

function LeaveModal({
  open,
  onClose,
  balances,
}: {
  open: boolean;
  onClose: () => void;
  balances: Me['leave']['balances'];
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const [type, setType] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [reason, setReason] = useState('');
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    void s.run(async () => {
      const r = await api<{
        days: number;
        waitingFor: 'line_manager' | 'hr';
        managerName: string | null;
      }>('/hr/me/leave-requests', {
        method: 'POST',
        body: {
          leaveTypeId: type,
          startDate: start,
          endDate: end || start,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        },
      });
      await qc.invalidateQueries();
      toast(
        `Leave requested: ${r.days} working day${r.days === 1 ? '' : 's'}. ${
          r.waitingFor === 'line_manager'
            ? `${r.managerName ?? 'Your line manager'} decides first, then HR.`
            : 'HR will decide.'
        }`,
      );
      setStart('');
      setEnd('');
      setReason('');
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title="Request leave" error={s.message}>
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <div className="form-grid">
          <div className="full">
            <SelectField
              label="Leave type"
              value={type}
              onChange={(x) => setType(x.target.value)}
              required
            >
              <option value="">Choose…</option>
              {balances.map((b) => (
                <option key={b.leaveTypeId} value={b.leaveTypeId} disabled={b.remaining <= 0}>
                  {b.leaveTypeName} ({b.remaining} left)
                </option>
              ))}
            </SelectField>
          </div>
          <TextField
            label="From"
            type="date"
            value={start}
            min={lagosToday()}
            onChange={(x) => setStart(x.target.value)}
            required
          />
          <TextField
            label="To"
            type="date"
            value={end}
            min={start || lagosToday()}
            onChange={(x) => setEnd(x.target.value)}
            hint="Blank: one day."
          />
          <div className="full">
            <TextAreaField
              label="Reason"
              rows={3}
              value={reason}
              onChange={(x) => setReason(x.target.value)}
            />
          </div>
        </div>
        <p className="muted small">
          Only working days on your shift are counted. Your line manager decides first (if you have
          one), then HR.
        </p>
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            Send request
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ProgressModal({ kpi, onClose }: { kpi: Kpi | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const [actual, setActual] = useState('');
  const [comment, setComment] = useState('');
  const [seen, setSeen] = useState<string | null>(null);
  if (kpi && seen !== kpi.id) {
    setSeen(kpi.id);
    setActual(kpi.actual === null ? '' : String(kpi.actual));
    setComment(kpi.employeeComment ?? '');
  }
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!kpi) return;
    void s.run(async () => {
      const r = await api<Kpi>(`/hr/me/kpis/${kpi.id}/progress`, {
        method: 'POST',
        body: { actual: Number(actual.replace(/,/g, '')), employeeComment: comment.trim() || null },
      });
      await qc.invalidateQueries();
      toast(
        r.achievement === null ? 'Progress saved' : `Progress saved: ${r.achievement}% achieved`,
      );
      onClose();
    });
  };
  return (
    <Modal
      open={kpi !== null}
      onClose={onClose}
      title={kpi ? `Progress: ${kpi.name}` : 'Progress'}
      error={s.message}
    >
      {kpi && (
        <form onSubmit={submit}>
          {s.message && <Alert tone="danger">{s.message}</Alert>}
          <p className="muted small">
            Target: {kpi.kind === 'milestone' ? 'done' : kpiFigure(kpi.target, kpi.unit)}
            {!kpi.higherIsBetter && ' (lower is better)'}
          </p>
          <div className="form-grid">
            {kpi.kind === 'milestone' ? (
              <SelectField
                label="Done?"
                value={actual}
                onChange={(x) => setActual(x.target.value)}
                required
              >
                <option value="">Choose…</option>
                <option value="1">Yes, done</option>
                <option value="0">Not yet</option>
              </SelectField>
            ) : (
              <TextField
                label={
                  kpi.kind === 'rating'
                    ? `Rating (out of ${kpi.target})`
                    : `Achieved${kpi.unit ? ` (${kpi.unit})` : ''}`
                }
                inputMode="decimal"
                value={actual}
                onChange={(x) => setActual(x.target.value)}
                required
              />
            )}
            <div className="full">
              <TextAreaField
                label="Comment"
                rows={3}
                value={comment}
                onChange={(x) => setComment(x.target.value)}
              />
            </div>
          </div>
          <p className="muted small">Add evidence (reports, photos) from the appraisal page.</p>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save progress
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function FeedbackModal({
  interview,
  onClose,
}: {
  interview: MyInterview | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const [rating, setRating] = useState('');
  const [rec, setRec] = useState('');
  const [text, setText] = useState('');
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!interview) return;
    void s.run(async () => {
      await api(`/hr/me/interviews/${interview.id}/feedback`, {
        method: 'POST',
        body: { rating: Number(rating), recommendation: rec, feedback: text.trim() },
      });
      await qc.invalidateQueries();
      toast('Feedback recorded');
      setRating('');
      setRec('');
      setText('');
      onClose();
    });
  };
  return (
    <Modal
      open={interview !== null}
      onClose={onClose}
      title={interview ? `Feedback: ${interview.applicantName}` : 'Feedback'}
      sub={interview ? interview.jobTitle : undefined}
      error={s.message}
    >
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <div className="form-grid">
          <SelectField
            label="Overall rating"
            value={rating}
            onChange={(x) => setRating(x.target.value)}
            required
          >
            <option value="">Choose…</option>
            <option value="5">5: Excellent</option>
            <option value="4">4: Good</option>
            <option value="3">3: Fair</option>
            <option value="2">2: Weak</option>
            <option value="1">1: Poor</option>
          </SelectField>
          <SelectField
            label="Recommendation"
            value={rec}
            onChange={(x) => setRec(x.target.value)}
            required
          >
            <option value="">Choose…</option>
            <option value="hire">Hire</option>
            <option value="maybe">Maybe</option>
            <option value="no_hire">Do not hire</option>
          </SelectField>
          <div className="full">
            <TextAreaField
              label="Feedback"
              rows={5}
              value={text}
              onChange={(x) => setText(x.target.value)}
              required
            />
          </div>
        </div>
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            Send feedback
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function TeamLeaveModal({
  deciding,
  onClose,
}: {
  deciding: { req: TeamLeave; action: 'approve' | 'reject' } | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const [note, setNote] = useState('');
  const approve = deciding?.action === 'approve';
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!deciding) return;
    void s.run(async () => {
      await api(`/hr/me/team/leave-requests/${deciding.req.id}/${deciding.action}`, {
        method: 'POST',
        body: note.trim() ? { note: note.trim() } : {},
      });
      await qc.invalidateQueries();
      toast(approve ? 'Approved. It now goes to HR.' : 'Declined. They have been told.');
      setNote('');
      onClose();
    });
  };
  return (
    <Modal
      open={deciding !== null}
      onClose={onClose}
      title={
        deciding
          ? `${approve ? 'Approve' : 'Decline'} leave for ${deciding.req.employeeName}`
          : 'Leave'
      }
      sub={
        deciding
          ? `${deciding.req.leaveType}, ${showDate(deciding.req.startDate)} to ${showDate(deciding.req.endDate)}`
          : undefined
      }
      error={s.message}
    >
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <TextAreaField
          label={approve ? 'Note for HR (optional)' : 'Why it is declined'}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          required={!approve}
        />
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={approve ? 'primary' : 'danger'} loading={s.pending}>
            {approve ? 'Approve and send to HR' : 'Decline'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
