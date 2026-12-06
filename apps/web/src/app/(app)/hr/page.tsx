'use client';
import Link from 'next/link';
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
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Attachments } from '@/components/attachments';
import { Pager, PartyCell, SearchBox } from '@/components/list-kit';
import { api, apiFile, saveFile } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import type { Department, Designation, Employee, Shift } from '@/lib/hr-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { useSubmit } from '@/lib/use-submit';
import { CsvTemplate, TEMPLATES } from '@/components/csv-template';

const PAGE = 20;

const STATUS_TONE: Record<string, 'success' | 'info' | 'warning' | 'neutral'> = {
  onboarding: 'info',
  active: 'success',
  on_leave: 'info',
  suspended: 'warning',
  exited: 'neutral',
};
const STATUS_LABEL: Record<string, string> = {
  onboarding: 'Onboarding',
  active: 'Active',
  on_leave: 'On leave',
  suspended: 'Suspended',
  exited: 'Exited',
};
const EMP_TYPE_LABEL: Record<string, string> = {
  full_time: 'Full time',
  part_time: 'Part time',
  contract: 'Contract',
};

export default function HrEmployeesPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [deptId, setDeptId] = useState('');
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [inspectEmp, setInspectEmp] = useState<Employee | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  // Form state
  const [staffNo, setStaffNo] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [gender, setGender] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [designationId, setDesignationId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [employmentType, setEmploymentType] = useState<'full_time' | 'part_time' | 'contract'>(
    'full_time',
  );
  const [empStatus, setEmpStatus] = useState<
    'onboarding' | 'active' | 'on_leave' | 'suspended' | 'exited'
  >('active');
  const [hireDate, setHireDate] = useState(lagosToday());
  const [bankName, setBankName] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [bankAccountNo, setBankAccountNo] = useState('');

  // CSV import
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<{
    summary: { total: number; valid: number; duplicates: number; invalid: number };
    rows: Array<{
      line: number;
      staffNo: string;
      fullName: string;
      status: string;
      reason?: string;
    }>;
  } | null>(null);

  const q = useApi<{ employees: Employee[]; more: boolean }>('/hr/employees', {
    search: term,
    departmentId: deptId || undefined,
    status: status || undefined,
    limit: PAGE,
    offset,
  });
  const headQ = useApi<{ totalCurrent: number; rows: Array<{ department: string }> }>(
    '/hr/reports/headcount',
  );
  const deptsQ = useApi<{ departments: Department[] }>('/hr/departments');
  const desigsQ = useApi<{ designations: Designation[] }>('/hr/designations');
  const shiftsQ = useApi<{ shifts: Shift[] }>('/hr/shifts');
  const leaveBalQ = useApi<{
    year: number;
    balances: Array<{ leaveTypeName: string; entitled: number; used: number; remaining: number }>;
  }>(`/hr/employees/${inspectEmp?.id}/leave-balances`, undefined, {
    enabled: inspectEmp !== null && can('hr:leave:read'),
  });

  const canCreate = can('hr:employee:create');
  const canEdit = can('hr:employee:edit');
  const filtered = Boolean(term || deptId || status);

  const openNew = () => {
    setEditing(null);
    setStaffNo('');
    setFullName('');
    setEmail('');
    setPhone('');
    setGender('');
    setDepartmentId('');
    setDesignationId('');
    setShiftId('');
    setEmploymentType('full_time');
    setEmpStatus('active');
    setHireDate(lagosToday());
    setBankName('');
    setBankAccountName('');
    setBankAccountNo('');
    setModalOpen(true);
  };

  const openEdit = (e: Employee) => {
    setEditing(e);
    setStaffNo(e.staffNo);
    setFullName(e.fullName);
    setEmail(e.email ?? '');
    setPhone(e.phone ?? '');
    setGender(e.gender ?? '');
    setDepartmentId(e.departmentId ?? '');
    setDesignationId(e.designationId ?? '');
    setShiftId(e.shiftId ?? '');
    setEmploymentType(e.employmentType);
    setEmpStatus(e.status);
    setHireDate(e.hireDate);
    setBankName(e.bankName ?? '');
    setBankAccountName(e.bankAccountName ?? '');
    setBankAccountNo('');
    setModalOpen(true);
  };

  const saveEmployee = (ev: React.FormEvent) => {
    ev.preventDefault();
    void s.run(async () => {
      const body = {
        staffNo,
        fullName,
        email: email.trim() || null,
        phone: phone.trim() || undefined,
        gender: (gender || null) as 'male' | 'female' | 'other' | null,
        departmentId: departmentId || null,
        designationId: designationId || null,
        shiftId: shiftId || null,
        employmentType,
        status: empStatus,
        hireDate,
        bankName: bankName.trim() || undefined,
        bankAccountName: bankAccountName.trim() || undefined,
        ...(bankAccountNo.trim() ? { bankAccountNo: bankAccountNo.trim() } : {}),
      };
      if (editing) {
        await api(`/hr/employees/${editing.id}`, { method: 'PATCH', body });
        toast(`${fullName} updated`);
      } else {
        await api('/hr/employees', { method: 'POST', body });
        toast(`${fullName} added to staff directory`);
      }
      setModalOpen(false);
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
        summary: { total: number; valid: number; duplicates: number; invalid: number };
        rows: Array<{
          line: number;
          staffNo: string;
          fullName: string;
          status: string;
          reason?: string;
        }>;
      }>('/hr/employees/import', { method: 'POST', body: { csv: csvText, commit } });
      if (!commit) {
        setPreview({ summary: res.summary, rows: res.rows });
      } else {
        toast(`Imported ${res.imported} employee${res.imported === 1 ? '' : 's'}`);
        setImportOpen(false);
        setCsvText('');
        setPreview(null);
        await qc.invalidateQueries();
      }
    });

  const exportCsv = () =>
    void s.run(async () => {
      const f = await apiFile('/hr/employees/export');
      saveFile(f.blob, f.fileName);
      toast('Employees CSV downloaded');
    });

  return (
    <>
      <PageHead
        title="Employees"
        sub="Staff directory, employment details, documents and leave balances."
        actions={
          <div className="actions">
            {can('hr:employee:export') && (
              <Button allowReadOnly variant="secondary" loading={s.pending} onClick={exportCsv}>
                <Icon name="download" size="sm" /> Export CSV
              </Button>
            )}
            {canCreate && (
              <>
                <Button variant="secondary" onClick={() => setImportOpen(true)}>
                  <Icon name="upload" size="sm" /> Import CSV
                </Button>
                <Button onClick={openNew}>
                  <Icon name="plus" size="sm" /> Add employee
                </Button>
              </>
            )}
          </div>
        }
      />

      <div className="stats">
        <Stat
          icon="users"
          label="Current staff"
          value={headQ.data ? String(headQ.data.totalCurrent) : '—'}
        />
        <Stat
          icon="building"
          label="Departments"
          value={deptsQ.data ? String(deptsQ.data.departments.length) : '—'}
        />
        <Stat
          icon="clock"
          label="Shifts"
          value={shiftsQ.data ? String(shiftsQ.data.shifts.length) : '—'}
        />
      </div>

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        <div className="toolbar">
          <SearchBox
            value={search}
            onChange={(v) => {
              setSearch(v);
              setOffset(0);
            }}
            placeholder="Name, staff number or email"
          />
          <SelectField
            label="Department"
            value={deptId}
            onChange={(e) => {
              setDeptId(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All departments</option>
            {(deptsQ.data?.departments ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All statuses</option>
            <option value="onboarding">Onboarding</option>
            <option value="active">Active</option>
            <option value="on_leave">On leave</option>
            <option value="suspended">Suspended</option>
            <option value="exited">Exited</option>
          </SelectField>
          {filtered && (
            <Button
              allowReadOnly
              variant="ghost"
              small
              onClick={() => {
                setSearch('');
                setDeptId('');
                setStatus('');
                setOffset(0);
              }}
            >
              Clear filters
            </Button>
          )}
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : q.data.employees.length === 0 ? (
          <EmptyState
            icon="users"
            title={filtered ? 'No employees match' : 'No employees yet'}
            action={
              !filtered && canCreate ? (
                <Button onClick={openNew}>Add your first employee</Button>
              ) : undefined
            }
          >
            {filtered
              ? 'Try another search word or clear your filters.'
              : 'Add staff records individually or import them from a CSV file.'}
          </EmptyState>
        ) : (
          <>
            <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Employees">
              <table className="table">
                <caption className="visually-hidden">Employees</caption>
                <thead>
                  <tr>
                    <th>Staff No</th>
                    <th>Employee</th>
                    <th>Department</th>
                    <th>Designation</th>
                    <th>Type</th>
                    <th>Hired</th>
                    <th>Status</th>
                    <th>
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.employees.map((e) => (
                    <tr key={e.id}>
                      <td className="mono">{e.staffNo}</td>
                      <td>
                        <button type="button" className="link" onClick={() => setInspectEmp(e)}>
                          <PartyCell name={e.fullName} id={`emp-${e.id}`} />
                        </button>
                      </td>
                      <td>{e.departmentName ?? '—'}</td>
                      <td>{e.designationName ?? '—'}</td>
                      <td>{EMP_TYPE_LABEL[e.employmentType] ?? e.employmentType}</td>
                      <td>{showDate(e.hireDate)}</td>
                      <td>
                        <Badge tone={STATUS_TONE[e.status] ?? 'neutral'}>
                          {STATUS_LABEL[e.status] ?? e.status}
                        </Badge>
                      </td>
                      <td>
                        <div className="actions">
                          <Button
                            allowReadOnly
                            small
                            variant="ghost"
                            onClick={() => setInspectEmp(e)}
                          >
                            View
                          </Button>
                          {canEdit && (
                            <Button small variant="ghost" onClick={() => openEdit(e)}>
                              Edit
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              offset={offset}
              shown={q.data.employees.length}
              size={PAGE}
              more={q.data.more}
              onChange={setOffset}
            />
          </>
        )}
      </Card>

      <Modal
        open={inspectEmp !== null}
        onClose={() => setInspectEmp(null)}
        title={inspectEmp ? `${inspectEmp.fullName} (${inspectEmp.staffNo})` : 'Employee'}
        wide
        error={s.message}
      >
        {inspectEmp && (
          <div className="stack">
            <Link className="btn btn-secondary btn-sm" href={`/hr/employees/${inspectEmp.id}`}>
              Open full profile: appraisals, plans and documents
            </Link>
            <div className="stats">
              <Stat
                icon="briefcase"
                label="Department"
                value={inspectEmp.departmentName ?? 'Unassigned'}
              />
              <Stat
                icon="briefcase"
                label="Designation"
                value={inspectEmp.designationName ?? '—'}
              />
              <Stat
                icon="credit-card"
                label="Bank account"
                value={
                  inspectEmp.bankName
                    ? `${inspectEmp.bankName} ${inspectEmp.bankAccountMasked ?? ''}`
                    : 'Not set'
                }
              />
            </div>

            {leaveBalQ.data && (
              <>
                <h3>Leave balances ({leaveBalQ.data.year})</h3>
                <div className="table-wrap stack">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Leave type</th>
                        <th className="num-col">Entitled</th>
                        <th className="num-col">Used</th>
                        <th className="num-col">Remaining</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaveBalQ.data.balances.map((b) => (
                        <tr key={b.leaveTypeName}>
                          <td>{b.leaveTypeName}</td>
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
              </>
            )}

            <Attachments
              type="employee"
              id={inspectEmp.id}
              canAdd={canEdit}
              title="Employment documents"
            />
          </div>
        )}
      </Modal>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.fullName}` : 'Add employee'}
        wide
        error={s.message}
      >
        <form onSubmit={saveEmployee}>
          <div className="form-grid">
            <TextField
              label="Staff number"
              value={staffNo}
              onChange={(e) => setStaffNo(e.target.value)}
              placeholder="e.g. EMP-001"
              required
            />
            <TextField
              label="Full name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />
            <TextField
              label="Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <TextField
              label="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+234 803..."
            />
            <SelectField label="Gender" value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="">Not specified</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="other">Other</option>
            </SelectField>
            <TextField
              label="Hire date"
              type="date"
              value={hireDate}
              onChange={(e) => setHireDate(e.target.value)}
              required
            />
            <SelectField
              label="Department"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
            >
              <option value="">None</option>
              {(deptsQ.data?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Designation"
              value={designationId}
              onChange={(e) => setDesignationId(e.target.value)}
            >
              <option value="">None</option>
              {(desigsQ.data?.designations ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Employment type"
              value={employmentType}
              onChange={(e) =>
                setEmploymentType(e.target.value as 'full_time' | 'part_time' | 'contract')
              }
            >
              <option value="full_time">Full time</option>
              <option value="part_time">Part time</option>
              <option value="contract">Contract</option>
            </SelectField>
            <SelectField
              label="Status"
              value={empStatus}
              onChange={(e) =>
                setEmpStatus(
                  e.target.value as 'onboarding' | 'active' | 'on_leave' | 'suspended' | 'exited',
                )
              }
              hint={
                empStatus === 'onboarding'
                  ? 'Hired through recruitment. Complete the details, then set to Active.'
                  : undefined
              }
            >
              <option value="onboarding">Onboarding</option>
              <option value="active">Active</option>
              <option value="on_leave">On leave</option>
              <option value="suspended">Suspended</option>
              <option value="exited">Exited</option>
            </SelectField>
            <SelectField label="Shift" value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
              <option value="">Default shift</option>
              {(shiftsQ.data?.shifts ?? []).map((sh) => (
                <option key={sh.id} value={sh.id}>
                  {sh.name} ({sh.startTime}–{sh.endTime})
                </option>
              ))}
            </SelectField>
            <TextField
              label="Bank name"
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
            />
            <TextField
              label="Bank account name"
              value={bankAccountName}
              onChange={(e) => setBankAccountName(e.target.value)}
            />
            <TextField
              label={
                editing?.bankAccountMasked
                  ? `Account number (${editing.bankAccountMasked})`
                  : 'Bank account number'
              }
              value={bankAccountNo}
              onChange={(e) => setBankAccountNo(e.target.value)}
              placeholder="10-digit NUBAN"
            />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              {editing ? 'Save changes' : 'Add employee'}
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
        title="Import employees (CSV)"
        wide
        error={s.message}
      >
        <CsvTemplate {...TEMPLATES.employees} />
        <div className="field">
          <label className="label" htmlFor="hr-csv-file">
            Upload CSV file
          </label>
          <input id="hr-csv-file" type="file" accept=".csv,text/csv" onChange={onCsvFile} />
        </div>
        <div className="field">
          <label className="label" htmlFor="hr-csv-text">
            Or paste CSV
          </label>
          <textarea
            id="hr-csv-text"
            className="input"
            rows={5}
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setPreview(null);
            }}
            placeholder={
              'Staff No,Full Name,Email,Department,Designation,Hire Date\nEMP-001,Amina Yusuf,amina@example.ng,Operations,Manager,2026-01-15'
            }
          />
        </div>
        {preview && (
          <>
            <Alert tone={preview.summary.invalid > 0 ? 'warning' : 'info'}>
              Checked {preview.summary.total} rows: <strong>{preview.summary.valid} ready</strong>,{' '}
              {preview.summary.duplicates} duplicate, {preview.summary.invalid} invalid.
            </Alert>
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Staff No</th>
                    <th>Name</th>
                    <th>Status</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 50).map((r) => (
                    <tr key={r.line}>
                      <td>{r.line}</td>
                      <td className="mono">{r.staffNo || '—'}</td>
                      <td>{r.fullName || '—'}</td>
                      <td>
                        <Badge
                          tone={
                            r.status === 'ok'
                              ? 'success'
                              : r.status === 'duplicate'
                                ? 'warning'
                                : 'danger'
                          }
                        >
                          {r.status}
                        </Badge>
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
            Import {preview?.summary.valid ?? 0} employees
          </Button>
        </div>
      </Modal>
    </>
  );
}
