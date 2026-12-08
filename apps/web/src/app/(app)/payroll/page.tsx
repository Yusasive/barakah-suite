'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import { fmtPeriod, RUN_STATUS_TONE, type PayrollRunSummary } from '@/lib/payroll-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';
import { ExportRows, nairaCell } from '@/components/list-export';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export default function PayrollRunsPage() {
  const { can } = useSession();
  const toast = useToast();
  const router = useRouter();
  const qc = useQueryClient();
  const s = useSubmit();

  const today = lagosToday();
  const curYear = Number(today.slice(0, 4));
  const curMonth = Number(today.slice(5, 7));

  const [status, setStatus] = useState('');
  const [yearFilter, setYearFilter] = useState(String(curYear));
  const [open, setOpen] = useState(false);

  const [runType, setRunType] = useState<'regular' | 'thirteenth_month' | 'bonus'>('regular');
  const [periodYear, setPeriodYear] = useState(String(curYear));
  const [periodMonth, setPeriodMonth] = useState(String(curMonth));
  const [departmentId, setDepartmentId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [notes, setNotes] = useState('');

  const q = useApi<{ runs: PayrollRunSummary[] }>('/payroll/runs', {
    status: status || undefined,
    year: yearFilter || undefined,
  });
  const deptsQ = useApi<{ departments: Array<{ id: string; name: string }> }>('/hr/departments');
  const prjQ = useApi<{
    projects: Array<{ id: string; code: string; name: string; status: string }>;
  }>('/projects', { limit: 200 }, { enabled: open && can('projects:project:read') });

  const runs = q.data?.runs ?? [];
  const activeRuns = runs.filter((r) => r.status !== 'cancelled');
  const totalNet = activeRuns.reduce((sum, r) => sum + BigInt(r.totalNet), 0n);
  const totalPaye = activeRuns.reduce((sum, r) => sum + BigInt(r.totalPaye), 0n);
  const pendingCount = runs.filter((r) => r.status === 'pending_approval').length;

  const createRun = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const res = await api<{ id: string; number: string }>('/payroll/runs', {
        method: 'POST',
        body: {
          runType,
          periodYear: Number(periodYear),
          periodMonth: Number(periodMonth),
          departmentId: departmentId || null,
          projectId: projectId || null,
          notes: notes || null,
        },
      });
      toast(`Payroll run ${res.number} calculated`);
      setOpen(false);
      await qc.invalidateQueries();
      router.push(`/payroll/runs/${res.id}`);
    });
  };

  return (
    <>
      <PageHead
        title="Schedule"
        sub="Calculate monthly salaries, Nigerian PAYE, pension and NHF, approve with separation of duties, post to the ledger, and export bank transfer files."
        actions={
          <div className="actions">
            <ExportRows
              fileName="payroll-schedules"
              rows={q.data?.runs}
              columns={[
                { title: 'Schedule', value: (r) => r.number },
                {
                  title: 'Period',
                  value: (r) => `${r.periodYear}-${String(r.periodMonth).padStart(2, '0')}`,
                },
                { title: 'Type', value: (r) => r.runType.replace(/_/g, ' ') },
                { title: 'Branch', value: (r) => r.branchName },
                { title: 'Department', value: (r) => r.departmentName },
                { title: 'Staff', value: (r) => r.employeeCount },
                { title: 'Gross', value: (r) => nairaCell(r.totalGross) },
                { title: 'Deductions', value: (r) => nairaCell(r.totalDeductions) },
                { title: 'PAYE', value: (r) => nairaCell(r.totalPaye) },
                { title: 'Pension (employee)', value: (r) => nairaCell(r.totalPensionEmployee) },
                { title: 'Pension (employer)', value: (r) => nairaCell(r.totalPensionEmployer) },
                { title: 'NHF', value: (r) => nairaCell(r.totalNhf) },
                { title: 'Net pay', value: (r) => nairaCell(r.totalNet) },
                { title: 'Status', value: (r) => r.status.replace(/_/g, ' ') },
              ]}
            />
            {can('payroll:run:create') && (
              <Button onClick={() => setOpen(true)}>
                <Icon name="plus" size="sm" /> New schedule
              </Button>
            )}
          </div>
        }
      />

      <div className="stats">
        <Stat icon="clipboard-list" label="Schedules this year" value={String(activeRuns.length)} />
        <Stat icon="hourglass" label="Pending approval" value={String(pendingCount)} />
        <Stat icon="banknote" label="Total net pay" value={<Money kobo={totalNet} />} />
        <Stat icon="banknote" label="Total PAYE" value={<Money kobo={totalPaye} />} />
      </div>

      <Card>
        <div className="toolbar">
          <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option value="calculated">Calculated</option>
            <option value="pending_approval">Pending approval</option>
            <option value="posted">Posted (awaiting payment)</option>
            <option value="paid">Paid</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </SelectField>
          <TextField
            label="Year"
            type="number"
            min="2000"
            max="2100"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
          />
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : runs.length === 0 ? (
          <EmptyState icon="wallet" title="No payroll runs yet">
            Assign salary structures to employees first, then start your first payroll run.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Period</th>
                  <th>Type</th>
                  <th>Scope</th>
                  <th className="num-col">Staff</th>
                  <th className="num-col">Gross</th>
                  <th className="num-col">Net pay</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/payroll/runs/${r.id}`} className="mono">
                        <strong>{r.number}</strong>
                      </Link>
                    </td>
                    <td>{fmtPeriod(r.periodYear, r.periodMonth)}</td>
                    <td>{r.runType.replace('_', ' ')}</td>
                    <td>{r.departmentName ?? r.branchName ?? 'All staff'}</td>
                    <td className="num-col">{r.employeeCount}</td>
                    <td className="num-col">
                      <Money kobo={r.totalGross} />
                    </td>
                    <td className="num-col">
                      <strong>
                        <Money kobo={r.totalNet} />
                      </strong>
                    </td>
                    <td>
                      <Badge tone={RUN_STATUS_TONE[r.status] ?? 'neutral'}>
                        {r.status.replace('_', ' ')}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="New schedule">
        <form onSubmit={createRun}>
          <div className="form-grid">
            <SelectField
              label="Run type"
              value={runType}
              onChange={(e) =>
                setRunType(e.target.value as 'regular' | 'thirteenth_month' | 'bonus')
              }
            >
              <option value="regular">Regular monthly payroll</option>
              <option value="thirteenth_month">13th month</option>
              <option value="bonus">Bonus run</option>
            </SelectField>
            <SelectField
              label="Department (optional)"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              <option value="">All departments</option>
              {(deptsQ.data?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </SelectField>
            {can('projects:project:read') && (
              <SelectField
                label="Project (optional)"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">Not linked to a project</option>
                {(prjQ.data?.projects ?? [])
                  .filter((p) => !['completed', 'cancelled'].includes(p.status))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
              </SelectField>
            )}
            <SelectField
              label="Month"
              value={periodMonth}
              onChange={(e) => setPeriodMonth(e.target.value)}
            >
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Year"
              type="number"
              min="2000"
              max={curYear}
              value={periodYear}
              onChange={(e) => setPeriodYear(e.target.value)}
              required
            />
            <div className="full">
              <TextField
                label="Notes (optional)"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Calculate payroll
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
