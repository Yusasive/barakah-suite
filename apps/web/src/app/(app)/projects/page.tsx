'use client';
import { ExportCsv } from '@/components/list-export';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  Money,
  MoneyField,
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
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Pager, SearchBox } from '@/components/list-kit';
import { api } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import {
  PROJECT_STATUS_TONE,
  PROJECT_STATUSES,
  type ProjectStatus,
  type ProjectSummary,
} from '@/lib/projects-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { useSubmit } from '@/lib/use-submit';

export default function ProjectsPage() {
  const { can, hasModule } = useSession();
  const charity = hasModule('foundation');
  const toast = useToast();
  const router = useRouter();
  const qc = useQueryClient();
  const s = useSubmit();

  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [statusFilter, setStatusFilter] = useState('');
  const [offset, setOffset] = useState(0);
  const PAGE = 25;

  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [startDate, setStartDate] = useState(lagosToday());
  const [endDate, setEndDate] = useState('');
  const [budget, setBudget] = useState('');
  const [status, setStatus] = useState<ProjectStatus>('active');
  const [description, setDescription] = useState('');

  const [ceilOpen, setCeilOpen] = useState(false);
  const [ceilingNaira, setCeilingNaira] = useState('');

  const q = useApi<{ projects: ProjectSummary[]; more?: boolean }>('/projects', {
    search: term || undefined,
    status: statusFilter || undefined,
    limit: PAGE,
    offset,
  });
  const ceilQ = useApi<{ ceiling: string }>('/projects/settings/ceiling');
  const branchesQ = useApi<{ branches: Array<{ id: string; code: string; name: string }> }>(
    '/org/branches',
  );
  const contactsQ = useApi<{ contacts: Array<{ id: string; name: string }> }>(
    '/accounting/contacts',
    { kind: 'customer', limit: 200 },
    { enabled: can('accounting:contact:read') },
  );

  const projects = q.data?.projects ?? [];
  const totalBudget = projects.reduce((sum, p) => sum + BigInt(p.budget), 0n);
  const totalRevenue = projects.reduce((sum, p) => sum + BigInt(p.revenue), 0n);
  const totalCost = projects.reduce((sum, p) => sum + BigInt(p.cost), 0n);
  const overCount = projects.filter((p) => p.overBudget).length;

  const createProject = (e: React.FormEvent) => {
    e.preventDefault();
    const budgetKobo = parseNairaToKobo(budget);
    if (!budgetKobo || budgetKobo <= 0n) {
      s.fail('Enter a valid project budget greater than 0.');
      return;
    }
    void s.run(async () => {
      const res = await api<{ id: string }>('/projects', {
        method: 'POST',
        body: {
          code: code.trim().toUpperCase(),
          name: name.trim(),
          clientId: clientId || null,
          branchId: branchId || null,
          startDate,
          endDate: endDate || null,
          budget: budgetKobo.toString(),
          status,
          description: description.trim() || null,
        },
      });
      toast('Project created');
      setOpen(false);
      await qc.invalidateQueries();
      router.push(`/projects/${res.id}`);
    });
  };

  const saveCeiling = (e: React.FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(ceilingNaira);
    if (!kobo || kobo <= 0n) {
      s.fail('Enter a valid budget ceiling greater than 0.');
      return;
    }
    void s.run(async () => {
      await api('/projects/settings/ceiling', {
        method: 'PATCH',
        body: { ceiling: kobo.toString() },
      });
      toast('Budget ceiling updated');
      setCeilOpen(false);
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title={charity ? 'Projects and programmes' : 'Projects'}
        sub={
          charity
            ? 'Run your programmes and projects: budgets by category, tasks, timesheets, and spend rolled up from the books. Allocate fund money to a programme under Allocation and distribution.'
            : 'Manage client projects, budgets by category, tasks, timesheets, and live profitability rolled up from linked ledger documents.'
        }
        actions={
          <div className="actions">
            <ExportCsv
              preset="projects"
              query={{ search: term || undefined, status: statusFilter || undefined }}
            />
            {can('projects:project:approve') && (
              <Button
                variant="secondary"
                onClick={() => {
                  s.clear();
                  setCeilingNaira(
                    ceilQ.data ? (Number(ceilQ.data.ceiling) / 100).toFixed(0) : '1000000000',
                  );
                  setCeilOpen(true);
                }}
              >
                Budget ceiling
              </Button>
            )}
            {can('projects:project:create') && (
              <Button
                onClick={() => {
                  s.clear();
                  setOpen(true);
                }}
              >
                <Icon name="plus" size="sm" /> New project
              </Button>
            )}
          </div>
        }
      />

      <div className="stats">
        <Stat icon="calculator" label="Total budget" value={<Money kobo={totalBudget} />} />
        <Stat icon="trending-up" label="Linked revenue" value={<Money kobo={totalRevenue} />} />
        <Stat icon="arrow-down-right" label="Linked cost" value={<Money kobo={totalCost} />} />
        <Stat
          icon="triangle-alert"
          label="Over-budget projects"
          value={String(overCount)}
          tone={overCount > 0 ? 'danger' : undefined}
        />
      </div>

      <Card>
        <div className="toolbar">
          <SearchBox
            value={search}
            onChange={(v) => {
              setSearch(v);
              setOffset(0);
            }}
            placeholder="Search code or name..."
          />
          <SelectField
            label="Status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All statuses</option>
            {PROJECT_STATUSES.map((st) => (
              <option key={st.key} value={st.key}>
                {st.label}
              </option>
            ))}
          </SelectField>
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : projects.length === 0 ? (
          <EmptyState icon="folder-kanban" title="No projects yet">
            Create your first project to track budgets, tasks, timesheets and profitability.
          </EmptyState>
        ) : (
          <>
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Project</th>
                    <th>Client</th>
                    <th>Status</th>
                    <th className="num-col">Budget</th>
                    <th className="num-col">Revenue</th>
                    <th className="num-col">Cost</th>
                    <th className="num-col">Progress</th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <Link href={`/projects/${p.id}`}>
                          <strong>{p.name}</strong>
                        </Link>
                        <div className="muted mono">{p.code}</div>
                      </td>
                      <td>{p.clientName ?? 'Internal'}</td>
                      <td>
                        <Badge tone={PROJECT_STATUS_TONE[p.status]}>
                          {p.status.replace('_', ' ')}
                        </Badge>{' '}
                        {p.overBudget && <Badge tone="danger">Over budget</Badge>}
                      </td>
                      <td className="num-col">
                        <Money kobo={p.budget} />
                      </td>
                      <td className="num-col">
                        <Money kobo={p.revenue} />
                      </td>
                      <td className="num-col">
                        <Money kobo={p.cost} />
                      </td>
                      <td className="num-col">{p.progressPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              offset={offset}
              size={PAGE}
              shown={projects.length}
              more={Boolean(q.data?.more)}
              onChange={setOffset}
            />
          </>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          s.clear();
        }}
        title="New project"
      >
        <form onSubmit={createProject}>
          <div className="form-grid">
            <TextField
              label="Code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. PRJ-001"
              required
            />
            <TextField
              label="Project name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Abuja Warehouse Fit-Out"
              required
            />
            <SelectField
              label="Client (optional)"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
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
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
            >
              <option value="">Company-wide / Head office</option>
              {(branchesQ.data?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value as ProjectStatus)}
            >
              {PROJECT_STATUSES.map((st) => (
                <option key={st.key} value={st.key}>
                  {st.label}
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
              label="End date (optional)"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
            <MoneyField
              label="Budget (NGN)"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder="5000000.00"
              required
            />
            <div className="full">
              <TextField
                label="Description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Create project
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={ceilOpen}
        onClose={() => {
          setCeilOpen(false);
          s.clear();
        }}
        title="Project budget ceiling"
      >
        <form onSubmit={saveCeiling}>
          <p className="muted">
            Prevents accidental entry typos (such as extra zeros) on new or edited project budgets.
          </p>
          <MoneyField
            label="Maximum allowed budget (NGN)"
            value={ceilingNaira}
            onChange={(e) => setCeilingNaira(e.target.value)}
            required
          />
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setCeilOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save ceiling
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
