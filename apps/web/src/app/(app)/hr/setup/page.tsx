'use client';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  RowActions,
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
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');

  const [desigOpen, setDesigOpen] = useState(false);
  const [editingDesig, setEditingDesig] = useState<Designation | null>(null);
  const [desigName, setDesigName] = useState('');

  const [ltOpen, setLtOpen] = useState(false);
  const [editingLt, setEditingLt] = useState<LeaveType | null>(null);
  const [ltName, setLtName] = useState('');
  const [ltDays, setLtDays] = useState('15');
  const [ltPaid, setLtPaid] = useState(true);

  const [shiftOpen, setShiftOpen] = useState(false);
  const [editingShift, setEditingShift] = useState<Shift | null>(null);
  const [shiftName, setShiftName] = useState('');
  const [shiftStart, setShiftStart] = useState('09:00');
  const [shiftEnd, setShiftEnd] = useState('17:00');
  const [shiftGrace, setShiftGrace] = useState('15');
  const [shiftDefault, setShiftDefault] = useState(false);

  const canCreate = can('hr:employee:create');
  const canEdit = can('hr:employee:edit');
  const canEditLeave = can('hr:leave:edit');
  const canEditShift = can('hr:attendance:edit');

  const openNewDept = () => {
    setEditingDept(null);
    setDeptCode('');
    setDeptName('');
    setDeptOpen(true);
  };
  const openEditDept = (d: Department) => {
    setEditingDept(d);
    setDeptCode(d.code ?? '');
    setDeptName(d.name);
    setDeptOpen(true);
  };

  const openNewDesig = () => {
    setEditingDesig(null);
    setDesigName('');
    setDesigOpen(true);
  };
  const openEditDesig = (d: Designation) => {
    setEditingDesig(d);
    setDesigName(d.name);
    setDesigOpen(true);
  };

  const openNewLt = () => {
    setEditingLt(null);
    setLtName('');
    setLtDays('15');
    setLtPaid(true);
    setLtOpen(true);
  };
  const openEditLt = (t: LeaveType) => {
    setEditingLt(t);
    setLtName(t.name);
    setLtDays(String(t.daysPerYear));
    setLtPaid(t.isPaid);
    setLtOpen(true);
  };

  const openNewShift = () => {
    setEditingShift(null);
    setShiftName('');
    setShiftStart('09:00');
    setShiftEnd('17:00');
    setShiftGrace('15');
    setShiftDefault(false);
    setShiftOpen(true);
  };
  const openEditShift = (sh: Shift) => {
    setEditingShift(sh);
    setShiftName(sh.name);
    setShiftStart(sh.startTime.slice(0, 5));
    setShiftEnd(sh.endTime.slice(0, 5));
    setShiftGrace(String(sh.graceMinutes));
    setShiftDefault(sh.isDefault);
    setShiftOpen(true);
  };

  const saveDept = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      if (editingDept) {
        await api(`/hr/departments/${editingDept.id}`, {
          method: 'PATCH',
          body: { code: deptCode || undefined, name: deptName },
        });
        toast(`Department "${deptName}" updated`);
      } else {
        await api('/hr/departments', {
          method: 'POST',
          body: { code: deptCode || undefined, name: deptName },
        });
        toast(`Department "${deptName}" added`);
      }
      setDeptOpen(false);
      setEditingDept(null);
      setDeptCode('');
      setDeptName('');
      await qc.invalidateQueries();
    });
  };

  const saveDesig = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      if (editingDesig) {
        await api(`/hr/designations/${editingDesig.id}`, {
          method: 'PATCH',
          body: { name: desigName },
        });
        toast(`Designation "${desigName}" updated`);
      } else {
        await api('/hr/designations', { method: 'POST', body: { name: desigName } });
        toast(`Designation "${desigName}" added`);
      }
      setDesigOpen(false);
      setEditingDesig(null);
      setDesigName('');
      await qc.invalidateQueries();
    });
  };

  const saveLeaveType = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const body = { name: ltName, daysPerYear: Number(ltDays), isPaid: ltPaid };
      if (editingLt) {
        await api(`/hr/leave-types/${editingLt.id}`, { method: 'PATCH', body });
        toast(`Leave type "${ltName}" updated`);
      } else {
        await api('/hr/leave-types', { method: 'POST', body });
        toast(`Leave type "${ltName}" added`);
      }
      setLtOpen(false);
      setEditingLt(null);
      setLtName('');
      await qc.invalidateQueries();
    });
  };

  const saveShift = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const body = {
        name: shiftName,
        startTime: shiftStart,
        endTime: shiftEnd,
        graceMinutes: Number(shiftGrace) || 0,
        isDefault: shiftDefault,
      };
      if (editingShift) {
        await api(`/hr/shifts/${editingShift.id}`, { method: 'PATCH', body });
        toast(`Shift "${shiftName}" updated`);
      } else {
        await api('/hr/shifts', { method: 'POST', body });
        toast(`Shift "${shiftName}" added`);
      }
      setShiftOpen(false);
      setEditingShift(null);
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

      <Card>
        <div className="card-head">
          <div>
            <h2>Departments</h2>
            <p className="muted">Used in staff directory, payroll cost centres and HR reports.</p>
          </div>
          {canCreate && (
            <Button small onClick={openNewDept}>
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
                  {canEdit && <th className="num-col">Actions</th>}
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
                    {canEdit && (
                      <td className="num-col">
                        <RowActions
                          title={d.name}
                          actions={[
                            { label: 'Edit', icon: 'pencil', onSelect: () => openEditDept(d) },
                          ]}
                        />
                      </td>
                    )}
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
            <Button small onClick={openNewDesig}>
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
                  {canEdit && <th className="num-col">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {desigsQ.data!.designations.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.name}</strong>
                    </td>
                    <td className="num-col">{d.headcount}</td>
                    {canEdit && (
                      <td className="num-col">
                        <RowActions
                          title={d.name}
                          actions={[
                            { label: 'Edit', icon: 'pencil', onSelect: () => openEditDesig(d) },
                          ]}
                        />
                      </td>
                    )}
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
            <Button small onClick={openNewLt}>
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
                  {canEditLeave && <th className="num-col">Actions</th>}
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
                    {canEditLeave && (
                      <td className="num-col">
                        <RowActions
                          title={t.name}
                          actions={[
                            { label: 'Edit', icon: 'pencil', onSelect: () => openEditLt(t) },
                          ]}
                        />
                      </td>
                    )}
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
            <Button small onClick={openNewShift}>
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
                  {canEditShift && <th className="num-col">Actions</th>}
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
                    {canEditShift && (
                      <td className="num-col">
                        <RowActions
                          title={sh.name}
                          actions={[
                            { label: 'Edit', icon: 'pencil', onSelect: () => openEditShift(sh) },
                          ]}
                        />
                      </td>
                    )}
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
        title={editingDept ? 'Edit department' : 'Add department'}
      >
        <form onSubmit={saveDept}>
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
              {editingDept ? 'Save changes' : 'Add department'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={desigOpen}
        onClose={() => setDesigOpen(false)}
        title={editingDesig ? 'Edit designation' : 'Add designation'}
      >
        <form onSubmit={saveDesig}>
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
              {editingDesig ? 'Save changes' : 'Add designation'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={ltOpen}
        onClose={() => setLtOpen(false)}
        title={editingLt ? 'Edit leave type' : 'Add leave type'}
      >
        <form onSubmit={saveLeaveType}>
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
              {editingLt ? 'Save changes' : 'Add leave type'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={shiftOpen}
        onClose={() => setShiftOpen(false)}
        title={editingShift ? 'Edit work shift' : 'Add work shift'}
      >
        <form onSubmit={saveShift}>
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
          <label className="check">
            <input
              type="checkbox"
              checked={shiftDefault}
              onChange={(e) => setShiftDefault(e.target.checked)}
            />{' '}
            Default work shift
          </label>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setShiftOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              {editingShift ? 'Save changes' : 'Add shift'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
