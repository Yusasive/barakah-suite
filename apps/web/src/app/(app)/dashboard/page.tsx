'use client';
import {
  Alert,
  buttonClass,
  Card,
  EmptyState,
  Icon,
  Money,
  PageHead,
  Skeleton,
  Stat,
  StatusBadge,
  formatNaira,
} from '@barakah/ui';
import Link from 'next/link';
import { SetupChecklist } from '@/components/setup-checklist';
import { useApi } from '@/lib/queries';
import { lagosToday, monthStart, showDate } from '@/lib/invoice-form';
import { useSession } from '@/lib/session';
import type { Ageing, CashAndBank, InvoiceRow, ProfitAndLoss } from '@/lib/types';

const greeting = (): string => {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: 'numeric',
      hour12: false,
      timeZone: 'Africa/Lagos',
    }).format(new Date()),
  );
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

const BUCKETS = [
  { key: 'current', label: 'Not yet due', cls: 'b0' },
  { key: 'd1_30', label: '1 to 30 days late', cls: 'b1' },
  { key: 'd31_60', label: '31 to 60 days late', cls: 'b2' },
  { key: 'd61_90', label: '61 to 90 days late', cls: 'b3' },
  { key: 'over_90', label: 'Over 90 days late', cls: 'b4' },
] as const;

/** Where the money owed to you sits, by how late it is. */
function AgeingCard({ totals }: { totals: Ageing['totals'] }) {
  const parts = BUCKETS.map((b) => ({ ...b, kobo: BigInt(totals[b.key]) }));
  const sum = parts.reduce((a, b) => a + (b.kobo > 0n ? b.kobo : 0n), 0n);
  if (sum === 0n) return null;
  const late = parts.slice(1).reduce((a, b) => a + b.kobo, 0n);
  return (
    <Card className="ageing">
      <div className="card-head">
        <h2>Who owes you, and how late</h2>
        <Link className="link small" href="/accounting/reports">
          Full report
        </Link>
      </div>
      <div className="ageing-bar" role="img" aria-label="Receivables by age">
        {parts
          .filter((b) => b.kobo > 0n)
          .map((b) => (
            <span
              key={b.key}
              className={b.cls}
              style={{ flexGrow: Number((b.kobo * 1000n) / sum) || 1 }}
            />
          ))}
      </div>
      <ul className="ageing-legend">
        {parts.map((b) => (
          <li key={b.key}>
            <span className={`dot ${b.cls}`} aria-hidden="true" />
            <span className="muted">{b.label}</span>
            <strong className="money">{formatNaira(b.kobo.toString())}</strong>
          </li>
        ))}
      </ul>
      {late > 0n && (
        <p className="small muted">
          {formatNaira(late.toString())} is past its due date. A reminder to those customers is the
          quickest way to bring it in.
        </p>
      )}
    </Card>
  );
}

const TRIAL_DAYS = 14;

/** The free trial, shown as time remaining with a way to pick a plan. */
function TrialBanner({ daysLeft, canChoose }: { daysLeft: number; canChoose: boolean }) {
  const used = Math.min(100, Math.max(0, ((TRIAL_DAYS - daysLeft) / TRIAL_DAYS) * 100));
  const ending = daysLeft <= 3;
  return (
    <section className={`trial${ending ? ' ending' : ''}`} aria-label="Free trial">
      <span className="trial-icon" aria-hidden="true">
        <Icon name={ending ? 'clock' : 'sparkles'} />
      </span>
      <div className="trial-body">
        <p className="trial-title">
          You are on a free trial with {daysLeft} day{daysLeft === 1 ? '' : 's'} left.
        </p>
        <p className="trial-sub">Everything is available; nothing is charged.</p>
        <div
          className="trial-meter"
          role="progressbar"
          aria-label="Trial used"
          aria-valuemin={0}
          aria-valuemax={TRIAL_DAYS}
          aria-valuenow={TRIAL_DAYS - daysLeft}
        >
          <span style={{ inlineSize: `${used}%` }} />
        </div>
      </div>
      {canChoose && (
        <Link className={buttonClass(ending ? 'primary' : 'secondary')} href="/billing">
          Choose a plan
        </Link>
      )}
    </section>
  );
}

