'use client';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHead,
  Skeleton,
  Stat,
  TextField,
} from '@barakah/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { SectionSelect } from '@/components/list-kit';
import { apiFile, saveFile } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

type ReportKey = 'headcount' | 'leave' | 'attendance';
const REPORTS: Array<{ key: ReportKey; label: string; blurb: string }> = [
  {
    key: 'headcount',
    label: 'Headcount by department',
    blurb: 'Active, on-leave and suspended staff grouped by department.',
  },
  {
    key: 'leave',
    label: 'Leave balances',
    blurb: 'Annual leave entitlement, approved days used and remaining balance per employee.',
  },
  {
    key: 'attendance',
    label: 'Attendance summary',
    blurb: 'Present, late, absent days and total overtime minutes per employee.',
  },
];

export default function HrReportsPage() {
  return (
    <Suspense fallback={<Skeleton lines={5} />}>
      <HrReportsView />
    </Suspense>
  );
}

function HrReportsView() {
  const pick = (useSearchParams().get('r') ?? 'headcount') as ReportKey;
  const rep = REPORTS.find((r) => r.key === pick) ?? REPORTS[0]!;
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const exp = useSubmit();

  const headQ = useApi<{
    totalCurrent: number;
    rows: Array<{
      department: string;
      active: number;
      onLeave: number;
      suspended: number;
      totalCurrent: number;
    }>;
  }>('/hr/reports/headcount', undefined, { enabled: rep.key === 'headcount' });

  const leaveQ = useApi<{
    year: number;
    rows: Array<{
      staffNo: string;
      employeeName: string;
      leaveType: string;
      entitled: number;
      used: number;
      remaining: number;
    }>;
  }>('/hr/reports/leave-balances', undefined, { enabled: rep.key === 'leave' });

  const attQ = useApi<{
    rows: Array<{
      staffNo: string;
      employeeName: string;
      department: string;
      presentDays: number;
      lateDays: number;
      absentDays: number;
      totalOvertimeMinutes: number;
    }>;
  }>(
    '/hr/reports/attendance-summary',
    { from: from || undefined, to: to || undefined },
    { enabled: rep.key === 'attendance' },
  );

  const download = (path: string, format: 'xlsx' | 'pdf', filename: string) =>
    void exp.run(async () => {
      const query: Record<string, string> = { format };
      if (rep.key === 'attendance') {
        if (from) query.from = from;
        if (to) query.to = to;
      }
      const { blob, fileName } = await apiFile(path, { query });
      saveFile(blob, fileName || filename);
    });

  return (
    <>
      <PageHead title="HR reports" sub="Headcount, leave balances and attendance summaries." />

      <nav className="subnav report-nav" aria-label="HR reports">
        <SectionSelect
          label="Report"
          current={`/hr/reports?r=${rep.key}`}
          groups={[
            { items: REPORTS.map((r) => ({ href: `/hr/reports?r=${r.key}`, label: r.label })) },
          ]}
        />
        <div className="subnav-items">
          {REPORTS.map((r) => (
            <Link
              key={r.key}
              className="subnav-item"
              href={`/hr/reports?r=${r.key}`}
              aria-current={r.key === rep.key ? 'page' : undefined}
            >
              {r.label}
            </Link>
          ))}
        </div>
      </nav>

      {exp.message && <Alert tone="danger">{exp.message}</Alert>}

      <Card>
        <p className="report-blurb">{rep.blurb}</p>

        {rep.key !== 'leave' && (
          <div className="toolbar">
            {rep.key === 'attendance' && (
              <>
                <TextField
                  label="From"
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
                <TextField
                  label="To"
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </>
            )}
            <div className="toolbar-end">
              <Button
                allowReadOnly
                small
                variant="secondary"
                loading={exp.pending}
                onClick={() =>
                  download(
                    rep.key === 'headcount'
                      ? '/hr/reports/headcount'
                      : '/hr/reports/attendance-summary',
                    'xlsx',
                    rep.key === 'headcount' ? 'hr-headcount.xlsx' : 'hr-attendance.xlsx',
                  )
                }
              >
                <Icon name="download" size="sm" /> Excel
              </Button>
              <Button
                allowReadOnly
                small
                variant="secondary"
                loading={exp.pending}
                onClick={() =>
                  download(
                    rep.key === 'headcount'
                      ? '/hr/reports/headcount'
                      : '/hr/reports/attendance-summary',
                    'pdf',
                    rep.key === 'headcount' ? 'hr-headcount.pdf' : 'hr-attendance.pdf',
                  )
                }
              >
                <Icon name="download" size="sm" /> PDF
              </Button>
            </div>
          </div>
        )}

        {rep.key === 'headcount' &&
          (headQ.isPending ? (
            <Skeleton lines={4} />
          ) : headQ.isError ? (
            <Alert tone="danger">{headQ.error.message}</Alert>
          ) : (
            <>
              <div className="stats">
                <Stat
                  icon="users"
                  label="Total current staff"
                  value={String(headQ.data.totalCurrent)}
                />
                <Stat
                  icon="building"
                  label="Departments represented"
                  value={String(headQ.data.rows.length)}
                />
              </div>
              {headQ.data.rows.length === 0 ? (
                <EmptyState icon="users" title="No staff recorded yet">
                  Add employees to see headcount by department.
                </EmptyState>
              ) : (
                <div className="table-wrap stack">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Department</th>
                        <th className="num-col">Active</th>
                        <th className="num-col">On leave</th>
                        <th className="num-col">Suspended</th>
                        <th className="num-col">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {headQ.data.rows.map((r) => (
                        <tr key={r.department}>
                          <td>{r.department}</td>
                          <td className="num-col">{r.active}</td>
                          <td className="num-col">{r.onLeave}</td>
                          <td className="num-col">{r.suspended}</td>
                          <td className="num-col">
                            <strong>{r.totalCurrent}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ))}

        {rep.key === 'leave' &&
          (leaveQ.isPending ? (
            <Skeleton lines={4} />
          ) : leaveQ.isError ? (
            <Alert tone="danger">{leaveQ.error.message}</Alert>
          ) : leaveQ.data.rows.length === 0 ? (
            <EmptyState icon="calendar" title="No leave balances yet">
              Add employees to see annual leave balances.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Staff No</th>
                    <th>Employee</th>
                    <th>Leave type</th>
                    <th className="num-col">Entitled</th>
                    <th className="num-col">Used</th>
                    <th className="num-col">Remaining</th>
                  </tr>
                </thead>
                <tbody>
                  {leaveQ.data.rows.map((r, i) => (
                    <tr key={`${r.staffNo}-${r.leaveType}-${i}`}>
                      <td className="mono">{r.staffNo}</td>
                      <td>{r.employeeName}</td>
                      <td>{r.leaveType}</td>
                      <td className="num-col">{r.entitled}</td>
                      <td className="num-col">{r.used}</td>
                      <td className="num-col">
                        <strong>{r.remaining}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

        {rep.key === 'attendance' &&
          (attQ.isPending ? (
            <Skeleton lines={4} />
          ) : attQ.isError ? (
            <Alert tone="danger">{attQ.error.message}</Alert>
          ) : attQ.data.rows.length === 0 ? (
            <EmptyState icon="clock" title="No attendance data yet">
              Record attendance to see employee summaries.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Staff No</th>
                    <th>Employee</th>
                    <th>Department</th>
                    <th className="num-col">Present</th>
                    <th className="num-col">Late</th>
                    <th className="num-col">Absent</th>
                    <th className="num-col">Overtime (min)</th>
                  </tr>
                </thead>
                <tbody>
                  {attQ.data.rows.map((r) => (
                    <tr key={r.staffNo}>
                      <td className="mono">{r.staffNo}</td>
                      <td>{r.employeeName}</td>
                      <td>{r.department}</td>
                      <td className="num-col">{r.presentDays}</td>
                      <td className="num-col">{r.lateDays}</td>
                      <td className="num-col">{r.absentDays}</td>
                      <td className="num-col">{r.totalOvertimeMinutes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
      </Card>
    </>
  );
}
