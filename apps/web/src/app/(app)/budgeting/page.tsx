'use client';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Icon,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  Stat,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ExportRows, nairaCell } from '@/components/list-export';
import { ImportCsv } from '@/components/csv-import';

interface Period {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: 'draft' | 'open' | 'closed';
}

interface BudgetRow {
  id: string;
  department_id: string;
  department_name: string;
  account_id: string;
  account_code: string;
  account_name: string;
  category_label: string;
  budget_amount_kobo: string;
  actual_amount_kobo: string;
  variance_kobo: string;
  utilization_pct: number;
  revision_no: number;
  status: 'draft' | 'approved';
}

interface SummaryPayload {
  activePeriodId: string | null;
  periods: Period[];
  departments: Array<{ id: string; name: string }>;
  accounts: Array<{ id: string; code: string; name: string; type: string }>;
  budgets: BudgetRow[];
  revisions: Array<{
    id: string;
    category_label: string;
    revision_no: number;
    previous_amount_kobo: string;
    new_amount_kobo: string;
    reason: string;
    created_at: string;
  }>;
  totals: {
    budgetAmountKobo: string;
    actualAmountKobo: string;
    varianceKobo: string;
    utilizationPct: number;
  };
}

export default function BudgetingPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'summary' | 'budgets' | 'periods'>('summary');
  const [periodId, setPeriodId] = useState('');
  const [data, setData] = useState<SummaryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [periodOpen, setPeriodOpen] = useState(false);
  const [pName, setPName] = useState('');
  const [pStart, setPStart] = useState('2026-01-01');
  const [pEnd, setPEnd] = useState('2026-12-31');

  const [budgetOpen, setBudgetOpen] = useState(false);
  // "Create budget" with no period yet: set the period first, then carry straight on to the budget
  const [budgetAfterPeriod, setBudgetAfterPeriod] = useState(false);
  const [bDept, setBDept] = useState('');
  const [bAcc, setBAcc] = useState('');
  const [bLabel, setBLabel] = useState('');
  const [bAmt, setBAmt] = useState('');

  const [reviseTarget, setReviseTarget] = useState<BudgetRow | null>(null);
  const [revAmt, setRevAmt] = useState('');
  const [revReason, setRevReason] = useState('');

  const load = useCallback(
    async (selectedPeriod?: string) => {
      setLoading(true);
      try {
        const qs = selectedPeriod ? `?periodId=${encodeURIComponent(selectedPeriod)}` : '';
        const res = await api<SummaryPayload>(`/budgeting/summary${qs}`);
        setData(res);
        if (res.activePeriodId) setPeriodId(res.activePeriodId);
        if (res.departments.length > 0 && !bDept) setBDept(res.departments[0]!.id);
        if (res.accounts.length > 0 && !bAcc) setBAcc(res.accounts[0]!.id);
      } catch (err) {
        toast((err as Error).message, 'danger');
      } finally {
        setLoading(false);
      }
    },
    [bDept, bAcc],
  );

  useEffect(() => {
    void load();
  }, [load]);

  function createBudget() {
    if (data && data.periods.length > 0) return setBudgetOpen(true);
    setBudgetAfterPeriod(true);
    setPeriodOpen(true);
  }

  async function submitPeriod(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const created = await api<{ id: string }>('/budgeting/periods', {
        method: 'POST',
        body: { name: pName.trim(), startDate: pStart, endDate: pEnd, status: 'open' },
      });
      toast('Budget period created', 'success');
      setPeriodOpen(false);
      setPName('');
      await load(created.id);
      if (budgetAfterPeriod) {
        setBudgetAfterPeriod(false);
        setBudgetOpen(true);
      }
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitBudget(e: FormEvent) {
    e.preventDefault();
    const kobo = parseNairaToKobo(bAmt);
    if (kobo === null) {
      toast('Enter a valid budget amount', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/budgeting/budgets', {
        method: 'POST',
        body: {
          periodId: periodId || data?.activePeriodId,
          departmentId: bDept,
          accountId: bAcc,
          categoryLabel: bLabel.trim(),
          budgetAmountKobo: kobo.toString(),
        },
      });
      toast('Department budget line created', 'success');
      setBudgetOpen(false);
      setBLabel('');
      setBAmt('');
      await load(periodId);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitRevise(e: FormEvent) {
    e.preventDefault();
    if (!reviseTarget) return;
    const kobo = parseNairaToKobo(revAmt);
    if (kobo === null) {
      toast('Enter a valid revised amount', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api(`/budgeting/budgets/${reviseTarget.id}/revise`, {
        method: 'POST',
        body: { newAmountKobo: kobo.toString(), reason: revReason.trim() },
      });
      toast('Budget revision recorded', 'success');
      setReviseTarget(null);
      setRevAmt('');
      setRevReason('');
      await load(periodId);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function approveBudget(id: string) {
    setBusy(true);
    try {
      await api(`/budgeting/budgets/${id}/approve`, { method: 'POST' });
      toast('Budget approved', 'success');
      await load(periodId);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Departmental Budgeting"
        sub="Allocate budgets by department and ledger account, track real-time spend from posted journals, and log audited revisions."
        actions={
          <div className="actions">
            <div className="segmented" role="tablist" aria-label="Budgeting tabs">
              {(
                [
                  ['summary', 'Summary & Variance'],
                  ['budgets', 'Budgets'],
                  ['periods', 'Periods'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
                  {label}
                </button>
              ))}
            </div>
            <ExportRows
              fileName="budgets"
              rows={data?.budgets}
              columns={[
                { title: 'Department', value: (r) => r.department_name },
                { title: 'Account', value: (r) => `${r.account_code} ${r.account_name}` },
                { title: 'Category', value: (r) => r.category_label },
                { title: 'Budget', value: (r) => nairaCell(r.budget_amount_kobo) },
                { title: 'Actual', value: (r) => nairaCell(r.actual_amount_kobo) },
                { title: 'Variance', value: (r) => nairaCell(r.variance_kobo) },
                { title: 'Used %', value: (r) => r.utilization_pct },
                { title: 'Revision', value: (r) => r.revision_no },
                { title: 'Status', value: (r) => r.status },
              ]}
            />
            <Button variant="secondary" onClick={() => setPeriodOpen(true)}>
              New period
            </Button>
            {periodId && <ImportCsv kind="budgets" extra={{ periodId }} />}
            <Button onClick={createBudget}>
              <Icon name="plus" size="sm" /> Create budget
            </Button>
          </div>
        }
      />

      {loading && <Skeleton lines={5} />}

      {!loading && data && (
        <div style={{ display: 'grid', gap: 16 }}>
          {data.periods.length > 0 && (
            <div style={{ maxWidth: 320 }}>
              <SelectField
                label="Active Budget Period"
                value={periodId}
                onChange={(e) => {
                  setPeriodId(e.target.value);
                  void load(e.target.value);
                }}
              >
                {data.periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.status})
                  </option>
                ))}
              </SelectField>
            </div>
          )}

          {tab === 'summary' && (
            <>
              <div className="stats">
                <Stat
                  icon="calculator"
                  label="Total Budget"
                  value={formatNaira(data.totals.budgetAmountKobo)}
                />
                <Stat
                  icon="arrow-down-right"
                  label="Posted Spend"
                  value={formatNaira(data.totals.actualAmountKobo)}
                />
                <Stat
                  icon="calculator"
                  label="Remaining Variance"
                  value={formatNaira(data.totals.varianceKobo)}
                />
                <Stat
                  icon="calculator"
                  label="Utilization"
                  value={`${data.totals.utilizationPct}%`}
                  chip="gold"
                />
              </div>

              {data.revisions.length > 0 && (
                <Card title="Recent Budget Revisions">
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Budget Line</th>
                          <th>Rev</th>
                          <th className="num">Previous</th>
                          <th className="num">Revised</th>
                          <th>Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.revisions.map((r) => (
                          <tr key={r.id}>
                            <td>{r.category_label}</td>
                            <td>v{r.revision_no}</td>
                            <td className="num num-col">{formatNaira(r.previous_amount_kobo)}</td>
                            <td className="num num-col">{formatNaira(r.new_amount_kobo)}</td>
                            <td>{r.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
            </>
          )}

          {(tab === 'summary' || tab === 'budgets') && (
            <Card title="Department Allocations vs Actuals">
              {data.budgets.length === 0 ? (
                <>
                  <EmptyState title="No budget lines in this period">
                    Create a budget to allocate money to a department and ledger account.
                  </EmptyState>
                  <div style={{ display: 'flex', justifyContent: 'center', marginBlockStart: 12 }}>
                    <Button onClick={createBudget}>
                      <Icon name="plus" size="sm" /> Create budget
                    </Button>
                  </div>
                </>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Department</th>
                        <th>Account &amp; Category</th>
                        <th className="num">Budget</th>
                        <th className="num">Actuals</th>
                        <th className="num">Variance</th>
                        <th className="num">Used %</th>
                        <th>Status</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {data.budgets.map((b) => (
                        <tr key={b.id}>
                          <td>
                            <strong>{b.department_name}</strong>
                          </td>
                          <td>
                            <div>{b.category_label}</div>
                            <div className="small muted">
                              {b.account_code} · {b.account_name}
                            </div>
                          </td>
                          <td className="num num-col">{formatNaira(b.budget_amount_kobo)}</td>
                          <td className="num num-col">{formatNaira(b.actual_amount_kobo)}</td>
                          <td className="num num-col">{formatNaira(b.variance_kobo)}</td>
                          <td className="num">{b.utilization_pct}%</td>
                          <td>
                            <StatusBadge status={b.status} />
                            <span className="small muted" style={{ marginInlineStart: 6 }}>
                              rev {b.revision_no}
                            </span>
                          </td>
                          <td>
                            <div className="actions">
                              {b.status === 'draft' && (
                                <Button
                                  small
                                  disabled={busy}
                                  onClick={() => void approveBudget(b.id)}
                                >
                                  Approve
                                </Button>
                              )}
                              <Button
                                small
                                variant="secondary"
                                onClick={() => {
                                  setReviseTarget(b);
                                  setRevAmt((BigInt(b.budget_amount_kobo) / 100n).toString());
                                  setRevReason('');
                                }}
                              >
                                Revise
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}

          {tab === 'periods' && (
            <Card title="Budget Periods">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Start Date</th>
                      <th>End Date</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.periods.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <strong>{p.name}</strong>
                        </td>
                        <td>{p.start_date}</td>
                        <td>{p.end_date}</td>
                        <td>
                          <Badge tone={p.status === 'open' ? 'success' : 'neutral'}>
                            {p.status}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      <Modal
        open={periodOpen}
        onClose={() => {
          setPeriodOpen(false);
          setBudgetAfterPeriod(false);
        }}
        title={
          budgetAfterPeriod ? 'Create budget: first, the period it covers' : 'Create budget period'
        }
      >
        <form onSubmit={submitPeriod} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Period name"
            required
            placeholder="e.g. FY 2026 Budget"
            value={pName}
            onChange={(e) => setPName(e.target.value)}
          />
          <div className="form-row">
            <TextField
              label="Start date"
              type="date"
              required
              value={pStart}
              onChange={(e) => setPStart(e.target.value)}
            />
            <TextField
              label="End date"
              type="date"
              required
              value={pEnd}
              onChange={(e) => setPEnd(e.target.value)}
            />
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setPeriodOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save period
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={budgetOpen} onClose={() => setBudgetOpen(false)} title="Add department budget">
        <form onSubmit={submitBudget} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Department"
            required
            value={bDept}
            onChange={(e) => setBDept(e.target.value)}
          >
            {(data?.departments ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Ledger Account"
            required
            value={bAcc}
            onChange={(e) => setBAcc(e.target.value)}
          >
            {(data?.accounts ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} — {a.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Budget category / line title"
            required
            placeholder="e.g. Marketing Campaigns"
            value={bLabel}
            onChange={(e) => setBLabel(e.target.value)}
          />
          <MoneyField
            label="Budget Allocation"
            required
            value={bAmt}
            onChange={(e) => setBAmt(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setBudgetOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save budget line
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(reviseTarget)}
        onClose={() => setReviseTarget(null)}
        title={`Revise budget · ${reviseTarget?.category_label ?? ''}`}
      >
        <form onSubmit={submitRevise} style={{ display: 'grid', gap: 12 }}>
          <MoneyField
            label="New Budget Amount"
            required
            value={revAmt}
            onChange={(e) => setRevAmt(e.target.value)}
          />
          <TextField
            label="Reason for revision"
            required
            value={revReason}
            onChange={(e) => setRevReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setReviseTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save revision
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