/** Real figures from the books, shown only to people allowed to see them. */
export default function DashboardPage() {
  const { state, can, hasModule } = useSession();
  const today = lagosToday();
  const reports = can('reports:report:read') && can('accounting:invoice:read');
  const banks = can('accounting:bank_reconciliation:read');
  const invoices = can('accounting:invoice:read');
  const crm = hasModule('crm') && can('crm:lead:read');
  const invMod = hasModule('inventory') && can('inventory:item:read');
  const hrMod = hasModule('hr') && can('hr:leave:read');
  const faMod = hasModule('assets') && can('assets:asset:read');
  const prjMod = hasModule('projects') && can('projects:project:read');
  const receivables = useApi<Ageing>('/accounting/reports/receivables-ageing', undefined, {
    enabled: reports,
  });
  const payables = useApi<Ageing>('/accounting/reports/payables-ageing', undefined, {
    enabled: reports,
  });
  const profit = useApi<ProfitAndLoss>(
    '/accounting/reports/profit-and-loss',
    { from: monthStart(today), to: today },
    { enabled: reports },
  );
  const cash = useApi<CashAndBank>('/accounting/cash-and-bank', undefined, { enabled: banks });
  const overdue = useApi<{ invoices: InvoiceRow[] }>(
    '/accounting/invoices',
    { status: 'overdue', limit: 200 },
    { enabled: invoices },
  );
  const recent = useApi<{ invoices: InvoiceRow[] }>(
    '/accounting/invoices',
    { limit: 5 },
    { enabled: invoices },
  );
  const crmSummary = useApi<{ overdueActivities: number; openLeads: number }>(
    '/crm/summary',
    undefined,
    { enabled: crm },
  );
  const lowStock = useApi<{ items: Array<{ id: string }> }>(
    '/inventory/reports/low-stock',
    undefined,
    { enabled: invMod },
  );
  const pendingLeave = useApi<{ requests: Array<{ id: string }> }>(
    '/hr/leave-requests',
    { status: 'pending' },
    { enabled: hrMod },
  );
  const maintDue = useApi<{ count: number }>('/assets/maintenance-due', undefined, {
    enabled: faMod,
  });
  const projectsQ = useApi<{ projects: Array<{ id: string; overBudget: boolean }> }>(
    '/projects',
    { status: 'active' },
    { enabled: prjMod },
  );
  const overBudgetProjects = (projectsQ.data?.projects ?? []).filter((p) => p.overBudget).length;
  if (state.status !== 'ready') return null;
  const name = state.me.name.split(' ')[0];
  const sub = state.access?.subscription;

  return (
    <>
      <PageHead
        title={`Welcome, ${name}`}
        sub={`${greeting()}. Here is where ${state.access?.company.name ?? 'your business'} stands on ${showDate(today)}.`}
        actions={
          can('accounting:invoice:create') && (
            <Link className={buttonClass('primary')} href="/accounting/invoices/new">
              New invoice
            </Link>
          )
        }
      />
      {sub?.status === 'trialing' && sub.daysLeft !== null && (
        <TrialBanner daysLeft={sub.daysLeft} canChoose={can('billing:subscription:create')} />
      )}
      <SetupChecklist />
      <div className="stats">
        {reports && (
          <Link className="stat-link" href="/accounting/reports?r=receivables-ageing">
            <Stat
              label="Owed to you"
              icon="file-text"
              chip="gold"
              value={receivables.data ? <Money kobo={receivables.data.totals.net} /> : '…'}
              hint="Open customer invoices, less credit held"
            />
          </Link>
        )}
        {reports && (
          <Link className="stat-link" href="/accounting/reports?r=payables-ageing">
            <Stat
              label="You owe suppliers"
              icon="file-text"
              chip="red"
              value={payables.data ? <Money kobo={payables.data.totals.net} /> : '…'}
              hint="Unpaid supplier bills, less credit held"
            />
          </Link>
        )}
        {banks && (
          <Link className="stat-link" href="/accounting/banking">
            <Stat
              label="Cash and bank"
              icon="wallet"
              value={cash.data ? <Money kobo={cash.data.total} /> : '…'}
              hint="All cash and bank accounts"
            />
          </Link>
        )}
        {reports && (
          <Link className="stat-link" href="/accounting/reports">
            <Stat
              label={
                profit.data && BigInt(profit.data.netProfit) < 0n
                  ? 'Loss this month'
                  : 'Profit this month'
              }
              icon="trending-up"
              value={profit.data ? <Money kobo={profit.data.netProfit} /> : '…'}
              hint={`1 to ${showDate(today)}`}
            />
          </Link>
        )}
        {invoices && (
          <Link className="stat-link" href="/accounting/invoices?status=overdue">
            <Stat
              label="Overdue invoices"
              icon="triangle-alert"
              chip="red"
              value={overdue.data ? overdue.data.invoices.length : '…'}
              tone={overdue.data && overdue.data.invoices.length > 0 ? 'danger' : undefined}
              hint={
                overdue.data && overdue.data.invoices.length === 0
                  ? 'Nothing is late. Well done.'
                  : 'Past their due date'
              }
            />
          </Link>
        )}
        {crm && crmSummary.data && crmSummary.data.overdueActivities > 0 && (
          <Link className="stat-link" href="/crm/activities">
            <Stat
              label="Overdue CRM tasks"
              icon="clock"
              chip="red"
              tone="danger"
              value={crmSummary.data.overdueActivities}
              hint="Calls, meetings & follow-ups past due"
            />
          </Link>
        )}
        {invMod && lowStock.data && lowStock.data.items.length > 0 && (
          <Link className="stat-link" href="/inventory">
            <Stat
              label="Low-stock items"
              icon="package"
              chip="gold"
              tone="danger"
              value={lowStock.data.items.length}
              hint="At or below reorder level"
            />
          </Link>
        )}
        {hrMod && pendingLeave.data && pendingLeave.data.requests.length > 0 && (
          <Link className="stat-link" href="/hr/leave">
            <Stat
              label="Pending leave requests"
              icon="calendar"
              chip="gold"
              value={pendingLeave.data.requests.length}
              hint="Awaiting HR approval"
            />
          </Link>
        )}
        {faMod && maintDue.data && maintDue.data.count > 0 && (
          <Link className="stat-link" href="/assets">
            <Stat
              label="Asset maintenance due"
              icon="wrench"
              chip="gold"
              tone="danger"
              value={maintDue.data.count}
              hint="Due within 14 days or overdue"
            />
          </Link>
        )}
        {prjMod && overBudgetProjects > 0 && (
          <Link className="stat-link" href="/projects">
            <Stat
              label="Over-budget projects"
              icon="folder-kanban"
              chip="red"
              tone="danger"
              value={overBudgetProjects}
              hint="Active projects exceeding budget"
            />
          </Link>
        )}
      </div>
      {reports && receivables.data && <AgeingCard totals={receivables.data.totals} />}
      {invoices && (
        <Card>
          <div className="card-head">
            <h2>Recent invoices</h2>
            <Link className="link small" href="/accounting/invoices">
              View all
            </Link>
          </div>
          {recent.isPending ? (
            <Skeleton />
          ) : recent.isError ? (
            <Alert tone="danger">{recent.error.message}</Alert>
          ) : recent.data.invoices.length === 0 ? (
            <EmptyState
              title="No invoices yet"
              action={
                can('accounting:invoice:create') ? (
                  <Link className={buttonClass('primary')} href="/accounting/invoices/new">
                    Create your first invoice
                  </Link>
                ) : undefined
              }
            >
              Invoices you create appear here, with what is owed on each.
            </EmptyState>
          ) : (
            <div
              className="table-wrap stack"
              tabIndex={0}
              role="region"
              aria-label="Recent invoices"
            >
              <table className="table">
                <caption className="visually-hidden">Recent invoices</caption>
                <thead>
                  <tr>
                    <th>Number</th>
                    <th>Customer</th>
                    <th>Due</th>
                    <th>Status</th>
                    <th className="num-col">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.data.invoices.map((i) => (
                    <tr key={i.id}>
                      <td>
                        <Link className="link" href={`/accounting/invoices/${i.id}`}>
                          {i.number ?? 'Draft'}
                        </Link>
                      </td>
                      <td>{i.contact.name}</td>
                      <td className={i.status === 'overdue' ? 'due-late' : undefined}>
                        {showDate(i.dueDate)}
                      </td>
                      <td>
                        <StatusBadge status={i.status} />
                      </td>
                      <td className="num-col">
                        <Money kobo={i.total} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
