'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  RowActions,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { CompanySelect } from '@/components/company-select';
import { SectionTabs } from '@/components/console';
import { act, ApiError, download, get } from '@/lib/api';

type Dept =
  | 'sales'
  | 'implementation'
  | 'customer_service'
  | 'finance'
  | 'compliance'
  | 'operations'
  | 'executive';

/** an average time in hours as people say it: under an hour in minutes ("12 min"), otherwise "3.5h" */
function showHours(h: number | string | null | undefined): string {
  if (h === null || h === undefined || h === '') return '—';
  const n = Number(h);
  if (!Number.isFinite(n)) return '—';
  return n < 1 ? `${Math.max(1, Math.round(n * 60))} min` : `${Number(n.toFixed(1))}h`;
}

/** A department for display. Older staff records can come back without one, so never assume a string. */
function deptLabel(d: Dept | null | undefined): string {
  return d ? d.replace(/_/g, ' ') : 'no department';
}

interface StaffOption {
  id: string;
  name: string;
  email: string;
  role: string;
  department: Dept;
  sales_code: string | null;
  commission_bps: number;
}

interface SalesRow {
  rank: number;
  staffId: string;
  name: string;
  email: string;
  salesCode: string | null;
  commissionBps: number;
  totalCustomers: number;
  freeTrialCustomers: number;
  payingCustomers: number;
  conversionRatePct: number;
  totalRevenueKobo: string;
  salesTargetKobo: string;
  targetAchievedPct: number;
  commissionEarnedKobo: string;
  commissionPaidKobo: string;
  commissionOutstandingKobo: string;
}

interface SalesHistoryRow {
  id: string;
  staff_id: string;
  staff_name: string;
  tenant_id: string;
  company_name: string;
  gross_amount_kobo: string;
  commission_bps: number;
  commission_amount_kobo: string;
  status: string;
  paid_reference: string | null;
  created_at: string;
}

interface ImplRow {
  staffId: string;
  name: string;
  email: string;
  customersAssigned: number;
  customersOnboarded: number;
  pendingImplementations: number;
  sessionsConducted: number;
  avgCompletionDays: number | null;
  onboardingTarget: number;
  targetAchievedPct: number;
}

interface CsRow {
  staffId: string;
  name: string;
  email: string;
  customersAssigned: number;
  ticketsHandled: number;
  ticketsResolved: number;
  ticketsOutstanding: number;
  avgResponseHours: number | null;
  avgResolutionHours: number | null;
  avgSatisfaction: number | null;
  retentionRatePct: number;
  ticketsTarget: number;
  slaHoursTarget: number;
}

interface AnalyticsResponse {
  period: { from: string; to: string; year: number; month: number };
  staffList: StaffOption[];
  summary: {
    salesRevenueKobo: string;
    salesCustomersAcquired: number;
    salesCommissionEarnedKobo: string;
    implementationsCompleted: number;
    implementationsPending: number;
    ticketsResolved: number;
    ticketsOutstanding: number;
  };
  salesTeam: SalesRow[];
  salesHistory: SalesHistoryRow[];
  implementationTeam: ImplRow[];
  customerServiceTeam: CsRow[];
}

