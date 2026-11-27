'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  Icon,
  Modal,
  Money,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Attachments } from '@/components/attachments';
import { api } from '@/lib/api';
import type { Employee } from '@/lib/hr-types';
import { lagosToday, showDate } from '@/lib/invoice-form';
import {
  PROJECT_STATUS_TONE,
  PROJECT_STATUSES,
  type ProjectDetail,
  type ProjectStatus,
} from '@/lib/projects-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';
import { withFrom } from '@/components/back-link';

const PAY_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral' | 'info'> = {
  paid: 'success',
  partially_paid: 'warning',
  unpaid: 'info',
  overdue: 'danger',
  draft: 'neutral',
  cancelled: 'neutral',
};
const PAY_LABEL: Record<string, string> = {
  paid: 'Paid',
  partially_paid: 'Part paid',
  unpaid: 'Awaiting payment',
  overdue: 'Overdue',
  draft: 'Draft',
  cancelled: 'Cancelled',
};
const PAY_ORDER: Record<string, number> = {
  overdue: 0,
  partially_paid: 1,
  unpaid: 2,
  draft: 3,
  cancelled: 4,
  paid: 5,
};

/**
 * The project's sales invoices, split for payment follow-up: what is still to be collected (overdue first), and what is paid.
 * Drafts and cancelled invoices sit with the pending ones, as they bring in nothing yet.
 */
