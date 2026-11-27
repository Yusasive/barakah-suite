'use client';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Icon,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useState } from 'react';
import { apiFile, saveFile } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

type Tab = 'register' | 'departments' | 'paye' | 'pension' | 'nhf' | 'ytd';

export default function PayrollReportsPage() {
  const { can } = useSession();
  const toast = useToast();
  const s = useSubmit();
  const today = lagosToday();

  const [tab, setTab] = useState<Tab>('register');
  const [year, setYear] = useState(today.slice(0, 4));
  const [month, setMonth] = useState('');

  const regQ = useApi<{
    rows: Array<{
      runNumber: string;
      period: string;
      staffNo: string;
      employeeName: string;
      departmentName: string;
      grossPay: string;
      paye: string;
      pensionEmployee: string;
      nhf: string;
      netPay: string;
    }>;
    totals: {
      grossPay: string;
      paye: string;
      pensionEmployee: string;
      nhf: string;
      netPay: string;
    };
  }>(
    '/payroll/reports/register',
    { year: year || undefined, month: month || undefined },
    { enabled: tab === 'register' },
  );

  const deptQ = useApi<{
    rows: Array<{
      departmentName: string;
      employees: number;
      grossPay: string;
      pensionEmployer: string;
      totalCost: string;
      netPay: string;
    }>;
  }>(
    '/payroll/reports/departments',
    { year: year || undefined, month: month || undefined },
    { enabled: tab === 'departments' },
  );

  const statKind = tab === 'pension' ? 'pension' : tab === 'nhf' ? 'nhf' : 'paye';
  const statQ = useApi<{
    rows: Array<{
      period: string;
      staffNo: string;
      employeeName: string;
      grossPay: string;
      pensionablePay: string;
      pensionEmployee: string;
      pensionEmployer: string;
      remittance: string;
    }>;
    totalRemittance: string;
  }>(
    '/payroll/reports/statutory',
    { kind: statKind, year: year || undefined, month: month || undefined },
    { enabled: tab === 'paye' || tab === 'pension' || tab === 'nhf' },
  );

  const ytdQ = useApi<{
    year: number;
    rows: Array<{
      employeeId: string;
      staffNo: string;
      employeeName: string;
      departmentName: string;
      runsCount: number;
      grossPay: string;
      paye: string;
      pensionEmployee: string;
      pensionEmployer: string;
      netPay: string;
    }>;
  }>('/payroll/reports/ytd', { year: year || undefined }, { enabled: tab === 'ytd' });

  const download = (format: 'xlsx' | 'pdf') =>
    void s.run(async () => {
      const path =
        tab === 'register'
          ? '/payroll/reports/register'
          : tab === 'departments'
            ? '/payroll/reports/departments'
            : tab === 'ytd'
              ? '/payroll/reports/ytd'
              : '/payroll/reports/statutory';
      const f = await apiFile(path, {
        query: {
          kind: tab === 'paye' || tab === 'pension' || tab === 'nhf' ? statKind : undefined,
          year: year || undefined,
          month: tab === 'ytd' ? undefined : month || undefined,
          format,
        },
      });
      saveFile(f.blob, f.fileName);
      toast(`Downloaded ${format.toUpperCase()}`);
    });

  const canExport = can('payroll:run:export');

  return (
    <>
      <PageHead
        title="Payroll reports"
        sub="Payroll register, department cost summary, Nigerian statutory remittance schedules (PAYE, Pension, NHF), and year-to-date totals."
      />

      <nav className="subnav report-nav" aria-label="Payroll reports">
        <div className="section-select">
          <select
            className="select"
            aria-label="Payroll report"
            value={tab}
            onChange={(e) => setTab(e.target.value as Tab)}
          >
            <option value="register">Payroll register</option>
            <option value="departments">Department summary</option>
            <option value="paye">PAYE schedule</option>
            <option value="pension">Pension schedule</option>
            <option value="nhf">NHF schedule</option>
            <option value="ytd">Year-to-date</option>
          </select>
        </div>
        <div className="subnav-items">
          {(
            [
              ['register', 'Payroll register'],
              ['departments', 'Department summary'],
              ['paye', 'PAYE schedule'],
              ['pension', 'Pension schedule'],
              ['nhf', 'NHF schedule'],
              ['ytd', 'Year-to-date'],
            ] as Array<[Tab, string]>
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className="subnav-item"
              aria-current={tab === k ? 'page' : undefined}
              onClick={() => setTab(k)}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      <Card>
        <div className="toolbar">
          <TextField
            label="Year"
            type="number"
            min="2000"
            max="2100"
            value={year}
            onChange={(e) => setYear(e.target.value)}
          />
          {tab !== 'ytd' && (
            <SelectField label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
              <option value="">All months</option>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <option key={m} value={m}>
                  {String(m).padStart(2, '0')}
                </option>
              ))}
            </SelectField>
          )}
          {canExport && (
            <div className="toolbar-end actions">
              <Button
                allowReadOnly
                variant="secondary"
                loading={s.pending}
                onClick={() => download('xlsx')}
              >
                <Icon name="download" size="sm" /> Excel
              </Button>
              <Button
                allowReadOnly
                variant="secondary"
                loading={s.pending}
                onClick={() => download('pdf')}
              >
                <Icon name="download" size="sm" /> PDF
              </Button>
            </div>
          )}
        </div>

        {tab === 'register' &&
          (regQ.isPending ? (
            <Skeleton lines={5} />
          ) : regQ.isError ? (
            <Alert tone="danger">{regQ.error.message}</Alert>
          ) : regQ.data.rows.length === 0 ? (
            <EmptyState icon="file-text" title="No payroll records for this filter" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Run</th>
                    <th>Employee</th>
                    <th className="num-col">Gross</th>
                    <th className="num-col">PAYE</th>
                    <th className="num-col">Pension</th>
                    <th className="num-col">NHF</th>
                    <th className="num-col">Net pay</th>
                  </tr>
                </thead>
                <tbody>
                  {regQ.data.rows.map((r, idx) => (
                    <tr key={idx}>
                      <td className="mono">{r.runNumber}</td>
                      <td>
                        <strong>{r.employeeName}</strong>{' '}
                        <span className="muted">({r.staffNo})</span>
                      </td>
                      <td className="num-col">
                        <Money kobo={r.grossPay} />
                      </td>
                      <td className="num-col">
                        <Money kobo={r.paye} />
                      </td>
                      <td className="num-col">
                        <Money kobo={r.pensionEmployee} />
                      </td>
                      <td className="num-col">
                        <Money kobo={r.nhf} />
                      </td>
                      <td className="num-col">
                        <strong>
                          <Money kobo={r.netPay} />
                        </strong>
                      </td>
                    </tr>
                  ))}
                  <tr className="report-total">
                    <td colSpan={2}>Total</td>
                    <td className="num-col">
                      <Money kobo={regQ.data.totals.grossPay} />
                    </td>
                    <td className="num-col">
                      <Money kobo={regQ.data.totals.paye} />
                    </td>
                    <td className="num-col">
                      <Money kobo={regQ.data.totals.pensionEmployee} />
                    </td>
                    <td className="num-col">
                      <Money kobo={regQ.data.totals.nhf} />
                    </td>
                    <td className="num-col">
                      <Money kobo={regQ.data.totals.netPay} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))}

        {tab === 'departments' &&
          (deptQ.isPending ? (
            <Skeleton lines={4} />
          ) : deptQ.isError ? (
            <Alert tone="danger">{deptQ.error.message}</Alert>
          ) : deptQ.data.rows.length === 0 ? (
            <EmptyState icon="building-2" title="No posted payroll runs for this filter" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Department</th>
                    <th className="num-col">Staff</th>
                    <th className="num-col">Gross</th>
                    <th className="num-col">Employer pension</th>
                    <th className="num-col">Total cost</th>
                    <th className="num-col">Net pay</th>
                  </tr>
                </thead>
                <tbody>
                  {deptQ.data.rows.map((r) => (
                    <tr key={r.departmentName}>
                      <td>
                        <strong>{r.departmentName}</strong>
                      </td>
                      <td className="num-col">{r.employees}</td>
                      <td className="num-col">
                        <Money kobo={r.grossPay} />
                      </td>
                      <td className="num-col">
                        <Money kobo={r.pensionEmployer} />
                      </td>
                      <td className="num-col">
                        <strong>
                          <Money kobo={r.totalCost} />
                        </strong>
                      </td>
                      <td className="num-col">
                        <Money kobo={r.netPay} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

        {(tab === 'paye' || tab === 'pension' || tab === 'nhf') &&
          (statQ.isPending ? (
            <Skeleton lines={4} />
          ) : statQ.isError ? (
            <Alert tone="danger">{statQ.error.message}</Alert>
          ) : statQ.data.rows.length === 0 ? (
            <EmptyState icon="file-text" title="No posted statutory remittances for this filter" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Period</th>
                    <th>Employee</th>
                    <th className="num-col">Gross</th>
                    {tab === 'pension' && (
                      <>
                        <th className="num-col">Employee (8%)</th>
                        <th className="num-col">Employer (10%)</th>
                      </>
                    )}
                    <th className="num-col">Remittance</th>
                  </tr>
                </thead>
                <tbody>
                  {statQ.data.rows.map((r, idx) => (
                    <tr key={idx}>
                      <td>{r.period}</td>
                      <td>
                        <strong>{r.employeeName}</strong>{' '}
                        <span className="muted">({r.staffNo})</span>
                      </td>
                      <td className="num-col">
                        <Money kobo={r.grossPay} />
                      </td>
                      {tab === 'pension' && (
                        <>
                          <td className="num-col">
                            <Money kobo={r.pensionEmployee} />
                          </td>
                          <td className="num-col">
                            <Money kobo={r.pensionEmployer} />
                          </td>
                        </>
                      )}
                      <td className="num-col">
                        <strong>
                          <Money kobo={r.remittance} />
                        </strong>
                      </td>
                    </tr>
                  ))}
                  <tr className="report-total">
                    <td colSpan={tab === 'pension' ? 5 : 3}>Total remittance</td>
                    <td className="num-col">
                      <Money kobo={statQ.data.totalRemittance} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))}

        {tab === 'ytd' &&
          (ytdQ.isPending ? (
            <Skeleton lines={4} />
          ) : ytdQ.isError ? (
            <Alert tone="danger">{ytdQ.error.message}</Alert>
          ) : ytdQ.data.rows.length === 0 ? (
            <EmptyState icon="file-text" title="No posted payroll runs for this year" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th className="num-col">Runs</th>
                    <th className="num-col">YTD Gross</th>
                    <th className="num-col">YTD PAYE</th>
                    <th className="num-col">YTD Pension (Emp)</th>
                    <th className="num-col">YTD Net</th>
                  </tr>
                </thead>
                <tbody>
                  {ytdQ.data.rows.map((r) => (
                    <tr key={r.employeeId}>
                      <td>
                        <strong>{r.employeeName}</strong>{' '}
                        <span className="muted">({r.staffNo})</span>
                      </td>
                      <td className="num-col">{r.runsCount}</td>
                      <td className="num-col">
                        <Money kobo={r.grossPay} />
                      </td>
                      <td className="num-col">
                        <Money kobo={r.paye} />
                      </td>
                      <td className="num-col">
                        <Money kobo={r.pensionEmployee} />
                      </td>
                      <td className="num-col">
                        <strong>
                          <Money kobo={r.netPay} />
                        </strong>
                      </td>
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