export default function StaffPerformancePage() {
  const toast = useToast();
  const [tab, setTab] = useState<'sales' | 'implementation' | 'support' | 'config'>('sales');
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Filters
  const now = new Date();
  const [fDept, setFDept] = useState('');
  const [fStaff, setFStaff] = useState('');
  const [fFrom, setFFrom] = useState(
    `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`,
  );
  const [fTo, setFTo] = useState(now.toISOString().slice(0, 10));

  // Staff config modal
  const [cfgTarget, setCfgTarget] = useState<StaffOption | null>(null);
  const [cfgDept, setCfgDept] = useState<Dept>('sales');
  const [cfgCode, setCfgCode] = useState('');
  const [cfgBps, setCfgBps] = useState('500');

  // KPI target modal
  const [kpiTarget, setKpiTarget] = useState<StaffOption | null>(null);
  const [kSalesNaira, setKSalesNaira] = useState('1000000');
  const [kCustomers, setKCustomers] = useState('10');
  const [kOnboard, setKOnboard] = useState('10');
  const [kTickets, setKTickets] = useState('50');
  const [kSla, setKSla] = useState('24');
  // the team the target is for; saving a target for this month moves the person into it
  const [kDept, setKDept] = useState<Dept>('operations');

  // Implementation log modal
  const [implOpen, setImplOpen] = useState(false);
  const [iTenantId, setITenantId] = useState('');
  const [iStaffId, setIStaffId] = useState('');
  const [iStatus, setIStatus] = useState<'pending' | 'in_progress' | 'completed' | 'on_hold'>(
    'in_progress',
  );
  const [iSessions, setISessions] = useState('1');
  const [iNotes, setINotes] = useState('');

  // Mark commission paid modal
  const [payTarget, setPayTarget] = useState<SalesHistoryRow | null>(null);
  const [payRef, setPayRef] = useState('');

  const buildQs = useCallback(() => {
    const qs = new URLSearchParams();
    if (fDept) qs.set('department', fDept);
    if (fStaff) qs.set('staffId', fStaff);
    if (fFrom) qs.set('from', fFrom);
    if (fTo) qs.set('to', fTo);
    return qs.toString() ? `?${qs.toString()}` : '';
  }, [fDept, fStaff, fFrom, fTo]);

  const load = useCallback(async () => {
    try {
      const res = await get<AnalyticsResponse>(`/admin/staff-performance${buildQs()}`);
      setData(res);
      if (!iStaffId && res.staffList[0]) setIStaffId(res.staffList[0].id);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Your role cannot view Staff Performance Analytics.'
          : (e as Error).message,
      );
    }
  }, [buildQs, iStaffId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onExport(kind: 'xlsx' | 'pdf') {
    try {
      await download(
        `/admin/staff-performance/export.${kind}${buildQs()}`,
        `staff-performance.${kind}`,
      );
      toast(`Exported ${kind.toUpperCase()} report`, 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    }
  }

  async function onSaveConfig(e: FormEvent) {
    e.preventDefault();
    if (!cfgTarget) return;
    setBusy(true);
    try {
      await act('PATCH', `/admin/staff-performance/staff/${cfgTarget.id}`, {
        department: cfgDept,
        salesCode: cfgCode.trim() || null,
        commissionBps: Number(cfgBps || 0),
      });
      toast('Staff department & commission config saved', 'success');
      setCfgTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onSaveTarget(e: FormEvent) {
    e.preventDefault();
    if (!kpiTarget || !data) return;
    setBusy(true);
    try {
      const kobo = parseNairaToKobo(kSalesNaira || '0') ?? 0n;
      await act('POST', '/admin/staff-performance/targets', {
        staffId: kpiTarget.id,
        periodYear: data.period.year,
        periodMonth: data.period.month,
        department: kDept,
        salesTargetKobo: kobo.toString(),
        customersTarget: Number(kCustomers || 0),
        onboardingTarget: Number(kOnboard || 0),
        ticketsTarget: Number(kTickets || 0),
        slaHoursTarget: Number(kSla || 24),
      });
      const moved = kpiTarget.department !== kDept;
      toast(
        moved
          ? `Target saved. ${kpiTarget.name} is now in the ${deptLabel(kDept)} team.`
          : 'Monthly KPI target saved',
        'success',
      );
      setKpiTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onSaveImpl(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/admin/staff-performance/implementations', {
        tenantId: iTenantId.trim(),
        staffId: iStaffId,
        status: iStatus,
        sessionsConducted: Number(iSessions || 0),
        notes: iNotes.trim() || undefined,
      });
      toast('Implementation progress recorded', 'success');
      setImplOpen(false);
      setITenantId('');
      setINotes('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onPayComm(e: FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    setBusy(true);
    try {
      await act('POST', `/admin/staff-performance/commissions/${payTarget.id}/pay`, {
        paidReference: payRef.trim(),
      });
      toast('Sales commission marked paid', 'success');
      setPayTarget(null);
      setPayRef('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Staff Performance Analytics"
        sub="Monitor Sales, Implementation, and Customer Service staff against KPI targets, track commissions from eligible subscription payments, and export reports."
        actions={
          <div className="actions">
            <Button variant="secondary" onClick={() => setImplOpen(true)}>
              Log implementation
            </Button>
            <Button variant="secondary" onClick={() => void onExport('xlsx')}>
              Export Excel
            </Button>
            <Button onClick={() => void onExport('pdf')}>Export PDF</Button>
          </div>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <details className="card kpi-guide">
        <summary>
          <strong>How staff performance works</strong>
        </summary>
        <ol>
          <li>
            <strong>Role and team are two different things.</strong> The role (Settings, Staff &amp;
            roles) decides what someone may do in the console. The team (Sales, Implementation,
            Customer Service and so on) decides which table below they are measured in. New staff
            start in Operations.
          </li>
          <li>
            <strong>Put someone in a team</strong> in the Staff Config &amp; KPI Targets tab: choose{' '}
            <em>Set team and KPI target</em> on their row. Saving a target for this month moves them
            into that team.
          </li>
          <li>
            <strong>Sales</strong> counts businesses that signed up with the person&rsquo;s sales
            code, and pays commission on their subscription payments at the person&rsquo;s rate.
          </li>
          <li>
            <strong>Implementation</strong> counts the onboarding work logged with{' '}
            <em>Log implementation</em>.
          </li>
          <li>
            <strong>Customer Service</strong> counts support tickets. A ticket is theirs when it is
            assigned to them, or when they answer or resolve it (an unassigned ticket becomes
            theirs). Resolved tickets count in the period they were resolved; outstanding means the
            open tickets they hold now. Response time runs from when the ticket was opened to their
            first reply the customer sees. Customers and Retention count the companies they look
            after (set on the Companies page); CSAT is the average rating businesses give their
            resolved tickets.
          </li>
          <li>The dates at the top choose the period. Targets are set month by month.</li>
        </ol>
      </details>

      <Card>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: 10,
          }}
        >
          <SelectField label="Department" value={fDept} onChange={(e) => setFDept(e.target.value)}>
            <option value="">All departments</option>
            <option value="sales">Sales</option>
            <option value="implementation">Implementation</option>
            <option value="customer_service">Customer Service</option>
            <option value="finance">Finance</option>
            <option value="compliance">Compliance</option>
            <option value="operations">Operations</option>
          </SelectField>
          <SelectField
            label="Staff Member"
            value={fStaff}
            onChange={(e) => setFStaff(e.target.value)}
          >
            <option value="">All staff</option>
            {(data?.staffList ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({deptLabel(s.department)})
              </option>
            ))}
          </SelectField>
          <TextField
            label="From date"
            type="date"
            value={fFrom}
            onChange={(e) => setFFrom(e.target.value)}
          />
          <TextField
            label="To date"
            type="date"
            value={fTo}
            onChange={(e) => setFTo(e.target.value)}
          />
        </div>
      </Card>

      {data && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
            gap: 12,
            margin: '16px 0',
          }}
        >
          <Card>
            <div className="small muted">Sales Revenue</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>
              {formatNaira(data.summary.salesRevenueKobo)}
            </div>
            <div className="small muted">{data.summary.salesCustomersAcquired} customers</div>
          </Card>
          <Card>
            <div className="small muted">Sales Commissions</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>
              {formatNaira(data.summary.salesCommissionEarnedKobo)}
            </div>
          </Card>
          <Card>
            <div className="small muted">Implementations</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>
              {data.summary.implementationsCompleted} done
            </div>
            <div className="small muted">{data.summary.implementationsPending} pending</div>
          </Card>
          <Card>
            <div className="small muted">Support Tickets</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>
              {data.summary.ticketsResolved} resolved
            </div>
            <div className="small muted">{data.summary.ticketsOutstanding} outstanding</div>
          </Card>
        </div>
      )}

      <SectionTabs
        label="Staff performance departments"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'sales', label: 'Sales Team & Leaderboard', icon: 'trending-up' },
          { key: 'implementation', label: 'Implementation Team', icon: 'check-check' },
          { key: 'support', label: 'Customer Service Team', icon: 'life-buoy' },
          { key: 'config', label: 'Staff Config & KPI Targets', icon: 'settings' },
        ]}
      />

      {!data ? (
        <Skeleton lines={6} />
      ) : (
        <>
          {tab === 'sales' && (
            <div style={{ display: 'grid', gap: 16 }}>
              <Card title="Sales Performance Leaderboard">
                {data.salesTeam.length === 0 ? (
                  <EmptyState icon="trending-up" title="No sales team members configured yet">
                    Assign staff to the Sales department in the Staff Config &amp; KPI Targets tab.
                  </EmptyState>
                ) : (
                  <div className="table-wrap stack">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Rank</th>
                          <th>Salesperson</th>
                          <th className="num-col">Customers (Trial / Paying)</th>
                          <th className="num-col">Conv. %</th>
                          <th className="num-col">Revenue / Target</th>
                          <th className="num-col">Comm. Earned</th>
                          <th className="num-col">Paid / Outstanding</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.salesTeam.map((r) => (
                          <tr key={r.staffId}>
                            <td className="num">
                              <strong>#{r.rank}</strong>
                            </td>
                            <td>
                              <strong>{r.name}</strong>
                              <div className="small muted">
                                {r.salesCode ? <code>{r.salesCode}</code> : 'No code'} ·{' '}
                                {(r.commissionBps / 100).toFixed(1)}%
                              </div>
                            </td>
                            <td className="num num-col">
                              <strong>{r.totalCustomers}</strong> ({r.freeTrialCustomers} /{' '}
                              {r.payingCustomers})
                            </td>
                            <td className="num num-col">{r.conversionRatePct}%</td>
                            <td className="num num-col">
                              <strong>{formatNaira(r.totalRevenueKobo)}</strong>
                              <div className="small muted">
                                Target: {formatNaira(r.salesTargetKobo)} ({r.targetAchievedPct}%)
                              </div>
                            </td>
                            <td className="num num-col">{formatNaira(r.commissionEarnedKobo)}</td>
                            <td className="num num-col">
                              <div>Paid: {formatNaira(r.commissionPaidKobo)}</div>
                              <div className="small muted">
                                Due: {formatNaira(r.commissionOutstandingKobo)}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <Card title="Customer Acquisition & Commission History">
                {data.salesHistory.length === 0 ? (
                  <EmptyState icon="coins" title="No sales commissions accrued in this period" />
                ) : (
                  <div className="table-wrap stack">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Salesperson</th>
                          <th>Company</th>
                          <th className="num-col">Payment</th>
                          <th className="num-col">Commission</th>
                          <th>Status</th>
                          <th className="num-col">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.salesHistory.map((h) => (
                          <tr key={h.id}>
                            <td className="small">{h.created_at.slice(0, 10)}</td>
                            <td>{h.staff_name}</td>
                            <td>
                              <Link className="link" href={`/companies/${h.tenant_id}`}>
                                <strong>{h.company_name}</strong>
                              </Link>
                            </td>
                            <td className="num num-col">{formatNaira(h.gross_amount_kobo)}</td>
                            <td className="num num-col">
                              {formatNaira(h.commission_amount_kobo)} (
                              {(h.commission_bps / 100).toFixed(1)}%)
                            </td>
                            <td>
                              <StatusBadge status={h.status} />
                            </td>
                            <td className="num-col">
                              <RowActions
                                title={h.company_name}
                                sub={h.staff_name}
                                actions={[
                                  {
                                    label: 'Mark paid',
                                    hidden: h.status !== 'earned',
                                    onSelect: () => {
                                      setPayTarget(h);
                                      setPayRef('');
                                    },
                                  },
                                ]}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}

          {tab === 'implementation' && (
            <Card title="Implementation Team Analytics">
              {data.implementationTeam.length === 0 ? (
                <EmptyState icon="check-check" title="No implementation records in this period" />
              ) : (
                <div className="table-wrap stack">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Staff</th>
                        <th className="num-col">Assigned</th>
                        <th className="num-col">Onboarded</th>
                        <th className="num-col">Pending</th>
                        <th className="num-col">Sessions</th>
                        <th className="num-col">Avg Days</th>
                        <th className="num-col">Target %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.implementationTeam.map((r) => (
                        <tr key={r.staffId}>
                          <td>
                            <strong>{r.name}</strong>
                            <div className="small muted">{r.email}</div>
                          </td>
                          <td className="num num-col">{r.customersAssigned}</td>
                          <td className="num num-col">{r.customersOnboarded}</td>
                          <td className="num num-col">{r.pendingImplementations}</td>
                          <td className="num num-col">{r.sessionsConducted}</td>
                          <td className="num num-col">
                            {r.avgCompletionDays !== null ? `${r.avgCompletionDays}d` : '—'}
                          </td>
                          <td className="num num-col">
                            {r.onboardingTarget > 0
                              ? `${r.targetAchievedPct}% (${r.onboardingTarget})`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}

          {tab === 'support' && (
            <Card title="Customer Service Team Analytics">
              <p className="small muted" style={{ marginBlockStart: 0 }}>
                <strong>Customers</strong> and <strong>Retention</strong> count the companies each
                person looks after. Give someone companies on the{' '}
                <Link className="link" href="/companies">
                  Companies
                </Link>{' '}
                page: open a company and choose them under <em>Who looks after this business</em>,
                or tick several companies and use <em>Give to someone</em>. <strong>CSAT</strong> is
                the average of the 1 to 5 ratings businesses give their resolved tickets.
              </p>
              {data.customerServiceTeam.length === 0 ? (
                <EmptyState icon="life-buoy" title="No customer service records in this period" />
              ) : (
                <div className="table-wrap stack">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Staff</th>
                        <th className="num-col">Customers</th>
                        <th className="num-col">Tickets</th>
                        <th className="num-col">Avg Response</th>
                        <th className="num-col">Avg Resolution</th>
                        <th className="num-col">CSAT</th>
                        <th className="num-col">Retention</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.customerServiceTeam.map((r) => (
                        <tr key={r.staffId}>
                          <td>
                            <strong>{r.name}</strong>
                            <div className="small muted">{r.email}</div>
                          </td>
                          <td className="num num-col">
                            {/* the companies they look after: open that list to see or change them */}
                            <Link className="link" href={`/companies?assignee=${r.staffId}`}>
                              {r.customersAssigned}
                            </Link>
                          </td>
                          <td className="num num-col">
                            <strong>{r.ticketsResolved} resolved</strong> · {r.ticketsOutstanding}{' '}
                            open
                            <div className="small muted">{r.ticketsHandled} handled</div>
                          </td>
                          <td className="num num-col">{showHours(r.avgResponseHours)}</td>
                          <td className="num num-col">{showHours(r.avgResolutionHours)}</td>
                          <td className="num num-col">
                            {r.avgSatisfaction !== null ? `${r.avgSatisfaction}/5` : '—'}
                          </td>
                          <td className="num num-col">{r.retentionRatePct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}

          {tab === 'config' && (
            <Card title="Staff Departments, Commission Rates & Monthly KPI Targets">
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Staff Member</th>
                      <th>Department</th>
                      <th>Sales Code</th>
                      <th className="num-col">Sales Commission</th>
                      <th className="num-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.staffList.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <strong>{s.name}</strong>
                          <div className="small muted">{s.email}</div>
                        </td>
                        <td>
                          <Badge tone="neutral">{deptLabel(s.department)}</Badge>
                        </td>
                        <td>{s.sales_code ? <code>{s.sales_code}</code> : '—'}</td>
                        <td className="num num-col">{(s.commission_bps / 100).toFixed(2)}%</td>
                        <td className="num-col">
                          <RowActions
                            title={s.name}
                            sub={s.email}
                            actions={[
                              {
                                label: 'Team, sales code and commission',
                                onSelect: () => {
                                  setCfgTarget(s);
                                  setCfgDept(s.department ?? 'operations');
                                  setCfgCode(s.sales_code ?? '');
                                  setCfgBps(String(s.commission_bps));
                                },
                              },
                              {
                                label: 'Set team and KPI target',
                                onSelect: () => {
                                  setKpiTarget(s);
                                  setKDept(s.department ?? 'operations');
                                },
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      {/* Staff Config Modal */}
      <Modal
        open={Boolean(cfgTarget)}
        title={`Configure ${cfgTarget?.name ?? ''}`}
        onClose={() => setCfgTarget(null)}
      >
        <form onSubmit={onSaveConfig} className="stack-form">
          <SelectField
            label="Department"
            value={cfgDept}
            onChange={(e) => setCfgDept(e.target.value as Dept)}
          >
            <option value="sales">Sales</option>
            <option value="implementation">Implementation</option>
            <option value="customer_service">Customer Service</option>
            <option value="finance">Finance</option>
            <option value="compliance">Compliance</option>
            <option value="operations">Operations</option>
            <option value="executive">Executive</option>
          </SelectField>
          <TextField
            label="Salesperson attribution code (optional)"
            value={cfgCode}
            onChange={(e) => setCfgCode(e.target.value)}
            placeholder="SALES-AMINA"
          />
          <TextField
            label="Sales commission rate (bps, 500 = 5%)"
            value={cfgBps}
            onChange={(e) => setCfgBps(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setCfgTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save config
            </Button>
          </div>
        </form>
      </Modal>

      {/* KPI Target Modal */}
      <Modal
        open={Boolean(kpiTarget)}
        title={`Team and target for ${data ? `${data.period.year}-${String(data.period.month).padStart(2, '0')}` : 'this month'} · ${kpiTarget?.name ?? ''}`}
        onClose={() => setKpiTarget(null)}
      >
        <form onSubmit={onSaveTarget} className="stack-form">
          <SelectField
            label="Team"
            value={kDept}
            onChange={(e) => setKDept(e.target.value as Dept)}
            hint="The team they are measured in. Their role on the Settings page is separate: it decides what they may do."
          >
            <option value="sales">Sales</option>
            <option value="implementation">Implementation</option>
            <option value="customer_service">Customer Service</option>
            <option value="finance">Finance</option>
            <option value="compliance">Compliance</option>
            <option value="operations">Operations</option>
            <option value="executive">Executive</option>
          </SelectField>
          {kpiTarget && kpiTarget.department !== kDept && (
            <Alert tone="info">
              Saving moves {kpiTarget.name} from {deptLabel(kpiTarget.department)} to{' '}
              {deptLabel(kDept)}.
            </Alert>
          )}
          {kDept === 'sales' && (
            <>
              <MoneyField
                label="Sales revenue target (₦)"
                value={kSalesNaira}
                onChange={(e) => setKSalesNaira(e.target.value)}
              />
              <TextField
                label="New customers target"
                value={kCustomers}
                onChange={(e) => setKCustomers(e.target.value)}
              />
            </>
          )}
          {kDept === 'implementation' && (
            <TextField
              label="Customers onboarded target"
              value={kOnboard}
              onChange={(e) => setKOnboard(e.target.value)}
            />
          )}
          {kDept === 'customer_service' && (
            <>
              <TextField
                label="Tickets resolved target"
                value={kTickets}
                onChange={(e) => setKTickets(e.target.value)}
              />
              <TextField
                label="Resolve within (hours)"
                value={kSla}
                onChange={(e) => setKSla(e.target.value)}
              />
            </>
          )}
          {!['sales', 'implementation', 'customer_service'].includes(kDept) && (
            <p className="small muted" style={{ margin: 0 }}>
              Only Sales, Implementation and Customer Service have KPI figures on this page. Saving
              records the team only.
            </p>
          )}
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setKpiTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save KPI target
            </Button>
          </div>
        </form>
      </Modal>

      {/* Log Implementation Modal */}
      <Modal
        open={implOpen}
        title="Log Implementation Assignment / Session"
        onClose={() => setImplOpen(false)}
      >
        <form onSubmit={onSaveImpl} className="stack-form">
          <CompanySelect label="Company" value={iTenantId} onChange={setITenantId} required />
          <SelectField
            label="Implementation staff"
            value={iStaffId}
            onChange={(e) => setIStaffId(e.target.value)}
          >
            {(data?.staffList ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({deptLabel(s.department)})
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Implementation status"
            value={iStatus}
            onChange={(e) =>
              setIStatus(e.target.value as 'pending' | 'in_progress' | 'completed' | 'on_hold')
            }
          >
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="on_hold">On Hold</option>
          </SelectField>
          <TextField
            label="Training & implementation sessions conducted"
            type="number"
            min={0}
            value={iSessions}
            onChange={(e) => setISessions(e.target.value)}
          />
          <TextField label="Notes" value={iNotes} onChange={(e) => setINotes(e.target.value)} />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setImplOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save implementation
            </Button>
          </div>
        </form>
      </Modal>

      {/* Mark Commission Paid Modal */}
      <Modal
        open={Boolean(payTarget)}
        title={`Mark Commission Paid · ${payTarget?.staff_name ?? ''}`}
        onClose={() => setPayTarget(null)}
      >
        <form onSubmit={onPayComm} className="stack-form">
          <TextField
            label="Payment / bank reference"
            value={payRef}
            onChange={(e) => setPayRef(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setPayTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Confirm paid
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
