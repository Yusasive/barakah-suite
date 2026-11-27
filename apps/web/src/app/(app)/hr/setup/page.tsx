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
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import type { Department, Designation, LeaveType, Shift } from '@/lib/hr-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

export default function HrSetupPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const deptsQ = useApi<{ departments: Department[] }>('/hr/departments');
  const desigsQ = useApi<{ designations: Designation[] }>('/hr/designations');
  const typesQ = useApi<{ leaveTypes: LeaveType[] }>('/hr/leave-types');
  const shiftsQ = useApi<{ shifts: Shift[] }>('/hr/shifts');

  const [deptOpen, setDeptOpen] = useState(false);
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');

  const [desigOpen, setDesigOpen] = useState(false);
  const [desigName, setDesigName] = useState('');

  const [ltOpen, setLtOpen] = useState(false);
  const [ltName, setLtName] = useState('');
  const [ltDays, setLtDays] = useState('15');
  const [ltPaid, setLtPaid] = useState(true);

  const [shiftOpen, setShiftOpen] = useState(false);
  const [shiftName, setShiftName] = useState('');
  const [shiftStart, setShiftStart] = useState('09:00');
  const [shiftEnd, setShiftEnd] = useState('17:00');
  const [shiftGrace, setShiftGrace] = useState('15');

  const canCreate = can('hr:employee:create');

  const addDept = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/hr/departments', {
        method: 'POST',
        body: { code: deptCode || undefined, name: deptName },
      });
      toast(`Department "${deptName}" added`);
      setDeptOpen(false);
      setDeptCode('');
      setDeptName('');
      await qc.invalidateQueries();
    });
  };

  const addDesig = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/hr/designations', { method: 'POST', body: { name: desigName } });
      toast(`Designation "${desigName}" added`);
      setDesigOpen(false);
      setDesigName('');
      await qc.invalidateQueries();
    });
  };

  const addLeaveType = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/hr/leave-types', {
        method: 'POST',
        body: { name: ltName, daysPerYear: Number(ltDays), isPaid: ltPaid },
      });
      toast(`Leave type "${ltName}" added`);
      setLtOpen(false);
      setLtName('');
      await qc.invalidateQueries();
    });
  };

  const addShift = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/hr/shifts', {
        method: 'POST',
        body: {
          name: shiftName,
          startTime: shiftStart,
          endTime: shiftEnd,
          graceMinutes: Number(shiftGrace) || 15,
        },
      });
      toast(`Shift "${shiftName}" added`);
      setShiftOpen(false);
      setShiftName('');
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title="Departments, designations, leave types and shifts"
        sub="Configure your organisation structure, leave policies and working hours."
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        <div className="card-head">
          <div>
            <h2>Departments</h2>
            <p className="muted">Used in staff directory, payroll cost centres and HR reports.</p>
          </div>
          {canCreate && (
            <Button small onClick={() => setDeptOpen(true)}>
              <Icon name="plus" size="sm" /> Add department
            </Button>
          )}
        </div>
        {deptsQ.isPending ? (
          <Skeleton lines={3} />
        ) : (deptsQ.data?.departments.length ?? 0) === 0 ? (
          <EmptyState icon="building" title="No departments yet">
            Add departments such as Operations, Finance, Sales or Engineering.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Department</th>
                  <th className="num-col">Headcount</th>
                </tr>
              </thead>
              <tbody>
                {deptsQ.data!.departments.map((d) => (
                  <tr key={d.id}>
                    <td className="mono">{d.code ?? '—'}</td>
                    <td>
                      <strong>{d.name}</strong>
                    </td>
                    <td className="num-col">{d.headcount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <div>
            <h2>Designations</h2>
            <p className="muted">Job titles assigned to employees.</p>
          </div>
          {canCreate && (
            <Button small onClick={() => setDesigOpen(true)}>
              <Icon name="plus" size="sm" /> Add designation
            </Button>
          )}
        </div>
        {desigsQ.isPending ? (
          <Skeleton lines={3} />
        ) : (desigsQ.data?.designations.length ?? 0) === 0 ? (
          <EmptyState icon="briefcase" title="No designations yet">
            Add titles such as Accountant, Store Officer or Branch Manager.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Designation</th>
                  <th className="num-col">Staff</th>
                </tr>
              </thead>
              <tbody>
                {desigsQ.data!.designations.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.name}</strong>
                    </td>
                    <td className="num-col">{d.headcount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <div>
            <h2>Leave types</h2>
            <p className="muted">Annual entitlements and paid/unpaid rules.</p>
          </div>
          {can('hr:leave:create') && (
            <Button small onClick={() => setLtOpen(true)}>
              <Icon name="plus" size="sm" /> Add leave type
            </Button>
          )}
        </div>
        {typesQ.isPending ? (
          <Skeleton lines={3} />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Leave type</th>
                  <th className="num-col">Days / year</th>
                  <th>Paid</th>
                </tr>
              </thead>
              <tbody>
                {(typesQ.data?.leaveTypes ?? []).map((t) => (
                  <tr key={t.id}>
                    <td>
                      <strong>{t.name}</strong>
                    </td>
                    <td className="num-col">{t.daysPerYear}</td>
                    <td>
                      <Badge tone={t.isPaid ? 'success' : 'neutral'}>
                        {t.isPaid ? 'Paid' : 'Unpaid'}
                      </Badge>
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
          <div>
            <h2>Work shifts</h2>
            <p className="muted">
              Shift hours and grace periods used to compute late arrivals and overtime.
            </p>
          </div>
          {can('hr:attendance:create') && (
            <Button small onClick={() => setShiftOpen(true)}>
              <Icon name="plus" size="sm" /> Add shift
            </Button>
          )}
        </div>
        {shiftsQ.isPending ? (
          <Skeleton lines={3} />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Shift</th>
                  <th>Hours</th>
                  <th className="num-col">Grace (min)</th>
                </tr>
              </thead>
              <tbody>
                {(shiftsQ.data?.shifts ?? []).map((sh) => (
                  <tr key={sh.id}>
                    <td>
                      <strong>{sh.name}</strong>{' '}
                      {sh.isDefault && <Badge tone="success">Default</Badge>}
                    </td>
                    <td>
                      {sh.startTime} to {sh.endTime}
                    </td>
                    <td className="num-col">{sh.graceMinutes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={deptOpen}
        onClose={() => setDeptOpen(false)}
        title="Add department"
        error={s.message}
      >
        <form onSubmit={addDept}>
          <div className="form-grid">
            <TextField
              label="Code"
              value={deptCode}
              onChange={(e) => setDeptCode(e.target.value)}
              placeholder="e.g. FIN"
            />
            <TextField
              label="Name"
              value={deptName}
              onChange={(e) => setDeptName(e.target.value)}
              placeholder="e.g. Finance"
              required
            />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setDeptOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Add department
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={desigOpen}
        onClose={() => setDesigOpen(false)}
        title="Add designation"
        error={s.message}
      >
        <form onSubmit={addDesig}>
          <TextField
            label="Title"
            value={desigName}
            onChange={(e) => setDesigName(e.target.value)}
            placeholder="e.g. Operations Manager"
            required
          />
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setDesigOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Add designation
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={ltOpen}
        onClose={() => setLtOpen(false)}
        title="Add leave type"
        error={s.message}
      >
        <form onSubmit={addLeaveType}>
          <div className="form-grid">
            <TextField
              label="Name"
              value={ltName}
              onChange={(e) => setLtName(e.target.value)}
              placeholder="e.g. Maternity Leave"
              required
            />
            <TextField
              label="Days per year"
              inputMode="decimal"
              value={ltDays}
              onChange={(e) => setLtDays(e.target.value)}
              required
            />
          </div>
          <label className="check">
            <input type="checkbox" checked={ltPaid} onChange={(e) => setLtPaid(e.target.checked)} />{' '}
            Paid leave
          </label>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setLtOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Add leave type
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={shiftOpen}
        onClose={() => setShiftOpen(false)}
        title="Add work shift"
        error={s.message}
      >
        <form onSubmit={addShift}>
          <div className="form-grid">
            <TextField
              label="Shift name"
              value={shiftName}
              onChange={(e) => setShiftName(e.target.value)}
              placeholder="e.g. Morning Shift"
              required
            />
            <TextField
              label="Grace minutes"
              inputMode="numeric"
              value={shiftGrace}
              onChange={(e) => setShiftGrace(e.target.value)}
            />
            <TextField
              label="Start time (HH:MM)"
              value={shiftStart}
              onChange={(e) => setShiftStart(e.target.value)}
              required
            />
            <TextField
              label="End time (HH:MM)"
              value={shiftEnd}
              onChange={(e) => setShiftEnd(e.target.value)}
              required
            />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setShiftOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Add shift
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
