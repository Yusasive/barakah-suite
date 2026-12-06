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
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useState } from 'react';
import { PlanModal } from '@/components/appraisal-view';
import { PlanList } from '@/components/plan-list';
import { api, apiFile, saveFile } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import {
  APPRAISAL_STAGE_LABEL,
  APPRAISAL_STAGE_TONE,
  type AppraisalRow,
  type Criterion,
  type Cycle,
  type Kpi,
  kpiFigure,
  type Plan,
  type Recommendation,
  RECOMMENDATION_LABEL,
  type Stage,
  type Template,
} from '@/lib/talent-types';
import { useSubmit } from '@/lib/use-submit';

const TABS = [
  ['dashboard', 'Dashboard'],
  ['appraisals', 'Appraisals'],
  ['cycles', 'Cycles'],
  ['templates', 'Templates'],
  ['kpis', 'KPIs'],
  ['plans', 'Plans'],
  ['recommendations', 'Recommendations'],
  ['settings', 'Rating scale'],
] as const;
type Tab = (typeof TABS)[number][0];
type Dept = { id: string; name: string; isActive: boolean };
type Emp = { id: string; fullName: string; staffNo: string; departmentId: string | null };
type Person = { userId: string; name: string };

function Performance() {
  const { can } = useSession();
  const router = useRouter();
  const tab = (useSearchParams().get('tab') as Tab) ?? 'dashboard';
  if (!can('hr:appraisal:read'))
    return (
      <Alert tone="warning">
        Appraisal records are confidential: HR and management only. Your own appraisals are in My
        HR.
      </Alert>
    );
  return (
    <>
      <PageHead
        title="Performance and appraisals"
        sub="Targets, appraisals, scores, plans and recommendations."
      />
      <div className="segmented tabs-scroll" role="group" aria-label="Performance sections">
        {TABS.map(([k, l]) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            onClick={() => router.replace(`/hr/performance?tab=${k}`)}
          >
            {l}
          </button>
        ))}
      </div>
      {tab === 'dashboard' && <Dashboard />}
      {tab === 'appraisals' && <Appraisals />}
      {tab === 'cycles' && <Cycles />}
      {tab === 'templates' && <Templates />}
      {tab === 'kpis' && <Kpis />}
      {tab === 'plans' && <Plans />}
      {tab === 'recommendations' && <Recommendations />}
      {tab === 'settings' && <Bands />}
    </>
  );
}
export default function PerformancePage() {
  return (
    <Suspense>
      <Performance />
    </Suspense>
  );
}

function useLists() {
  return {
    cycles: useApi<{ cycles: Cycle[] }>('/hr/performance/cycles'),
    depts: useApi<{ departments: Dept[] }>('/hr/departments'),
    branches: useApi<{ branches: Array<{ id: string; name: string; isActive: boolean }> }>(
      '/org/branches',
    ),
    emps: useApi<{ employees: Emp[] }>('/hr/employees', { limit: 200 }),
  };
}

// --------------------------------------------------------------------------------------------------- dashboard

interface Dash {
  bands: Array<{ min: number; label: string }>;
  totals: {
    due: number;
    completed: number;
    pending: number;
    overdue: number;
    averageScore: number | null;
    kpiAchievement: number | null;
    kpiCount: number;
  };
  byStage: Record<Stage, number>;
  departments: Array<{ name: string; average: number | null; count: number }>;
  distribution: Array<{ label: string; min: number; count: number }>;
  needsImprovement: Array<{
    appraisalId: string;
    employeeName: string;
    department: string | null;
    score: number;
    rating: string;
  }>;
  training: Array<{ employeeName: string; request: string; source: string }>;
}

