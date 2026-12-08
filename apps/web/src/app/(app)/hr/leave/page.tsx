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
import type { Employee, LeaveRequest, LeaveType } from '@/lib/hr-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';
import { ExportRows } from '@/components/list-export';

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  approved: 'success',
  pending: 'warning',
  rejected: 'danger',
  cancelled: 'neutral',
  draft: 'neutral',
};

export default function HrLeavePage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [status, setStatus] = useState('');
  const [view, setView] = useState<'list' | 'calendar'>('list');
  const [month, setMonth] = useState(lagosToday().slice(0, 7));
  const [open, setOpen] = useState(false);
  const [deciding, setDeciding] = useState<{
    req: LeaveRequest;
    action: 'approve' | 'reject';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');

  const [employeeId, setEmployeeId] = useState('');
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [startDate, setStartDate] = useState(lagosToday());
  const [endDate, setEndDate] = useState(lagosToday());
  const [reason, setReason] = useState('');

  const q = useApi<{ requests: LeaveRequest[] }>('/hr/leave-requests', {
    status: status || undefined,
  });
  const empsQ = useApi<{ employees: Employee[] }>('/hr/employees', {
    status: 'active',
    limit: 200,
  });
  const typesQ = useApi<{ leaveTypes: LeaveType[] }>('/hr/leave-types');

  const canCreate = can('hr:leave:create');
  const canApprove = can('hr:leave:approve');

  const submitRequest = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/hr/leave-requests', {
        method: 'POST',
        body: { employeeId, leaveTypeId, startDate, endDate, reason: reason || undefined },
      });
      toast('Leave request submitted');
      setOpen(false);
      setReason('');
      await qc.invalidateQueries();
    });
  };

  const confirmDecision = (e: React.FormEvent) => {
    e.preventDefault();
    if (!deciding) return;
    void s.run(async () => {
      await api(`/hr/leave-requests/${deciding.req.id}/${deciding.action}`, {
        method: 'POST',
        body: { note: decisionNote || undefined },
      });
      toast(deciding.action === 'approve' ? 'Leave approved' : 'Leave rejected');
      setDeciding(null);
      setDecisionNote('');
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title="Leave management"
        sub="Submit leave requests, check balances, spot overlapping team absences and approve or reject."
        actions={
          <div className="actions">
            <ExportRows
              fileName="leave-requests"
              rows={q.data?.requests}
              columns={[
                { title: 'Staff no', value: (r) => r.staffNo },
                { title: 'Name', value: (r) => r.employeeName },
                { title: 'Department', value: (r) => r.departmentName },
                { title: 'Leave type', value: (r) => r.leaveTypeName },
                { title: 'Paid', value: (r) => (r.isPaid ? 'Yes' : 'No') },
                { title: 'From', value: (r) => r.startDate },
                { title: 'To', value: (r) => r.endDate },
                { title: 'Days', value: (r) => r.days },
                { title: 'Reason', value: (r) => r.reason },
                { title: 'Status', value: (r) => r.status },
                { title: 'Decision note', value: (r) => r.decisionNote },
              ]}
            />
            {canCreate && (
              <Button onClick={() => setOpen(true)}>
                <Icon name="plus" size="sm" /> Request leave
              </Button>
            )}
          </div>
        }
      />

      <Card>
        <div className="toolbar">
          <div className="actions">
            <Button
              allowReadOnly
              small
              variant={view === 'list' ? 'primary' : 'secondary'}
              onClick={() => setView('list')}
            >
              List view
            </Button>
            <Button
              allowReadOnly
              small
              variant={view === 'calendar' ? 'primary' : 'secondary'}
              onClick={() => setView('calendar')}
            >
              <Icon name="calendar" size="sm" /> Monthly calendar
            </Button>
          </div>
          {view === 'list' ? (
            <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option value="pending">Pending approval</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </SelectField>
          ) : (
            <TextField
              label="Month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          )}
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : view === 'calendar' ? (
          (() => {
            const [y, m] = month.split('-').map(Number);
            const daysInMonth = new Date(Date.UTC(y || 2026, m || 1, 0)).getUTCDate();
            const monthReqs = q.data.requests.filter(
              (r) =>
                (r.status === 'approved' || r.status === 'pending') &&
                r.startDate <= `${month}-${String(daysInMonth).padStart(2, '0')}` &&
                r.endDate >= `${month}-01`,
            );
            if (monthReqs.length === 0) {
              return (
                <EmptyState icon="calendar" title={`No leave scheduled in ${month}`}>
                  Approved and pending leave requests for this month will appear on the calendar.
                </EmptyState>
              );
            }
            const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
            return (
              <div
                className="table-wrap stack"
                tabIndex={0}
                role="region"
                aria-label="Monthly leave calendar"
              >
                <table className="table">
                  <thead>
                    <tr>
                      <th>Day</th>
                      <th>Date</th>
                      <th>Staff away / pending</th>
                    </tr>
                  </thead>
                  <tbody>
                    {days
                      .map((day) => {
                        const iso = `${month}-${String(day).padStart(2, '0')}`;
                        const active = monthReqs.filter(
                          (r) => r.startDate <= iso && r.endDate >= iso,
                        );
                        return { day, iso, active };
                      })
                      .filter((d) => d.active.length > 0)
                      .map((d) => (
                        <tr key={d.iso}>
                          <td>{d.day}</td>
                          <td>{showDate(d.iso)}</td>
                          <td>
                            <div className="actions">
                              {d.active.map((r) => (
                                <Badge
                                  key={r.id}
                                  tone={r.status === 'approved' ? 'success' : 'warning'}
                                >
                                  {r.employeeName} ({r.leaveTypeName}
                                  {r.status === 'pending' ? ' — pending' : ''})
                                </Badge>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            );
          })()
        ) : q.data.requests.length === 0 ? (
          <EmptyState
            icon="calendar"
            title="No leave requests yet"
            action={
              canCreate ? <Button onClick={() => setOpen(true)}>Request leave</Button> : undefined
            }
          >
            Leave requests check remaining balances automatically and highlight overlapping approved
            leave.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Leave type</th>
                  <th>Dates</th>
                  <th className="num-col">Days</th>
                  <th>Status</th>
                  <th>Reason / Note</th>
                  {canApprove && (
                    <th>
                      <span className="visually-hidden">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {q.data.requests.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.employeeName}</strong>
                      <div className="muted">{r.departmentName ?? r.staffNo}</div>
                    </td>
                    <td>
                      {r.leaveTypeName} {!r.isPaid && <Badge tone="neutral">Unpaid</Badge>}
                    </td>
                    <td>
                      {showDate(r.startDate)} to {showDate(r.endDate)}
                      {r.overlapsApproved && (
                        <div>
                          <Badge tone="warning">Overlaps approved leave</Badge>
                        </div>
                      )}
                    </td>
                    <td className="num-col">{r.days}</td>
                    <td>
                      {r.status === 'pending' && r.managerStatus === 'pending' ? (
                        <Badge tone="warning">With {r.managerName ?? 'line manager'}</Badge>
                      ) : (
                        <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{r.status}</Badge>
                      )}
                      {r.managerStatus === 'approved' && (
                        <div className="muted small">
                          Approved by {r.managerName ?? 'line manager'}
                        </div>
                      )}
                      {r.managerStatus === 'rejected' && (
                        <div className="muted small">
                          Declined by {r.managerName ?? 'line manager'}
                        </div>
                      )}
                      {r.managerStatus === 'skipped' && (
                        <div className="muted small">Decided by HR before the line manager</div>
                      )}
                    </td>
                    <td>{r.decisionNote ?? r.managerNote ?? r.reason ?? '—'}</td>
                    {canApprove && (
                      <td>
                        {r.status === 'pending' && (
                          <div className="actions">
                            <Button
                              small
                              variant="secondary"
                              onClick={() => setDeciding({ req: r, action: 'approve' })}
                            >
                              Approve
                            </Button>
                            <Button
                              small
                              variant="ghost"
                              onClick={() => setDeciding({ req: r, action: 'reject' })}
                            >
                              Reject
                            </Button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Request leave">
        <form onSubmit={submitRequest}>
          <div className="form-grid">
            <SelectField
              label="Employee"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              required
            >
              <option value="">Choose employee</option>
              {(empsQ.data?.employees ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName} ({e.staffNo})
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Leave type"
              value={leaveTypeId}
              onChange={(e) => setLeaveTypeId(e.target.value)}
              required
            >
              <option value="">Choose leave type</option>
              {(typesQ.data?.leaveTypes ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.daysPerYear} days/yr)
                </option>
              ))}
            </SelectField>
            <TextField
              label="Start date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
            <TextField
              label="End date"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              required
            />
            <div className="full">
              <TextField
                label="Reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Optional note for the approver"
              />
            </div>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Submit request
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={deciding !== null}
        onClose={() => setDeciding(null)}
        title={
          deciding
            ? `${deciding.action === 'approve' ? 'Approve' : 'Reject'} leave for ${deciding.req.employeeName}`
            : ''
        }
      >
        <form onSubmit={confirmDecision}>
          {deciding?.req.managerStatus === 'pending' && (
            <Alert tone="warning">
              {deciding.req.managerName ?? 'The line manager'} has not decided yet. Deciding now
              skips their step, and that is recorded.
            </Alert>
          )}
          <TextField
            label="Reviewer note"
            value={decisionNote}
            onChange={(e) => setDecisionNote(e.target.value)}
            placeholder={
              deciding?.action === 'reject'
                ? 'Explain why this request is rejected'
                : 'Optional note'
            }
            required={deciding?.action === 'reject'}
          />
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setDeciding(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={deciding?.action === 'reject' ? 'danger' : 'primary'}
              loading={s.pending}
            >
              {deciding?.action === 'approve' ? 'Approve leave' : 'Reject leave'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
