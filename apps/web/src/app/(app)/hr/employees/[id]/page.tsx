'use client';
import { Alert, Badge, Button, Card, PageHead, Skeleton, Stat } from '@barakah/ui';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Attachments } from '@/components/attachments';
import { EmployeeRentCard } from '@/components/employee-rent-card';
import { PlanList } from '@/components/plan-list';
import { apiFile, saveFile } from '@/lib/api';
import type { Employee } from '@/lib/hr-types';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import {
  APPRAISAL_STAGE_TONE,
  type AppraisalRow,
  type Kpi,
  kpiFigure,
  type Plan,
} from '@/lib/talent-types';
import { useSubmit } from '@/lib/use-submit';

const TYPE: Record<string, string> = {
  full_time: 'Full time',
  part_time: 'Part time',
  contract: 'Contract',
};

export default function EmployeeProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const perf = can('hr:appraisal:read');
  const e = useApi<Employee>(`/hr/employees/${id}`);
  const leave = useApi<{
    year: number;
    balances: Array<{
      leaveTypeId: string;
      leaveTypeName: string;
      entitled: number;
      used: number;
      remaining: number;
    }>;
  }>(`/hr/employees/${id}/leave-balances`, undefined, { enabled: can('hr:leave:read') });
  const history = useApi<{ appraisals: AppraisalRow[] }>(
    '/hr/performance/appraisals',
    { employeeId: id },
    { enabled: perf },
  );
  const kpis = useApi<{ kpis: Kpi[] }>(
    '/hr/performance/kpis',
    { employeeId: id },
    { enabled: perf },
  );
  const plans = useApi<{ plans: Plan[] }>(
    '/hr/performance/plans',
    { employeeId: id },
    { enabled: perf },
  );
  const exp = useSubmit();
  const [showAllKpis, setShowAllKpis] = useState(false);
  if (e.isPending) return <Skeleton lines={6} />;
  if (e.isError)
    return (
      <Alert tone="danger">
        {e.error.status === 404 ? 'That employee was not found.' : e.error.message}
      </Alert>
    );
  const x = e.data;
  const done = (history.data?.appraisals ?? []).filter(
    (a) => a.score !== null && a.stage === 'completed',
  );
  const trend =
    done.length >= 2
      ? Math.round(((done[0]!.score ?? 0) - (done[1]!.score ?? 0)) * 100) / 100
      : null;

  return (
    <>
      <PageHead
        title={x.fullName}
        sub={[x.staffNo, x.designationName, x.departmentName, x.branchName]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <div className="actions">
            {perf && can('hr:appraisal:export') && (history.data?.appraisals.length ?? 0) > 0 && (
              <Button
                allowReadOnly
                variant="secondary"
                loading={exp.pending}
                onClick={() =>
                  void exp.run(async () => {
                    const f = await apiFile('/hr/performance/report', {
                      query: { employeeId: id, format: 'pdf' },
                    });
                    saveFile(f.blob, f.fileName);
                  })
                }
              >
                Appraisal report (PDF)
              </Button>
            )}
            <Link href="/hr" className="btn btn-ghost">
              Back to employees
            </Link>
          </div>
        }
      />
      {x.status === 'onboarding' && (
        <Alert tone="info">
          Hired through recruitment and still onboarding. Complete their shift, bank and next of kin
          from the employee list (Edit), then set them to Active.
        </Alert>
      )}

      <div className="stats">
        <Stat
          icon="calendar"
          label="Status"
          value={
            <Badge tone={x.status === 'active' ? 'success' : 'neutral'}>
              {x.status.replace('_', ' ')}
            </Badge>
          }
        />
        <Stat
          icon="calendar"
          label="Started"
          value={showDate(x.hireDate)}
          hint={TYPE[x.employmentType] ?? x.employmentType}
        />
        <Stat icon="user" label="Reports to" value={x.managerName ?? '—'} />
        {perf && (
          <Stat
            icon="gauge"
            label="Latest score"
            value={
              done[0]?.score === undefined || done[0]?.score === null ? '—' : `${done[0].score}%`
            }
            hint={done[0]?.rating ?? undefined}
          />
        )}
        {perf && trend !== null && (
          <Stat
            icon="calendar"
            label="Since the cycle before"
            value={`${trend > 0 ? '+' : ''}${trend} points`}
          />
        )}
      </div>

      <div className="cols-3-1">
        <Card>
          <h2>Details</h2>
          <dl className="kv compact">
            <dt>E-mail</dt>
            <dd>{x.email ?? '—'}</dd>
            <dt>Phone</dt>
            <dd>{x.phone ?? '—'}</dd>
            <dt>Address</dt>
            <dd>{x.address ?? '—'}</dd>
            <dt>Shift</dt>
            <dd>{x.shiftName ?? 'Default'}</dd>
            <dt>Next of kin</dt>
            <dd>{[x.nextOfKinName, x.nextOfKinPhone].filter(Boolean).join(' · ') || '—'}</dd>
            <dt>Bank</dt>
            <dd>{x.bankName ? `${x.bankName} ${x.bankAccountMasked ?? ''}` : '—'}</dd>
            <dt>Login</dt>
            <dd>{x.userId ? 'Has a Barakah Suite account' : 'No account (added by HR)'}</dd>
          </dl>
        </Card>
        {leave.data && (
          <Card>
            <h2>Leave {leave.data.year}</h2>
            <ul className="todo-list">
              {leave.data.balances.map((b) => (
                <li key={b.leaveTypeId}>
                  {b.leaveTypeName}: <strong>{b.remaining}</strong>{' '}
                  <span className="muted small">of {b.entitled}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      {perf && (
        <Card>
          <h2>Appraisal history</h2>
          {(history.data?.appraisals.length ?? 0) === 0 ? (
            <p className="muted">No appraisals yet.</p>
          ) : (
            <div className="table-wrap stack">
              <table className="table compact">
                <caption className="visually-hidden">Appraisal history</caption>
                <thead>
                  <tr>
                    <th>Cycle</th>
                    <th>Reviewer</th>
                    <th>Stage</th>
                    <th className="num-col">Score</th>
                    <th>Rating</th>
                    <th>Completed</th>
                  </tr>
                </thead>
                <tbody>
                  {history.data!.appraisals.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <Link className="link" href={`/hr/performance/appraisals/${a.id}`}>
                          {a.cycleName}
                        </Link>
                      </td>
                      <td>{a.reviewer ?? 'HR'}</td>
                      <td>
                        <Badge tone={APPRAISAL_STAGE_TONE[a.stage]}>{a.stageLabel}</Badge>
                      </td>
                      <td className="num-col">
                        {a.score === null ? (
                          '—'
                        ) : (
                          <span className="score-cell">
                            <span className="bar" aria-hidden="true">
                              <span style={{ inlineSize: `${Math.min(100, a.score)}%` }} />
                            </span>
                            {a.score}%
                          </span>
                        )}
                      </td>
                      <td>{a.rating ?? '—'}</td>
                      <td>{a.completedAt ? showDate(String(a.completedAt).slice(0, 10)) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {perf && (kpis.data?.kpis.length ?? 0) > 0 && (
        <Card>
          <h2>KPIs</h2>
          <div className="table-wrap stack">
            <table className="table compact">
              <caption className="visually-hidden">KPIs</caption>
              <thead>
                <tr>
                  <th>KPI</th>
                  <th>Cycle</th>
                  <th className="num-col">Target</th>
                  <th className="num-col">Achieved</th>
                  <th className="num-col">Rate</th>
                </tr>
              </thead>
              <tbody>
                {kpis.data!.kpis.slice(0, showAllKpis ? undefined : 10).map((k) => (
                  <tr key={k.id}>
                    <td>{k.name}</td>
                    <td>{k.cycleName ?? '—'}</td>
                    <td className="num-col">
                      {k.kind === 'milestone' ? 'Done' : kpiFigure(k.target, k.unit)}
                    </td>
                    <td className="num-col">
                      {kpiFigure(
                        k.verifiedActual ?? k.actual,
                        k.kind === 'milestone' ? null : k.unit,
                      )}
                    </td>
                    <td className="num-col">
                      {k.achievement === null ? '—' : `${k.achievement}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {kpis.data!.kpis.length > 10 && !showAllKpis && (
            <Button allowReadOnly small variant="ghost" onClick={() => setShowAllKpis(true)}>
              Show all {kpis.data!.kpis.length}
            </Button>
          )}
        </Card>
      )}

      {perf && (plans.data?.plans.length ?? 0) > 0 && (
        <Card>
          <h2>Improvement and development plans</h2>
          <PlanList plans={plans.data!.plans} />
        </Card>
      )}

      {can('payroll:setup:read') && (
        <EmployeeRentCard employeeId={x.id} canEdit={can('payroll:setup:edit')} />
      )}

      <Attachments type="employee" id={x.id} canAdd={can('hr:employee:edit')} title="Documents" />
    </>
  );
}
