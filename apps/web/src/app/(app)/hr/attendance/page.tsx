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
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import type { AttendanceRecord, Employee } from '@/lib/hr-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';
import { CsvTemplate, TEMPLATES } from '@/components/csv-template';
import { ExportRows } from '@/components/list-export';

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  present: 'success',
  late: 'warning',
  absent: 'danger',
  half_day: 'info',
  on_leave: 'neutral',
};

const fmtTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleTimeString('en-NG', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Africa/Lagos',
      })
    : '—';

export default function HrAttendancePage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [from, setFrom] = useState(lagosToday());
  const [to, setTo] = useState(lagosToday());
  const [clockEmpId, setClockEmpId] = useState('');

  const [open, setOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<{
    summary: { total: number; valid: number; invalid: number };
    rows: Array<{
      line: number;
      staffNo: string;
      workDate: string;
      status: string;
      reason?: string;
    }>;
  } | null>(null);
  const [empId, setEmpId] = useState('');
  const [workDate, setWorkDate] = useState(lagosToday());
  const [status, setStatus] = useState<'present' | 'late' | 'absent' | 'half_day' | 'on_leave'>(
    'present',
  );
  const [note, setNote] = useState('');

  const q = useApi<{ records: AttendanceRecord[] }>('/hr/attendance', { from, to });
  const empsQ = useApi<{ employees: Employee[] }>('/hr/employees', {
    status: 'active',
    limit: 200,
  });
  const canCreate = can('hr:attendance:create');

  const clock = (action: 'clock-in' | 'clock-out') =>
    void s.run(async () => {
      await api(`/hr/attendance/${action}`, {
        method: 'POST',
        body: { employeeId: clockEmpId || undefined },
      });
      toast(action === 'clock-in' ? 'Clocked in' : 'Clocked out');
      await qc.invalidateQueries();
    });

  const recordManual = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/hr/attendance', {
        method: 'POST',
        body: { employeeId: empId, workDate, status, note: note || undefined },
      });
      toast('Attendance recorded');
      setOpen(false);
      setNote('');
      await qc.invalidateQueries();
    });
  };

  const onCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result ?? ''));
      setPreview(null);
    };
    reader.readAsText(file);
  };

  const runImport = (commit: boolean) =>
    void s.run(async () => {
      const res = await api<{
        committed: boolean;
        imported: number;
        summary: { total: number; valid: number; invalid: number };
        rows: Array<{
          line: number;
          staffNo: string;
          workDate: string;
          status: string;
          reason?: string;
        }>;
      }>('/hr/attendance/import', { method: 'POST', body: { csv: csvText, commit } });
      if (!commit) {
        setPreview({ summary: res.summary, rows: res.rows });
      } else {
        toast(`Imported ${res.imported} attendance record${res.imported === 1 ? '' : 's'}`);
        setImportOpen(false);
        setCsvText('');
        setPreview(null);
        await qc.invalidateQueries();
      }
    });

  return (
    <>
      <PageHead
        title="Attendance"
        sub="Web clock-in and clock-out, manual attendance entries, bulk CSV upload, late arrivals and overtime."
        actions={
          <div className="actions">
            <ExportRows
              fileName={`attendance-${from}-to-${to}`}
              rows={q.data?.records}
              columns={[
                { title: 'Date', value: (r) => r.workDate },
                { title: 'Staff no', value: (r) => r.staffNo },
                { title: 'Name', value: (r) => r.employeeName },
                { title: 'Department', value: (r) => r.departmentName },
                { title: 'Clock in', value: (r) => r.clockIn },
                { title: 'Clock out', value: (r) => r.clockOut },
                { title: 'Status', value: (r) => r.status },
                { title: 'Minutes late', value: (r) => r.lateMinutes },
                { title: 'Minutes worked', value: (r) => r.workedMinutes },
                { title: 'Overtime minutes', value: (r) => r.overtimeMinutes },
              ]}
            />
            {canCreate && (
              <div className="actions">
                <Button variant="secondary" onClick={() => setImportOpen(true)}>
                  <Icon name="download" size="sm" /> Import CSV
                </Button>
                <Button onClick={() => setOpen(true)}>
                  <Icon name="plus" size="sm" /> Record entry
                </Button>
              </div>
            )}
          </div>
        }
      />

      {canCreate && (
        <Card>
          <div className="card-head">
            <div>
              <h2>Quick clock-in / clock-out</h2>
              <p className="muted">
                Choose an employee (or leave blank for your linked staff profile) to clock in or out
                in Lagos time.
              </p>
            </div>
          </div>
          <div className="toolbar">
            <SelectField
              label="Employee"
              value={clockEmpId}
              onChange={(e) => setClockEmpId(e.target.value)}
            >
              <option value="">My linked employee profile</option>
              {(empsQ.data?.employees ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName} ({e.staffNo})
                </option>
              ))}
            </SelectField>
            <div className="actions">
              <Button loading={s.pending} onClick={() => clock('clock-in')}>
                <Icon name="clock" size="sm" /> Clock in
              </Button>
              <Button variant="secondary" loading={s.pending} onClick={() => clock('clock-out')}>
                Clock out
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card>
        <div className="toolbar">
          <TextField
            label="From"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : q.data.records.length === 0 ? (
          <EmptyState icon="clock" title="No attendance records for these dates">
            Use Quick clock-in above or Record entry to log attendance.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Employee</th>
                  <th>Status</th>
                  <th>Clock in</th>
                  <th>Clock out</th>
                  <th className="num-col">Late (min)</th>
                  <th className="num-col">Overtime (min)</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {q.data.records.map((r) => (
                  <tr key={r.id}>
                    <td>{showDate(r.workDate)}</td>
                    <td>
                      <strong>{r.employeeName}</strong>
                      <div className="muted">{r.departmentName ?? r.staffNo}</div>
                    </td>
                    <td>
                      <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>
                        {r.status.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td>{fmtTime(r.clockIn)}</td>
                    <td>{fmtTime(r.clockOut)}</td>
                    <td className="num-col">{r.lateMinutes || '—'}</td>
                    <td className="num-col">{r.overtimeMinutes || '—'}</td>
                    <td>{r.note ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Record attendance">
        <form onSubmit={recordManual}>
          <div className="form-grid">
            <SelectField
              label="Employee"
              value={empId}
              onChange={(e) => setEmpId(e.target.value)}
              required
            >
              <option value="">Choose employee</option>
              {(empsQ.data?.employees ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName} ({e.staffNo})
                </option>
              ))}
            </SelectField>
            <TextField
              label="Date"
              type="date"
              value={workDate}
              onChange={(e) => setWorkDate(e.target.value)}
              required
            />
            <SelectField
              label="Status"
              value={status}
              onChange={(e) =>
                setStatus(e.target.value as 'present' | 'late' | 'absent' | 'half_day' | 'on_leave')
              }
            >
              <option value="present">Present</option>
              <option value="late">Late</option>
              <option value="absent">Absent</option>
              <option value="half_day">Half day</option>
              <option value="on_leave">On leave</option>
            </SelectField>
            <TextField label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save entry
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
          setPreview(null);
        }}
        title="Bulk attendance upload (CSV)"
        wide
      >
        <CsvTemplate {...TEMPLATES.attendance} />
        <div className="field">
          <label className="label" htmlFor="att-csv-file">
            Upload CSV file
          </label>
          <input id="att-csv-file" type="file" accept=".csv,text/csv" onChange={onCsvFile} />
        </div>
        <div className="field">
          <label className="label" htmlFor="att-csv-text">
            Or paste CSV
          </label>
          <textarea
            id="att-csv-text"
            className="input"
            rows={5}
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setPreview(null);
            }}
            placeholder={
              'Staff No,Date,Clock In,Clock Out,Note\nEMP-001,2026-11-23,08:55,17:10,On site'
            }
          />
        </div>
        {preview && (
          <>
            <Alert tone={preview.summary.invalid > 0 ? 'warning' : 'info'}>
              Checked {preview.summary.total} rows: <strong>{preview.summary.valid} ready</strong>,{' '}
              {preview.summary.invalid} invalid.
            </Alert>
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Staff No</th>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 50).map((r) => (
                    <tr key={r.line}>
                      <td>{r.line}</td>
                      <td className="mono">{r.staffNo || '—'}</td>
                      <td>{r.workDate || '—'}</td>
                      <td>
                        <Badge tone={r.status === 'ok' ? 'success' : 'danger'}>{r.status}</Badge>
                      </td>
                      <td>{r.reason ?? 'Ready'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="form-actions">
          <Button
            type="button"
            variant="secondary"
            disabled={!csvText.trim() || s.pending}
            onClick={() => runImport(false)}
          >
            Preview rows
          </Button>
          <Button
            type="button"
            disabled={!preview || preview.summary.valid === 0 || s.pending}
            loading={s.pending}
            onClick={() => runImport(true)}
          >
            Import {preview?.summary.valid ?? 0} records
          </Button>
        </div>
      </Modal>
    </>
  );
}