function Filters({
  value,
  onChange,
  extra,
}: {
  value: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
  extra?: boolean;
}) {
  const l = useLists();
  const set = (k: string) => (e: { target: { value: string } }) =>
    onChange({ ...value, [k]: e.target.value });
  return (
    <div className="toolbar">
      <SelectField label="Cycle" value={value.cycleId ?? ''} onChange={set('cycleId')}>
        <option value="">All cycles</option>
        {(l.cycles.data?.cycles ?? []).map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </SelectField>
      <SelectField
        label="Department"
        value={value.departmentId ?? ''}
        onChange={set('departmentId')}
      >
        <option value="">All departments</option>
        {(l.depts.data?.departments ?? []).map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </SelectField>
      {(l.branches.data?.branches.length ?? 0) > 1 && (
        <SelectField label="Branch" value={value.branchId ?? ''} onChange={set('branchId')}>
          <option value="">All branches</option>
          {l.branches.data!.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </SelectField>
      )}
      {extra && (
        <SelectField label="Employee" value={value.employeeId ?? ''} onChange={set('employeeId')}>
          <option value="">Everyone</option>
          {(l.emps.data?.employees ?? []).map((e) => (
            <option key={e.id} value={e.id}>
              {e.fullName} ({e.staffNo})
            </option>
          ))}
        </SelectField>
      )}
    </div>
  );
}
const clean = (v: Record<string, string>) =>
  Object.fromEntries(Object.entries(v).filter(([, x]) => x));

function Dashboard() {
  const [f, setF] = useState<Record<string, string>>({});
  const q = useApi<Dash>('/hr/performance/dashboard', clean(f));
  const d = q.data;
  return (
    <>
      <Filters value={f} onChange={setF} />
      {q.isPending ? (
        <Skeleton lines={6} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : d && d.totals.due === 0 ? (
        <EmptyState title="No appraisals yet" icon="users">
          Make a template, then start a cycle: each employee it covers gets an appraisal.
        </EmptyState>
      ) : d ? (
        <>
          <div className="stats">
            <Stat icon="hourglass" label="Due for appraisal" value={String(d.totals.due)} />
            <Stat icon="circle-check" label="Completed" value={String(d.totals.completed)} />
            <Stat icon="hourglass" label="Pending" value={String(d.totals.pending)} />
            <Stat
              icon="triangle-alert"
              label="Overdue"
              value={String(d.totals.overdue)}
              chip={d.totals.overdue ? 'gold' : undefined}
            />
            <Stat
              icon="gauge"
              label="Average score"
              value={d.totals.averageScore === null ? '—' : `${d.totals.averageScore}%`}
            />
            <Stat
              icon="gauge"
              label="KPI achievement"
              value={d.totals.kpiAchievement === null ? '—' : `${d.totals.kpiAchievement}%`}
              hint={`${d.totals.kpiCount} KPIs`}
            />
          </div>
          <div className="cols-2">
            <Card>
              <h2>Rating distribution</h2>
              <Bars
                rows={d.distribution.map((x) => ({
                  label: `${x.label} (${x.min}%+)`,
                  value: x.count,
                }))}
              />
            </Card>
            <Card>
              <h2>Where appraisals are</h2>
              <Bars
                rows={(Object.keys(APPRAISAL_STAGE_LABEL) as Stage[]).map((s) => ({
                  label: APPRAISAL_STAGE_LABEL[s],
                  value: d.byStage[s] ?? 0,
                }))}
              />
            </Card>
          </div>
          <Card>
            <h2>Departments</h2>
            {d.departments.length === 0 ? (
              <p className="muted">Scores appear here as appraisals are finished.</p>
            ) : (
              <Bars
                rows={d.departments.map((x) => ({
                  label: `${x.name} (${x.count})`,
                  value: x.average ?? 0,
                  suffix: '%',
                }))}
                max={100}
              />
            )}
          </Card>
          <div className="cols-2">
            <Card>
              <h2>Needs improvement</h2>
              {d.needsImprovement.length === 0 ? (
                <p className="muted">Nobody in the lowest two ratings.</p>
              ) : (
                <ul className="todo-list">
                  {d.needsImprovement.map((x) => (
                    <li key={x.appraisalId}>
                      <Link className="link" href={`/hr/performance/appraisals/${x.appraisalId}`}>
                        {x.employeeName}
                      </Link>{' '}
                      <span className="muted small">
                        {x.department ?? ''} · {x.score}% · {x.rating}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <h2>Training and development requested</h2>
              {d.training.length === 0 ? (
                <p className="muted">None yet.</p>
              ) : (
                <ul className="todo-list">
                  {d.training.map((t, i) => (
                    <li key={i}>
                      <strong>{t.employeeName}</strong>: {t.request}{' '}
                      <span className="muted small">({t.source})</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      ) : null}
    </>
  );
}

function Bars({
  rows,
  max,
}: {
  rows: Array<{ label: string; value: number; suffix?: string }>;
  max?: number;
}) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="bar-list">
      {rows.map((r) => (
        <li key={r.label}>
          <span>{r.label}</span>
          <span className="bar" aria-hidden="true">
            <span style={{ inlineSize: `${Math.min(100, (r.value / top) * 100)}%` }} />
          </span>
          <span className="small">
            {r.value}
            {r.suffix ?? ''}
          </span>
        </li>
      ))}
    </ul>
  );
}

// -------------------------------------------------------------------------------------------------- appraisals

function Appraisals() {
  const { can } = useSession();
  const [f, setF] = useState<Record<string, string>>({});
  const [stage, setStage] = useState('');
  const [overdue, setOverdue] = useState(false);
  const bands = useApi<{ bands: Array<{ label: string }> }>('/hr/performance/bands');
  const q = useApi<{ appraisals: AppraisalRow[] }>('/hr/performance/appraisals', {
    ...clean(f),
    ...(stage ? { stage } : {}),
    ...(overdue ? { overdue: 'true' } : {}),
  });
  const s = useSubmit();
  const download = (format: 'xlsx' | 'pdf') =>
    void s.run(async () => {
      const file = await apiFile('/hr/performance/report', { query: { ...clean(f), format } });
      saveFile(file.blob, file.fileName);
    });
  return (
    <>
      <Filters value={f} onChange={setF} extra />
      <div className="toolbar">
        <SelectField label="Stage" value={stage} onChange={(e) => setStage(e.target.value)}>
          <option value="">All stages</option>
          {(Object.keys(APPRAISAL_STAGE_LABEL) as Stage[]).map((k) => (
            <option key={k} value={k}>
              {APPRAISAL_STAGE_LABEL[k]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Rating"
          value={f.rating ?? ''}
          onChange={(e) => setF({ ...f, rating: e.target.value })}
        >
          <option value="">Any rating</option>
          {(bands.data?.bands ?? []).map((b) => (
            <option key={b.label} value={b.label}>
              {b.label}
            </option>
          ))}
        </SelectField>
        <label className="check">
          <input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} />{' '}
          Overdue only
        </label>
        {can('hr:appraisal:export') && (
          <div className="toolbar-end">
            <Button
              allowReadOnly
              variant="secondary"
              loading={s.pending}
              onClick={() => download('xlsx')}
            >
              Export Excel
            </Button>
            <Button
              allowReadOnly
              variant="secondary"
              loading={s.pending}
              onClick={() => download('pdf')}
            >
              Export PDF
            </Button>
          </div>
        )}
      </div>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {f.employeeId && (
        <p className="muted small">
          Showing this employee’s appraisal history across every cycle. The export is their
          individual report.
        </p>
      )}
      <Card>
        {q.isPending ? (
          <Skeleton lines={5} />
        ) : (q.data?.appraisals.length ?? 0) === 0 ? (
          <p className="muted">No appraisals match.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <caption className="visually-hidden">Appraisals</caption>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Cycle</th>
                  <th>Reviewer</th>
                  <th>Stage</th>
                  <th className="num-col">Score</th>
                  <th>Rating</th>
                </tr>
              </thead>
              <tbody>
                {q.data!.appraisals.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link className="link" href={`/hr/performance/appraisals/${a.id}`}>
                        {a.employeeName}
                      </Link>
                      <span className="muted small block-line">
                        {a.staffNo}
                        {a.department ? ` · ${a.department}` : ''}
                      </span>
                    </td>
                    <td>{a.cycleName}</td>
                    <td>{a.reviewer ?? <span className="muted">HR</span>}</td>
                    <td>
                      <Badge tone={APPRAISAL_STAGE_TONE[a.stage]}>{a.stageLabel}</Badge>
                      {a.overdue && <Badge tone="danger">Overdue</Badge>}
                    </td>
                    <td className="num-col">{a.score === null ? '—' : `${a.score}%`}</td>
                    <td>{a.rating ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

// ------------------------------------------------------------------------------------------------------ cycles

function Cycles() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const l = useLists();
  const s = useSubmit();
  const [open, setOpen] = useState(false);
  const act = (c: Cycle, status: 'active' | 'closed') =>
    void s.run(async () => {
      const r = await api<Cycle>(`/hr/performance/cycles/${c.id}`, {
        method: 'PATCH',
        body: { status },
      });
      await qc.invalidateQueries();
      toast(
        status === 'active'
          ? `Started: ${r.appraisals} employees have been told to begin their self-appraisal`
          : 'Cycle closed',
      );
    });
  return (
    <>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <Card>
        <div className="card-head">
          <h2>Appraisal cycles</h2>
          {can('hr:appraisal:create') && (
            <Button small onClick={() => setOpen(true)}>
              <Icon name="plus" size="sm" /> New cycle
            </Button>
          )}
        </div>
        {(l.cycles.data?.cycles.length ?? 0) === 0 ? (
          <p className="muted">No cycles yet. A cycle needs a template first.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <caption className="visually-hidden">Appraisal cycles</caption>
              <thead>
                <tr>
                  <th>Cycle</th>
                  <th>Period</th>
                  <th>Deadline</th>
                  <th>Approval</th>
                  <th>Status</th>
                  <th className="num-col">Done</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {l.cycles.data!.cycles.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.name}</strong>
                      <span className="muted small block-line">
                        {c.frequency} · {c.templateName}
                      </span>
                    </td>
                    <td>
                      {showDate(c.startDate)} to {showDate(c.endDate)}
                    </td>
                    <td>{showDate(c.submissionDeadline)}</td>
                    <td className="small">
                      Employee → Line manager{c.hrReview ? ' → HR' : ''}
                      {c.finalApproverName ? ` → ${c.finalApproverName}` : ''}
                      {c.requireAcknowledgement ? ' → Employee' : ''}
                    </td>
                    <td>
                      <Badge
                        tone={
                          c.status === 'active'
                            ? 'success'
                            : c.status === 'draft'
                              ? 'neutral'
                              : 'warning'
                        }
                      >
                        {c.status}
                      </Badge>
                    </td>
                    <td className="num-col">
                      {c.completed} / {c.appraisals}
                    </td>
                    <td className="num-col">
                      {can('hr:appraisal:edit') && c.status === 'draft' && (
                        <Button small loading={s.pending} onClick={() => act(c, 'active')}>
                          Start
                        </Button>
                      )}
                      {can('hr:appraisal:edit') && c.status === 'active' && (
                        <Button
                          small
                          variant="ghost"
                          loading={s.pending}
                          onClick={() => act(c, 'closed')}
                        >
                          Close
                        </Button>
                      )}
                      <Link
                        className="btn btn-ghost btn-sm"
                        href={`/hr/performance?tab=appraisals`}
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <CycleModal onClose={() => setOpen(false)} />}
    </>
  );
}

function CycleModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const l = useLists();
  const templates = useApi<{ templates: Template[] }>('/hr/performance/templates');
  const team = useApi<{ people: Person[] }>('/hr/performance/team');
  const [f, setF] = useState({
    name: '',
    frequency: 'quarterly',
    startDate: '',
    endDate: '',
    submissionDeadline: '',
    templateId: '',
    finalApproverId: '',
    hrReview: true,
    requireAcknowledgement: true,
  });
  const [depts, setDepts] = useState<string[]>([]);
  const [emps, setEmps] = useState<string[]>([]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/hr/performance/cycles', {
        method: 'POST',
        body: {
          ...f,
          name: f.name.trim(),
          finalApproverId: f.finalApproverId || null,
          departmentIds: depts.length ? depts : null,
          employeeIds: emps.length ? emps : null,
        },
      });
      await qc.invalidateQueries();
      toast('Cycle created as a draft. Start it when ready.');
      onClose();
    });
  };
  const shownEmps = (l.emps.data?.employees ?? []).filter(
    (x) => !depts.length || (x.departmentId && depts.includes(x.departmentId)),
  );
  return (
    <Modal open onClose={onClose} title="New appraisal cycle" wide error={s.message}>
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <div className="form-grid">
          <TextField
            label="Name"
            value={f.name}
            onChange={set('name')}
            required
            placeholder="e.g. Q1 2027"
          />
          <SelectField label="Frequency" value={f.frequency} onChange={set('frequency')}>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="biannual">Twice a year</option>
            <option value="annual">Annual</option>
          </SelectField>
          <TextField
            label="Period starts"
            type="date"
            value={f.startDate}
            onChange={set('startDate')}
            required
          />
          <TextField
            label="Period ends"
            type="date"
            value={f.endDate}
            onChange={set('endDate')}
            required
          />
          <TextField
            label="Submission deadline"
            type="date"
            min={lagosToday()}
            value={f.submissionDeadline}
            onChange={set('submissionDeadline')}
            required
          />
          <SelectField label="Template" value={f.templateId} onChange={set('templateId')} required>
            <option value="">Choose…</option>
            {(templates.data?.templates ?? [])
              .filter((t) => t.isActive)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </SelectField>
          <fieldset className="full plain-fieldset">
            <legend className="label">Departments (none ticked: every department)</legend>
            <div className="check-grid">
              {(l.depts.data?.departments ?? [])
                .filter((d) => d.isActive)
                .map((d) => (
                  <label className="check" key={d.id}>
                    <input
                      type="checkbox"
                      checked={depts.includes(d.id)}
                      onChange={(e) =>
                        setDepts((x) =>
                          e.target.checked ? [...x, d.id] : x.filter((y) => y !== d.id),
                        )
                      }
                    />
                    {d.name}
                  </label>
                ))}
            </div>
          </fieldset>
          <details className="full">
            <summary>
              Only some employees (
              {emps.length ? `${emps.length} chosen` : 'everyone in the departments above'})
            </summary>
            <div className="check-grid">
              {shownEmps.map((x) => (
                <label className="check" key={x.id}>
                  <input
                    type="checkbox"
                    checked={emps.includes(x.id)}
                    onChange={(e) =>
                      setEmps((y) =>
                        e.target.checked ? [...y, x.id] : y.filter((z) => z !== x.id),
                      )
                    }
                  />
                  {x.fullName}
                </label>
              ))}
            </div>
          </details>
          <h3 className="full">Approval</h3>
          <p className="full muted small">
            Each employee’s line manager (from their HR record) reviews their appraisal. HR can
            change the reviewer on any appraisal.
          </p>
          <label className="check">
            <input
              type="checkbox"
              checked={f.hrReview}
              onChange={(e) => setF((x) => ({ ...x, hrReview: e.target.checked }))}
            />
            HR reviews after the line manager
          </label>
          <SelectField
            label="Final approver"
            value={f.finalApproverId}
            onChange={set('finalApproverId')}
          >
            <option value="">None</option>
            {(team.data?.people ?? []).map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.name}
              </option>
            ))}
          </SelectField>
          <label className="check full">
            <input
              type="checkbox"
              checked={f.requireAcknowledgement}
              onChange={(e) => setF((x) => ({ ...x, requireAcknowledgement: e.target.checked }))}
            />
            The employee acknowledges the result
          </label>
        </div>
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            Create cycle
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// --------------------------------------------------------------------------------------------------- templates

const DEFAULT_CRITERIA: Criterion[] = [
  ['quality', 'Quality of work', 15],
  ['productivity', 'Productivity', 15],
  ['targets', 'Target achievement', 10],
  ['attendance', 'Attendance and punctuality', 10],
  ['communication', 'Communication skills', 10],
  ['teamwork', 'Teamwork', 10],
  ['initiative', 'Initiative and innovation', 10],
  ['problem_solving', 'Problem-solving ability', 10],
  ['conduct', 'Professional conduct', 5],
  ['leadership', 'Leadership skills', 5],
].map(([key, name, weight]) => ({
  key: key as string,
  name: name as string,
  description: null,
  weight: weight as number,
}));

function Templates() {
  const { can } = useSession();
  const q = useApi<{ templates: Template[] }>('/hr/performance/templates');
  const [editing, setEditing] = useState<Template | 'new' | null>(null);
  return (
    <Card>
      <div className="card-head">
        <h2>Appraisal templates</h2>
        {can('hr:appraisal:create') && (
          <Button small onClick={() => setEditing('new')}>
            <Icon name="plus" size="sm" /> New template
          </Button>
        )}
      </div>
      {(q.data?.templates.length ?? 0) === 0 ? (
        <p className="muted">
          Make a template for each group you appraise differently: departments, positions or
          categories.
        </p>
      ) : (
        <ul className="plan-list">
          {q.data!.templates.map((t) => (
            <li key={t.id}>
              <div className="plan-head">
                <strong>{t.name}</strong>
                {!t.isActive && <Badge tone="neutral">Not in use</Badge>}
                <span className="muted small">
                  {[t.departmentName, t.designationName].filter(Boolean).join(' · ') ||
                    'Any department'}{' '}
                  · KPIs {t.kpiWeight}%, assessment {100 - t.kpiWeight}% · used in {t.cycles} cycle
                  {t.cycles === 1 ? '' : 's'}
                </span>
                {can('hr:appraisal:edit') && (
                  <Button small variant="ghost" onClick={() => setEditing(t)}>
                    Edit
                  </Button>
                )}
              </div>
              <p className="small">
                {t.criteria.map((c) => `${c.name} ${c.weight}%`).join(' · ') || 'KPIs only'}
              </p>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <TemplateModal
          template={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

function TemplateModal({ template, onClose }: { template?: Template; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const l = useLists();
  const desigs = useApi<{ designations: Dept[] }>('/hr/designations');
  const [f, setF] = useState({
    name: template?.name ?? '',
    description: template?.description ?? '',
    departmentId: template?.departmentId ?? '',
    designationId: template?.designationId ?? '',
    kpiWeight: String(template?.kpiWeight ?? 50),
    isActive: template?.isActive ?? true,
  });
  const [criteria, setCriteria] = useState<Criterion[]>(template?.criteria ?? DEFAULT_CRITERIA);
  const total = criteria.reduce((t, c) => t + (Number(c.weight) || 0), 0);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const body = {
        name: f.name.trim(),
        description: f.description.trim() || null,
        departmentId: f.departmentId || null,
        designationId: f.designationId || null,
        kpiWeight: Number(f.kpiWeight) || 0,
        isActive: f.isActive,
        criteria: criteria
          .filter((c) => c.name.trim())
          .map((c) => ({ ...c, name: c.name.trim(), weight: Number(c.weight) || 0 })),
      };
      await api(
        template ? `/hr/performance/templates/${template.id}` : '/hr/performance/templates',
        {
          method: template ? 'PUT' : 'POST',
          body,
        },
      );
      await qc.invalidateQueries();
      toast('Template saved');
      onClose();
    });
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={template ? `Edit: ${template.name}` : 'New appraisal template'}
      wide
      error={s.message}
    >
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <div className="form-grid">
          <TextField label="Name" value={f.name} onChange={set('name')} required />
          <TextField
            label="Share of score from KPIs (%)"
            inputMode="numeric"
            value={f.kpiWeight}
            onChange={set('kpiWeight')}
            hint="The rest comes from the criteria below."
          />
          <SelectField label="For department" value={f.departmentId} onChange={set('departmentId')}>
            <option value="">Any</option>
            {(l.depts.data?.departments ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
          <SelectField label="For position" value={f.designationId} onChange={set('designationId')}>
            <option value="">Any</option>
            {(desigs.data?.designations ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
          <div className="full">
            <TextAreaField
              label="Description"
              rows={2}
              value={f.description}
              onChange={set('description')}
            />
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={f.isActive}
              onChange={(e) => setF((x) => ({ ...x, isActive: e.target.checked }))}
            />{' '}
            In use
          </label>
        </div>
        <h3>
          Assessment criteria{' '}
          <span
            className={total === 100 || criteria.length === 0 ? 'muted small' : 'field-error small'}
          >
            (weights add up to {total}%{total === 100 ? '' : '; they must make 100'})
          </span>
        </h3>
        {criteria.map((c, i) => (
          <div className="question-row" key={i}>
            <TextField
              label={`Criterion ${i + 1}`}
              value={c.name}
              onChange={(e) =>
                setCriteria((cs) =>
                  cs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                )
              }
            />
            <TextField
              label="Weight %"
              inputMode="numeric"
              value={String(c.weight)}
              onChange={(e) =>
                setCriteria((cs) =>
                  cs.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) || 0 } : x)),
                )
              }
            />
            <Button
              type="button"
              small
              variant="ghost"
              aria-label={`Remove criterion ${i + 1}`}
              onClick={() => setCriteria((cs) => cs.filter((_, j) => j !== i))}
            >
              <Icon name="trash-2" size="sm" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          small
          variant="secondary"
          onClick={() =>
            setCriteria((cs) => [
              ...cs,
              { key: `c_${Date.now().toString(36)}`, name: '', description: null, weight: 0 },
            ])
          }
        >
          <Icon name="plus" size="sm" /> Add a criterion
        </Button>
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending} disabled={criteria.length > 0 && total !== 100}>
            Save template
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// -------------------------------------------------------------------------------------------------------- KPIs

function Kpis() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const [f, setF] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const q = useApi<{ kpis: Kpi[] }>('/hr/performance/kpis', clean(f));
  return (
    <>
      <Filters
        value={f}
        onChange={(v) =>
          setF({
            cycleId: v.cycleId ?? '',
            departmentId: v.departmentId ?? '',
            employeeId: v.employeeId ?? '',
          })
        }
        extra
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <Card>
        <div className="card-head">
          <h2>KPIs</h2>
          {can('hr:appraisal:create') && (
            <Button small onClick={() => setOpen(true)}>
              <Icon name="plus" size="sm" /> Set a KPI
            </Button>
          )}
        </div>
        {(q.data?.kpis.length ?? 0) === 0 ? (
          <p className="muted">No KPIs match.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table compact">
              <caption className="visually-hidden">KPIs</caption>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>KPI</th>
                  <th className="num-col">Weight</th>
                  <th className="num-col">Target</th>
                  <th className="num-col">Achieved</th>
                  <th className="num-col">Rate</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {q.data!.kpis.map((k) => (
                  <tr key={k.id}>
                    <td>{k.employeeName}</td>
                    <td>
                      <strong>{k.name}</strong>
                      <span className="muted small block-line">
                        {k.cycleName ?? 'No cycle'}
                        {k.deadline ? ` · by ${showDate(k.deadline)}` : ''}
                      </span>
                    </td>
                    <td className="num-col">{k.weight}%</td>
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
                    <td className="num-col">
                      {can('hr:appraisal:delete') && (
                        <Button
                          small
                          variant="ghost"
                          aria-label={`Remove ${k.name} from ${k.employeeName}`}
                          onClick={() =>
                            void s.run(async () => {
                              await api(`/hr/performance/kpis/${k.id}`, { method: 'DELETE' });
                              await qc.invalidateQueries();
                              toast('KPI removed');
                            })
                          }
                        >
                          <Icon name="trash-2" size="sm" />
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
      {open && <KpiModal onClose={() => setOpen(false)} />}
    </>
  );
}

function KpiModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const l = useLists();
  const [scope, setScope] = useState<'employee' | 'department'>('employee');
  const [f, setF] = useState({
    employeeId: '',
    departmentId: '',
    cycleId: '',
    name: '',
    description: '',
    kind: 'numeric',
    target: '',
    unit: '',
    higherIsBetter: true,
    weight: '100',
    startDate: '',
    deadline: '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const r = await api<{ created: number }>('/hr/performance/kpis', {
        method: 'POST',
        body: {
          ...(scope === 'employee'
            ? { employeeId: f.employeeId }
            : { departmentId: f.departmentId }),
          cycleId: f.cycleId || null,
          name: f.name.trim(),
          description: f.description.trim() || null,
          kind: f.kind,
          target:
            f.kind === 'milestone'
              ? 1
              : f.kind === 'rating'
                ? Number(f.target || 5)
                : Number(f.target.replace(/,/g, '')),
          unit: f.unit.trim() || null,
          higherIsBetter: f.higherIsBetter,
          weight: Number(f.weight) || 0,
          startDate: f.startDate || null,
          deadline: f.deadline || null,
        },
      });
      await qc.invalidateQueries();
      toast(`KPI set for ${r.created} employee${r.created === 1 ? '' : 's'}`);
      onClose();
    });
  };
  return (
    <Modal open onClose={onClose} title="Set a KPI" wide error={s.message}>
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <div className="form-grid">
          <SelectField
            label="For"
            value={scope}
            onChange={(e) => setScope(e.target.value as 'employee' | 'department')}
          >
            <option value="employee">One employee</option>
            <option value="department">Everyone in a department</option>
          </SelectField>
          {scope === 'employee' ? (
            <SelectField
              label="Employee"
              value={f.employeeId}
              onChange={set('employeeId')}
              required
            >
              <option value="">Choose…</option>
              {(l.emps.data?.employees ?? []).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.fullName} ({x.staffNo})
                </option>
              ))}
            </SelectField>
          ) : (
            <SelectField
              label="Department"
              value={f.departmentId}
              onChange={set('departmentId')}
              required
            >
              <option value="">Choose…</option>
              {(l.depts.data?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </SelectField>
          )}
          <SelectField label="Appraisal cycle" value={f.cycleId} onChange={set('cycleId')}>
            <option value="">None (an ongoing target)</option>
            {(l.cycles.data?.cycles ?? [])
              .filter((c) => c.status !== 'closed')
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </SelectField>
          <TextField
            label="KPI name"
            value={f.name}
            onChange={set('name')}
            required
            placeholder="e.g. Monthly revenue"
          />
          <SelectField label="Kind" value={f.kind} onChange={set('kind')}>
            <option value="numeric">A number to reach (money, units, %)</option>
            <option value="milestone">Done or not done</option>
            <option value="rating">A rating out of a scale</option>
          </SelectField>
          {f.kind === 'numeric' && (
            <>
              <TextField
                label="Target"
                inputMode="decimal"
                value={f.target}
                onChange={set('target')}
                required
                placeholder="1,000,000"
              />
              <TextField
                label="Unit"
                value={f.unit}
                onChange={set('unit')}
                placeholder="NGN, units, customers, %"
              />
              <label className="check">
                <input
                  type="checkbox"
                  checked={!f.higherIsBetter}
                  onChange={(e) => setF((x) => ({ ...x, higherIsBetter: !e.target.checked }))}
                />
                Lower is better (complaints, errors, late deliveries)
              </label>
            </>
          )}
          {f.kind === 'rating' && (
            <TextField
              label="Out of"
              inputMode="numeric"
              value={f.target}
              onChange={set('target')}
              placeholder="5"
            />
          )}
          <TextField
            label="Weight (%)"
            inputMode="numeric"
            value={f.weight}
            onChange={set('weight')}
            required
            hint="How much it counts among the employee’s KPIs."
          />
          <TextField label="Starts" type="date" value={f.startDate} onChange={set('startDate')} />
          <TextField label="Deadline" type="date" value={f.deadline} onChange={set('deadline')} />
          <div className="full">
            <TextAreaField
              label="Description"
              rows={2}
              value={f.description}
              onChange={set('description')}
            />
          </div>
        </div>
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            Set KPI
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------------- plans

function Plans() {
  const { can } = useSession();
  const l = useLists();
  const [status, setStatus] = useState('');
  const [employee, setEmployee] = useState('');
  const [creatingFor, setCreatingFor] = useState('');
  const [open, setOpen] = useState(false);
  const [updating, setUpdating] = useState<Plan | null>(null);
  const q = useApi<{ plans: Plan[] }>('/hr/performance/plans', {
    ...(status ? { status } : {}),
    ...(employee ? { employeeId: employee } : {}),
  });
  return (
    <>
      <div className="toolbar">
        <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          <option value="open">Open</option>
          <option value="in_progress">In progress</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </SelectField>
        <SelectField
          label="Employee"
          value={employee}
          onChange={(e) => setEmployee(e.target.value)}
        >
          <option value="">Everyone</option>
          {(l.emps.data?.employees ?? []).map((x) => (
            <option key={x.id} value={x.id}>
              {x.fullName}
            </option>
          ))}
        </SelectField>
        {can('hr:appraisal:create') && (
          <div className="toolbar-end">
            <SelectField
              label="New plan for"
              value={creatingFor}
              onChange={(e) => setCreatingFor(e.target.value)}
            >
              <option value="">Choose an employee…</option>
              {(l.emps.data?.employees ?? []).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.fullName}
                </option>
              ))}
            </SelectField>
            <Button disabled={!creatingFor} onClick={() => setOpen(true)}>
              New plan
            </Button>
          </div>
        )}
      </div>
      <Card>
        {(q.data?.plans.length ?? 0) === 0 ? (
          <p className="muted">No plans match.</p>
        ) : (
          <>
            {q.data!.plans.map((p) => (
              <div key={p.id} className="plan-row">
                <p>
                  <strong>{p.employeeName}</strong>{' '}
                  {can('hr:appraisal:edit') && (
                    <Button small variant="ghost" onClick={() => setUpdating(p)}>
                      Update progress
                    </Button>
                  )}
                </p>
                <PlanList plans={[p]} />
              </div>
            ))}
          </>
        )}
      </Card>
      {open && creatingFor && (
        <PlanModal open onClose={() => setOpen(false)} employeeId={creatingFor} />
      )}
      {updating && <PlanUpdate plan={updating} onClose={() => setUpdating(null)} />}
    </>
  );
}

function PlanUpdate({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const [status, setStatus] = useState(plan.status);
  const [note, setNote] = useState(plan.progressNote ?? '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api(`/hr/performance/plans/${plan.id}`, {
        method: 'PATCH',
        body: { status, progressNote: note.trim() || null },
      });
      await qc.invalidateQueries();
      toast('Plan updated');
      onClose();
    });
  };
  return (
    <Modal open onClose={onClose} title={`Progress: ${plan.employeeName}`} error={s.message}>
      <form onSubmit={submit}>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <SelectField
          label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value as Plan['status'])}
        >
          <option value="open">Open</option>
          <option value="in_progress">In progress</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </SelectField>
        <TextAreaField
          label="Progress"
          rows={4}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="form-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ recommendations

function Recommendations() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const [status, setStatus] = useState('proposed');
  const [note, setNote] = useState<Record<string, string>>({});
  const q = useApi<{ recommendations: Recommendation[] }>(
    '/hr/performance/recommendations',
    status ? { status } : undefined,
  );
  const decide = (r: Recommendation, decision: 'approved' | 'rejected') =>
    void s.run(async () => {
      await api(`/hr/performance/recommendations/${r.id}/decision`, {
        method: 'POST',
        body: { decision, ...(note[r.id]?.trim() ? { note: note[r.id]!.trim() } : {}) },
      });
      await qc.invalidateQueries();
      toast(
        decision === 'approved'
          ? 'Approved. Any pay or role change is still made separately.'
          : 'Rejected',
      );
    });
  return (
    <>
      <div className="toolbar">
        <SelectField label="Show" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="proposed">Waiting for a decision</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="">All</option>
        </SelectField>
      </div>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <Card>
        {(q.data?.recommendations.length ?? 0) === 0 ? (
          <p className="muted">Nothing here.</p>
        ) : (
          <ul className="plan-list">
            {q.data!.recommendations.map((r) => (
              <li key={r.id}>
                <div className="plan-head">
                  <strong>{RECOMMENDATION_LABEL[r.kind] ?? r.kind}</strong> for{' '}
                  <Link className="link" href={`/hr/performance/appraisals/${r.appraisalId}`}>
                    {r.employeeName}
                  </Link>
                  <Badge
                    tone={
                      r.status === 'approved'
                        ? 'success'
                        : r.status === 'rejected'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {r.status}
                  </Badge>
                  <span className="muted small">proposed by {r.proposedBy ?? '—'}</span>
                </div>
                <p>{r.details}</p>
                {r.status === 'proposed' && can('hr:appraisal:approve') ? (
                  <div className="toolbar">
                    <TextField
                      label="Note"
                      value={note[r.id] ?? ''}
                      onChange={(e) => setNote((x) => ({ ...x, [r.id]: e.target.value }))}
                    />
                    <Button small loading={s.pending} onClick={() => decide(r, 'approved')}>
                      Approve
                    </Button>
                    <Button
                      small
                      variant="ghost"
                      loading={s.pending}
                      onClick={() => decide(r, 'rejected')}
                    >
                      Reject
                    </Button>
                  </div>
                ) : r.decidedBy ? (
                  <p className="muted small">
                    Decided by {r.decidedBy}
                    {r.decisionNote ? `: ${r.decisionNote}` : ''}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <p className="muted small">
          Approving records the decision only. Promotions, pay and bonuses are changed in HR and
          Payroll by the people responsible.
        </p>
      </Card>
    </>
  );
}

// ----------------------------------------------------------------------------------------------- rating bands

function Bands() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();
  const q = useApi<{ bands: Array<{ min: number; label: string }> }>('/hr/performance/bands');
  const [rows, setRows] = useState<Array<{ min: string; label: string }> | null>(null);
  const shown = rows ?? (q.data?.bands ?? []).map((b) => ({ min: String(b.min), label: b.label }));
  const save = () =>
    void s.run(async () => {
      await api('/hr/performance/bands', {
        method: 'PUT',
        body: {
          bands: shown
            .filter((b) => b.label.trim())
            .map((b) => ({ min: Number(b.min) || 0, label: b.label.trim() })),
        },
      });
      await qc.invalidateQueries();
      setRows(null);
      toast('Rating scale saved. New scores use it.');
    });
  return (
    <Card>
      <h2>Rating scale</h2>
      <p className="muted small">
        The rating an overall score earns. Each rating starts at its score and runs up to the next
        one.
      </p>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      {shown.map((b, i) => (
        <div className="question-row" key={i}>
          <TextField
            label="From score (%)"
            inputMode="numeric"
            value={b.min}
            disabled={!can('hr:appraisal:edit')}
            onChange={(e) =>
              setRows(shown.map((x, j) => (j === i ? { ...x, min: e.target.value } : x)))
            }
          />
          <TextField
            label="Rating"
            value={b.label}
            disabled={!can('hr:appraisal:edit')}
            onChange={(e) =>
              setRows(shown.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))
            }
          />
          {can('hr:appraisal:edit') && shown.length > 2 && (
            <Button
              type="button"
              small
              variant="ghost"
              aria-label={`Remove ${b.label}`}
              onClick={() => setRows(shown.filter((_, j) => j !== i))}
            >
              <Icon name="trash-2" size="sm" />
            </Button>
          )}
        </div>
      ))}
      {can('hr:appraisal:edit') && (
        <div className="form-actions">
          {shown.length < 10 && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRows([...shown, { min: '', label: '' }])}
            >
              Add a rating
            </Button>
          )}
          <Button loading={s.pending} disabled={rows === null} onClick={save}>
            Save scale
          </Button>
        </div>
      )}
    </Card>
  );
}