function ProjectInvoices({
  project: p,
  canEdit,
  onLink,
  onUnlink,
}: {
  project: ProjectDetail;
  canEdit: boolean;
  onLink: () => void;
  onUnlink: (id: string) => void;
}) {
  const [tab, setTab] = useState<'pending' | 'paid'>('pending');
  const all = p.linkedDocuments.invoices;
  const paid = all.filter((d) => d.paymentStatus === 'paid');
  const pending = all
    .filter((d) => d.paymentStatus !== 'paid')
    .sort(
      (a, b) =>
        (PAY_ORDER[a.paymentStatus] ?? 9) - (PAY_ORDER[b.paymentStatus] ?? 9) ||
        a.dueDate.localeCompare(b.dueDate),
    );
  const outstanding = pending.reduce((t, d) => t + BigInt(d.balance), 0n);
  const collected = all.reduce((t, d) => t + BigInt(d.paid), 0n);
  const shown = tab === 'pending' ? pending : paid;
  const back = `/projects/${p.id}`;
  return (
    <Card>
      <div className="card-head">
        <div>
          <h2>Sales invoices</h2>
          <p className="muted small">
            Still to collect: <Money kobo={outstanding.toString()} /> · Collected:{' '}
            <Money kobo={collected.toString()} />
          </p>
        </div>
        {canEdit && (
          <Button small variant="secondary" onClick={onLink}>
            <Icon name="plus" size="sm" /> Link invoice
          </Button>
        )}
      </div>
      <div className="segmented" role="group" aria-label="Invoices by payment">
        <button type="button" aria-pressed={tab === 'pending'} onClick={() => setTab('pending')}>
          Pending payment ({pending.length})
        </button>
        <button type="button" aria-pressed={tab === 'paid'} onClick={() => setTab('paid')}>
          Paid ({paid.length})
        </button>
      </div>
      {shown.length === 0 ? (
        <p className="muted">
          {all.length === 0
            ? 'No invoices linked yet.'
            : tab === 'pending'
              ? 'Nothing is waiting to be paid.'
              : 'No invoice on this project is fully paid yet.'}
        </p>
      ) : (
        <div className="table-wrap stack">
          <table className="table">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Customer</th>
                <th>Due</th>
                <th>Payment</th>
                <th className="num-col">Total</th>
                <th className="num-col">{tab === 'pending' ? 'Balance' : 'Paid'}</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id}>
                  <td>
                    <Link
                      href={withFrom(`/accounting/invoices/${d.id}`, back, 'project')}
                      className="link"
                    >
                      <strong>{d.number}</strong>
                    </Link>
                  </td>
                  <td>
                    <Link
                      href={withFrom(`/accounting/customers/${d.contact.id}`, back, 'project')}
                      className="link"
                    >
                      {d.contact.name}
                    </Link>
                  </td>
                  <td>{showDate(d.dueDate)}</td>
                  <td>
                    <Badge tone={PAY_TONE[d.paymentStatus] ?? 'neutral'}>
                      {PAY_LABEL[d.paymentStatus] ?? d.paymentStatus}
                    </Badge>
                  </td>
                  <td className="num-col">
                    <Money kobo={d.total} />
                  </td>
                  <td className="num-col">
                    <Money kobo={tab === 'pending' ? d.balance : d.paid} />
                  </td>
                  <td className="num-col">
                    {canEdit && (
                      <Button small variant="ghost" onClick={() => onUnlink(d.id)}>
                        Unlink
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
  );
}

export default function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  // Edit project modal
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editClientId, setEditClientId] = useState('');
  const [editBranchId, setEditBranchId] = useState('');
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editBudget, setEditBudget] = useState('');
  const [editDesc, setEditDesc] = useState('');

  // Budget line modal
  const [blOpen, setBlOpen] = useState(false);
  const [blCat, setBlCat] = useState('');
  const [blAccId, setBlAccId] = useState('');
  const [blAmt, setBlAmt] = useState('');

  // Task modal
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskOwnerId, setTaskOwnerId] = useState('');
  const [isMilestone, setIsMilestone] = useState(false);
  const [taskDue, setTaskDue] = useState('');

  // Timesheet modal
  const [tsOpen, setTsOpen] = useState(false);
  const [tsEmpId, setTsEmpId] = useState('');
  const [tsDate, setTsDate] = useState(lagosToday());
  const [tsHours, setTsHours] = useState('8');
  const [tsRate, setTsRate] = useState('');
  const [tsCat, setTsCat] = useState('Labour');
  const [tsNotes, setTsNotes] = useState('');

  // Link document modal
  const [linkOpen, setLinkOpen] = useState(false);
  const [docType, setDocType] = useState<
    'invoice' | 'bill' | 'expense' | 'requisition' | 'payroll_run'
  >('invoice');
  const [docId, setDocId] = useState('');

  const q = useApi<ProjectDetail>(`/projects/${id}`);
  const branchesQ = useApi<{ branches: Array<{ id: string; code: string; name: string }> }>(
    '/org/branches',
    undefined,
    { enabled: editOpen },
  );
  const contactsQ = useApi<{ contacts: Array<{ id: string; name: string }> }>(
    '/accounting/contacts',
    { kind: 'customer', limit: 200 },
    { enabled: editOpen && can('accounting:contact:read') },
  );
  const accQ = useApi<{
    accounts: Array<{ id: string; code: string; name: string; type: string }>;
  }>('/accounting/accounts', undefined, { enabled: blOpen });
  const membersQ = useApi<{ members: Array<{ userId: string; name: string }> }>(
    '/org/users',
    undefined,
    { enabled: taskOpen },
  );
  const empsQ = useApi<{ employees: Employee[] }>(
    '/hr/employees',
    { status: 'active', limit: 200 },
    { enabled: can('hr:employee:read') },
  );
  const invQ = useApi<{
    invoices: Array<{ id: string; number: string | null; contact: { id: string; name: string } }>;
  }>(
    '/accounting/invoices',
    // the project's own customer's invoices when it has one, so the right ones are offered
    { limit: 100, ...(q.data?.clientId ? { contactId: q.data.clientId } : {}) },
    { enabled: linkOpen && docType === 'invoice' && can('accounting:invoice:read') },
  );
  const linkedInvoiceIds = new Set(q.data?.linkedDocuments.invoices.map((d) => d.id) ?? []);
  const linkableInvoices = (invQ.data?.invoices ?? []).filter((d) => !linkedInvoiceIds.has(d.id));
  const billQ = useApi<{
    bills: Array<{ id: string; number: string | null; contact: { id: string; name: string } }>;
  }>(
    '/accounting/bills',
    { limit: 100 },
    { enabled: linkOpen && docType === 'bill' && can('accounting:bill:read') },
  );
  const expQ = useApi<{
    expenses: Array<{ id: string; number: string | null; description: string }>;
  }>(
    '/accounting/expenses',
    { limit: 100 },
    { enabled: linkOpen && docType === 'expense' && can('accounting:expense:read') },
  );
  const reqQ = useApi<{
    requisitions: Array<{ id: string; number: string; title: string }>;
  }>(
    '/accounting/requisitions',
    { limit: 100 },
    { enabled: linkOpen && docType === 'requisition' && can('accounting:requisition:read') },
  );
  const payQ = useApi<{
    runs: Array<{ id: string; periodYear: number; periodMonth: number; status: string }>;
  }>(
    '/payroll/runs',
    { limit: 50 },
    { enabled: linkOpen && docType === 'payroll_run' && can('payroll:run:read') },
  );

  if (q.isPending) return <Skeleton lines={8} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;

  const p = q.data;
  const canEdit = can('projects:project:edit');
  const expenseAccounts = (accQ.data?.accounts ?? []).filter((a) => a.type === 'expense');

  const openEditProject = () => {
    setEditName(p.name);
    setEditClientId(p.clientId ?? '');
    setEditBranchId(p.branchId ?? '');
    setEditStart(p.startDate);
    setEditEnd(p.endDate ?? '');
    setEditBudget((Number(p.budget) / 100).toFixed(2));
    setEditDesc(p.description ?? '');
    setEditOpen(true);
  };

  const saveEditProject = (e: React.FormEvent) => {
    e.preventDefault();
    const budgetKobo = parseNairaToKobo(editBudget);
    if (!budgetKobo || budgetKobo <= 0n) {
      s.fail('Enter a valid project budget greater than 0.');
      return;
    }
    void s.run(async () => {
      await api(`/projects/${id}`, {
        method: 'PATCH',
        body: {
          name: editName.trim(),
          clientId: editClientId || null,
          branchId: editBranchId || null,
          startDate: editStart,
          endDate: editEnd || null,
          budget: budgetKobo.toString(),
          description: editDesc.trim() || null,
        },
      });
      toast('Project updated');
      setEditOpen(false);
      await qc.invalidateQueries();
    });
  };

  const changeStatus = (next: ProjectStatus) =>
    void s.run(async () => {
      await api(`/projects/${id}`, { method: 'PATCH', body: { status: next } });
      toast(`Project marked ${next.replace('_', ' ')}`);
      await qc.invalidateQueries();
    });

  const addBudgetLine = (e: React.FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(blAmt);
    if (!kobo || kobo <= 0n) {
      s.fail('Enter a valid budget line amount greater than 0.');
      return;
    }
    void s.run(async () => {
      await api(`/projects/${id}/budget-lines`, {
        method: 'POST',
        body: {
          category: blCat.trim(),
          accountId: blAccId || null,
          budgetAmount: kobo.toString(),
        },
      });
      toast('Budget line added');
      setBlOpen(false);
      setBlCat('');
      setBlAccId('');
      setBlAmt('');
      await qc.invalidateQueries();
    });
  };

  const deleteBudgetLine = (lineId: string) =>
    void s.run(async () => {
      await api(`/projects/${id}/budget-lines/${lineId}`, { method: 'DELETE' });
      toast('Budget line removed');
      await qc.invalidateQueries();
    });

  const addTask = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api(`/projects/${id}/tasks`, {
        method: 'POST',
        body: {
          title: taskTitle.trim(),
          ownerId: taskOwnerId || null,
          isMilestone,
          dueDate: taskDue || null,
        },
      });
      toast(isMilestone ? 'Milestone added' : 'Task added');
      setTaskOpen(false);
      setTaskTitle('');
      setTaskOwnerId('');
      setTaskDue('');
      await qc.invalidateQueries();
    });
  };

  const setTaskStatus = (taskId: string, nextStatus: 'todo' | 'in_progress' | 'done') =>
    void s.run(async () => {
      await api(`/projects/${id}/tasks/${taskId}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      await qc.invalidateQueries();
    });

  const deleteTask = (taskId: string) =>
    void s.run(async () => {
      await api(`/projects/${id}/tasks/${taskId}`, { method: 'DELETE' });
      toast('Task removed');
      await qc.invalidateQueries();
    });

  const addTimesheet = (e: React.FormEvent) => {
    e.preventDefault();
    const hrs = Math.round(Number(tsHours) * 100);
    if (!Number.isFinite(hrs) || hrs <= 0) {
      s.fail('Enter valid hours greater than 0.');
      return;
    }
    const rateKobo = tsRate.trim() ? (parseNairaToKobo(tsRate) ?? 0n) : 0n;
    void s.run(async () => {
      await api(`/projects/${id}/timesheets`, {
        method: 'POST',
        body: {
          employeeId: tsEmpId || null,
          workDate: tsDate,
          hoursHundredths: hrs,
          hourlyRate: rateKobo.toString(),
          category: tsCat.trim() || 'Labour',
          notes: tsNotes.trim() || null,
        },
      });
      toast('Timesheet logged');
      setTsOpen(false);
      setTsNotes('');
      await qc.invalidateQueries();
    });
  };

  const deleteTimesheet = (tsId: string) =>
    void s.run(async () => {
      await api(`/projects/${id}/timesheets/${tsId}`, { method: 'DELETE' });
      toast('Timesheet removed');
      await qc.invalidateQueries();
    });

  const linkDoc = (e: React.FormEvent) => {
    e.preventDefault();
    if (!docId) return;
    void s.run(async () => {
      await api(`/projects/${id}/link-document`, {
        method: 'POST',
        body: { docType, docId },
      });
      toast('Document linked to project');
      setLinkOpen(false);
      setDocId('');
      await qc.invalidateQueries();
    });
  };

  const unlinkDoc = (
    type: 'invoice' | 'bill' | 'expense' | 'requisition' | 'payroll_run',
    targetId: string,
  ) =>
    void s.run(async () => {
      await api(`/projects/${id}/unlink-document`, {
        method: 'POST',
        body: { docType: type, docId: targetId },
      });
      toast('Document unlinked');
      await qc.invalidateQueries();
    });

  return (
    <>
      <PageHead
        title={`${p.code} — ${p.name}`}
        sub={`${p.clientName ?? 'Internal'} · Started ${showDate(p.startDate)}${p.endDate ? ` · Due ${showDate(p.endDate)}` : ''}`}
        actions={
          <div className="actions">
            {canEdit ? (
              <>
                <Button variant="secondary" onClick={openEditProject}>
                  Edit project
                </Button>
                <select
                  className="select"
                  aria-label="Project status"
                  value={p.status}
                  onChange={(e) => changeStatus(e.target.value as ProjectStatus)}
                >
                  {PROJECT_STATUSES.map((st) => (
                    <option key={st.key} value={st.key}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <Badge tone={PROJECT_STATUS_TONE[p.status]}>{p.status.replace('_', ' ')}</Badge>
            )}
            <Link href="/projects" className="btn btn-ghost">
              Back to projects
            </Link>
          </div>
        }
      />

      {p.overBudget && (
        <Alert tone="danger">
          This project is over budget. Actual cost (<Money kobo={p.cost} />) exceeds the budget (
          <Money kobo={p.budget} />
          ).
        </Alert>
      )}
      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <div className="stats">
        <Stat label="Budget" value={<Money kobo={p.budget} />} />
        <Stat label="Revenue" value={<Money kobo={p.revenue} />} />
        <Stat
          label="Actual cost"
          value={<Money kobo={p.cost} />}
          tone={p.overBudget ? 'danger' : undefined}
        />
        <Stat
          label="Profit"
          value={
            <>
              <Money kobo={p.profit} />
              {p.marginBps !== null ? ` (${(p.marginBps / 100).toFixed(1)}%)` : ''}
            </>
          }
        />
        <Stat label="Task progress" value={`${p.progressPct}%`} />
      </div>

      <Card>
        <div className="card-head">
          <h2>Budget vs. actual by category</h2>
          {canEdit && (
            <Button small variant="secondary" onClick={() => setBlOpen(true)}>
              <Icon name="plus" size="sm" /> Add budget line
            </Button>
          )}
        </div>
        {p.budgetLines.length === 0 ? (
          <p className="muted">
            Break down your budget by category (Materials, Labour, Equipment).
          </p>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>GL account</th>
                  <th className="num-col">Budget</th>
                  <th className="num-col">Actual</th>
                  <th className="num-col">Variance</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {p.budgetLines.map((bl) => (
                  <tr key={bl.id}>
                    <td>
                      <strong>{bl.category}</strong>
                    </td>
                    <td className="muted">
                      {bl.accountCode ? `${bl.accountCode} — ${bl.accountName}` : 'Timesheets only'}
                    </td>
                    <td className="num-col">
                      <Money kobo={bl.budgetAmount} />
                    </td>
                    <td className="num-col">
                      <Money kobo={bl.actualAmount} />
                    </td>
                    <td className="num-col">
                      <Money kobo={bl.variance} />
                    </td>
                    <td>
                      <Badge tone={bl.overBudget ? 'danger' : 'success'}>
                        {bl.overBudget ? 'Over budget' : 'On track'}
                      </Badge>
                    </td>
                    <td className="num-col">
                      {canEdit && (
                        <Button small variant="ghost" onClick={() => deleteBudgetLine(bl.id)}>
                          Remove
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

      <Card>
        <div className="card-head">
          <h2>Tasks &amp; milestones ({p.tasks.length})</h2>
          {canEdit && (
            <Button small variant="secondary" onClick={() => setTaskOpen(true)}>
              <Icon name="plus" size="sm" /> Add task
            </Button>
          )}
        </div>
        {p.tasks.length === 0 ? (
          <p className="muted">Add tasks and milestones to track delivery progress.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Owner</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {p.tasks.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <strong>{t.title}</strong>{' '}
                      {t.isMilestone && <Badge tone="info">Milestone</Badge>}
                    </td>
                    <td>{t.ownerName ?? '—'}</td>
                    <td>{t.dueDate ? showDate(t.dueDate) : '—'}</td>
                    <td>
                      {canEdit ? (
                        <select
                          className="select"
                          aria-label={`Status for ${t.title}`}
                          value={t.status}
                          onChange={(e) =>
                            setTaskStatus(t.id, e.target.value as 'todo' | 'in_progress' | 'done')
                          }
                        >
                          <option value="todo">To do</option>
                          <option value="in_progress">In progress</option>
                          <option value="done">Done</option>
                        </select>
                      ) : (
                        <Badge tone={t.status === 'done' ? 'success' : 'neutral'}>
                          {t.status.replace('_', ' ')}
                        </Badge>
                      )}
                    </td>
                    <td className="num-col">
                      {canEdit && (
                        <Button small variant="ghost" onClick={() => deleteTask(t.id)}>
                          Remove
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

      <Card>
        <div className="card-head">
          <h2>Timesheets ({p.timesheets.length})</h2>
          {canEdit && (
            <Button small variant="secondary" onClick={() => setTsOpen(true)}>
              <Icon name="plus" size="sm" /> Log hours
            </Button>
          )}
        </div>
        {p.timesheets.length === 0 ? (
          <p className="muted">Log staff hours to roll labour cost into this project.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Employee</th>
                  <th>Category</th>
                  <th className="num-col">Hours</th>
                  <th className="num-col">Cost</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {p.timesheets.map((ts) => (
                  <tr key={ts.id}>
                    <td>{showDate(ts.workDate)}</td>
                    <td>{ts.employeeName ?? '—'}</td>
                    <td>{ts.category}</td>
                    <td className="num-col">{(ts.hoursHundredths / 100).toFixed(2)}h</td>
                    <td className="num-col">
                      <Money kobo={ts.cost} />
                    </td>
                    <td className="num-col">
                      {canEdit && (
                        <Button small variant="ghost" onClick={() => deleteTimesheet(ts.id)}>
                          Remove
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

      <ProjectInvoices
        project={p}
        canEdit={canEdit}
        onLink={() => {
          setDocType('invoice');
          setDocId('');
          setLinkOpen(true);
        }}
        onUnlink={(invoiceId) => unlinkDoc('invoice', invoiceId)}
      />

      <Card>
        <div className="card-head">
          <h2>Linked costs</h2>
          {canEdit && (
            <Button
              small
              variant="secondary"
              onClick={() => {
                if (docType === 'invoice') setDocType('bill');
                setDocId('');
                setLinkOpen(true);
              }}
            >
              <Icon name="plus" size="sm" /> Link document
            </Button>
          )}
        </div>
        {(() => {
          const rows: Array<{
            key: string;
            docType: 'invoice' | 'bill' | 'expense' | 'requisition' | 'payroll_run';
            id: string;
            kind: string;
            label: string;
            href: string;
            date: string;
            status: string;
            amount: string;
          }> = [
            ...p.linkedDocuments.bills.map((d) => ({
              key: `bill-${d.id}`,
              docType: 'bill' as const,
              id: d.id,
              kind: 'Bill',
              label: d.number,
              href: withFrom(`/accounting/bills/${d.id}`, `/projects/${p.id}`, 'project'),
              date: showDate(d.date),
              status: d.status,
              amount: d.amount,
            })),
            ...p.linkedDocuments.expenses.map((d) => ({
              key: `exp-${d.id}`,
              docType: 'expense' as const,
              id: d.id,
              kind: 'Expense',
              label: d.number ? `${d.number} — ${d.title}` : d.title,
              href: withFrom(`/accounting/expenses/${d.id}`, `/projects/${p.id}`, 'project'),
              date: showDate(d.date),
              status: d.status,
              amount: d.amount,
            })),
            ...p.linkedDocuments.requisitions.map((d) => ({
              key: `req-${d.id}`,
              docType: 'requisition' as const,
              id: d.id,
              kind: 'Requisition',
              label: `${d.number} — ${d.title}`,
              href: withFrom(`/accounting/requisitions/${d.id}`, `/projects/${p.id}`, 'project'),
              date: showDate(d.date),
              status: d.status,
              amount: d.amount,
            })),
            ...p.linkedDocuments.payrollRuns.map((d) => ({
              key: `pay-${d.id}`,
              docType: 'payroll_run' as const,
              id: d.id,
              kind: 'Payroll run',
              label: `Payroll ${d.period}`,
              href: withFrom(`/payroll/runs/${d.id}`, `/projects/${p.id}`, 'project'),
              date: d.period,
              status: d.status,
              amount: d.amount,
            })),
          ];
          return rows.length === 0 ? (
            <p className="muted">No bills, expenses, requisitions, or payroll runs linked yet.</p>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Document</th>
                    <th>Date / Period</th>
                    <th>Status</th>
                    <th className="num-col">Amount</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key}>
                      <td>
                        <Badge tone={r.docType === 'invoice' ? 'success' : 'neutral'}>
                          {r.kind}
                        </Badge>
                      </td>
                      <td>
                        <Link href={r.href} className="link">
                          <strong>{r.label}</strong>
                        </Link>
                      </td>
                      <td>{r.date}</td>
                      <td>
                        <Badge tone="info">{r.status.replace('_', ' ')}</Badge>
                      </td>
                      <td className="num-col">
                        <Money kobo={r.amount} />
                      </td>
                      <td className="num-col">
                        {canEdit && (
                          <Button small variant="ghost" onClick={() => unlinkDoc(r.docType, r.id)}>
                            Unlink
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      </Card>

      <Attachments type="project" id={p.id} canAdd={canEdit} title="Project files & contracts" />

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit project"
        error={s.message}
      >
        <form onSubmit={saveEditProject}>
          <div className="form-grid">
            <div className="full">
              <TextField
                label="Project name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
              />
            </div>
            <SelectField
              label="Client (optional)"
              value={editClientId}
              onChange={(e) => setEditClientId(e.target.value)}
            >
              <option value="">Internal / No client</option>
              {(contactsQ.data?.contacts ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Branch (optional)"
              value={editBranchId}
              onChange={(e) => setEditBranchId(e.target.value)}
            >
              <option value="">Company-wide / Head office</option>
              {(branchesQ.data?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </SelectField>
            <TextField
              label="Start date"
              type="date"
              value={editStart}
              onChange={(e) => setEditStart(e.target.value)}
              required
            />
            <TextField
              label="End date (optional)"
              type="date"
              value={editEnd}
              onChange={(e) => setEditEnd(e.target.value)}
            />
            <TextField
              label="Budget (NGN)"
              value={editBudget}
              onChange={(e) => setEditBudget(e.target.value)}
              required
            />
            <div className="full">
              <TextField
                label="Description"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
              />
            </div>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save changes
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={blOpen}
        onClose={() => setBlOpen(false)}
        title="Add budget line"
        error={s.message}
      >
        <form onSubmit={addBudgetLine}>
          <div className="form-grid">
            <TextField
              label="Category"
              value={blCat}
              onChange={(e) => setBlCat(e.target.value)}
              placeholder="e.g. Materials, Labour"
              required
            />
            <TextField
              label="Budget amount (NGN)"
              value={blAmt}
              onChange={(e) => setBlAmt(e.target.value)}
              placeholder="1000000.00"
              required
            />
            <div className="full">
              <SelectField
                label="Expense GL account (optional — maps linked bills & expenses)"
                value={blAccId}
                onChange={(e) => setBlAccId(e.target.value)}
              >
                <option value="">None (timesheets matching category name only)</option>
                {expenseAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </SelectField>
            </div>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setBlOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save line
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={taskOpen}
        onClose={() => setTaskOpen(false)}
        title="Add task or milestone"
        error={s.message}
      >
        <form onSubmit={addTask}>
          <div className="form-grid">
            <div className="full">
              <TextField
                label="Title"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                required
              />
            </div>
            <SelectField
              label="Owner (optional)"
              value={taskOwnerId}
              onChange={(e) => setTaskOwnerId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {(membersQ.data?.members ?? []).map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Due date (optional)"
              type="date"
              value={taskDue}
              onChange={(e) => setTaskDue(e.target.value)}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={isMilestone}
                onChange={(e) => setIsMilestone(e.target.checked)}
              />{' '}
              Mark as milestone
            </label>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setTaskOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Add task
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={tsOpen} onClose={() => setTsOpen(false)} title="Log timesheet" error={s.message}>
        <form onSubmit={addTimesheet}>
          <div className="form-grid">
            <SelectField
              label="Employee (optional)"
              value={tsEmpId}
              onChange={(e) => setTsEmpId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {(empsQ.data?.employees ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName} ({e.staffNo})
                </option>
              ))}
            </SelectField>
            <TextField
              label="Date"
              type="date"
              value={tsDate}
              onChange={(e) => setTsDate(e.target.value)}
              required
            />
            <TextField
              label="Hours worked"
              type="number"
              step="0.25"
              min="0.25"
              max="24"
              value={tsHours}
              onChange={(e) => setTsHours(e.target.value)}
              required
            />
            <TextField
              label="Hourly rate (NGN)"
              value={tsRate}
              onChange={(e) => setTsRate(e.target.value)}
              placeholder="5000.00"
            />
            <TextField
              label="Budget category"
              value={tsCat}
              onChange={(e) => setTsCat(e.target.value)}
            />
            <TextField label="Notes" value={tsNotes} onChange={(e) => setTsNotes(e.target.value)} />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setTsOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save timesheet
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={linkOpen}
        onClose={() => setLinkOpen(false)}
        title="Link document to project"
        error={s.message}
      >
        <form onSubmit={linkDoc}>
          <div className="form-grid">
            <SelectField
              label="Document type"
              value={docType}
              onChange={(e) => {
                setDocType(
                  e.target.value as 'invoice' | 'bill' | 'expense' | 'requisition' | 'payroll_run',
                );
                setDocId('');
              }}
            >
              <option value="invoice">Sales invoice (Revenue)</option>
              <option value="bill">Purchase bill (Cost)</option>
              <option value="expense">Expense claim (Cost)</option>
              <option value="requisition">Requisition (Cost)</option>
              <option value="payroll_run">Payroll run (Cost)</option>
            </SelectField>
            <SelectField
              label="Document"
              value={docId}
              onChange={(e) => setDocId(e.target.value)}
              required
            >
              <option value="">Choose document</option>
              {docType === 'invoice' &&
                linkableInvoices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.number ?? 'DRAFT'} — {d.contact.name}
                  </option>
                ))}
              {docType === 'bill' &&
                (billQ.data?.bills ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.number ?? 'DRAFT'} — {d.contact.name}
                  </option>
                ))}
              {docType === 'expense' &&
                (expQ.data?.expenses ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.number ? `${d.number} — ` : ''}
                    {d.description}
                  </option>
                ))}
              {docType === 'requisition' &&
                (reqQ.data?.requisitions ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.number} — {d.title}
                  </option>
                ))}
              {docType === 'payroll_run' &&
                (payQ.data?.runs ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    Payroll {d.periodYear}-{String(d.periodMonth).padStart(2, '0')} ({d.status})
                  </option>
                ))}
            </SelectField>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setLinkOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Link document
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
