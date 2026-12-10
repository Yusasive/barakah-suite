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
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { ExpiryAlert } from '@/components/expiry-alert';
import { SetupChecklist } from '@/components/setup-checklist';
import { useApi } from '@/lib/queries';
import { lagosToday, monthStart, showDate } from '@/lib/invoice-form';
import { useSession } from '@/lib/session';
import type { Ageing, InvoiceRow } from '@/lib/types';
import { FoundationDashboard } from '@/components/foundation/dashboard';

const greeting = (): 'morning' | 'afternoon' | 'evening' => {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: 'numeric',
      hour12: false,
      timeZone: 'Africa/Lagos',
    }).format(new Date()),
  );
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
};

const BUCKETS = [
  { key: 'current', cls: 'b0' },
  { key: 'd1_30', cls: 'b1' },
  { key: 'd31_60', cls: 'b2' },
  { key: 'd61_90', cls: 'b3' },
  { key: 'over_90', cls: 'b4' },
] as const;

function AgeingCard({ totals }: { totals: Ageing['totals'] }) {
  const t = useTranslations('dashboard.ageing');
  const parts = BUCKETS.map((b) => ({ ...b, kobo: BigInt(totals[b.key]) }));
  const sum = parts.reduce((a, b) => a + (b.kobo > 0n ? b.kobo : 0n), 0n);
  if (sum === 0n) return null;
  const late = parts.slice(1).reduce((a, b) => a + b.kobo, 0n);
  return (
    <Card className="ageing">
      <div className="card-head">
        <h2>{t('title')}</h2>
        <Link className="link small" href="/accounting/reports">
          {t('fullReport')}
        </Link>
      </div>
      <div className="ageing-bar" role="img" aria-label={t('byAge')}>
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
            <span className="muted">{t(b.key)}</span>
            <strong className="money">{formatNaira(b.kobo.toString())}</strong>
          </li>
        ))}
      </ul>
      {late > 0n && (
        <p className="small muted">{t('late', { amount: formatNaira(late.toString()) })}</p>
      )}
    </Card>
  );
}

const TRIAL_DAYS = 14;

function TrialBanner({ daysLeft, canChoose }: { daysLeft: number; canChoose: boolean }) {
  const t = useTranslations('dashboard.trial');
  const used = Math.min(100, Math.max(0, ((TRIAL_DAYS - daysLeft) / TRIAL_DAYS) * 100));
  const ending = daysLeft <= 3;
  return (
    <section className={`trial${ending ? ' ending' : ''}`} aria-label={t('label')}>
      <span className="trial-icon" aria-hidden="true">
        <Icon name={ending ? 'clock' : 'sparkles'} />
      </span>
      <div className="trial-body">
        <p className="trial-title">{t('title', { count: daysLeft })}</p>
        <p className="trial-sub">{t('sub')}</p>
        <div
          className="trial-meter"
          role="progressbar"
          aria-label={t('used')}
          aria-valuemin={0}
          aria-valuemax={TRIAL_DAYS}
          aria-valuenow={TRIAL_DAYS - daysLeft}
        >
          <span style={{ inlineSize: `${used}%` }} />
        </div>
      </div>
      {canChoose && (
        <Link className={buttonClass(ending ? 'primary' : 'secondary')} href="/billing">
          {t('choose')}
        </Link>
      )}
    </section>
  );
}

interface DashboardSummary {
  receivables: { totals: Ageing['totals'] } | null;
  payables: { totals: Ageing['totals'] } | null;
  profit: { netProfit: string } | null;
  cash: { total: string } | null;
  overdueCount: number | null;
  recentInvoices: InvoiceRow[] | null;
  crmSummary: { overdueActivities: number; openLeads: number } | null;
  lowStockCount: number | null;
  pendingLeaveCount: number | null;
  maintenanceDueCount: number | null;
  overBudgetProjectsCount: number | null;
  topSellers: {
    from: string;
    to: string;
    people: Array<{
      rank: number;
      salesPersonId: string;
      name: string;
      invoices: number;
      sales: string;
      collected: string;
      share: number;
    }>;
    unassignedSales: string;
  } | null;
}

export default function DashboardPage() {
  const { hasModule } = useSession();
  // NGOs, foundations and Islamic charities on the Zakah & Waqf plan get their own dashboard
  return hasModule('foundation') ? <CharityDashboard /> : <BusinessDashboard />;
}

function CharityDashboard() {
  const { state, can } = useSession();
  const t = useTranslations('dashboard');
  if (state.status !== 'ready') return null;
  const sub = state.access?.subscription;
  return (
    <FoundationDashboard
      name={state.me.name.split(' ')[0] ?? ''}
      org={state.access?.company.name ?? t('yourOrganisation')}
      banner={
        sub?.status === 'trialing' &&
        sub.daysLeft !== null && (
          <TrialBanner daysLeft={sub.daysLeft} canChoose={can('billing:subscription:create')} />
        )
      }
    />
  );
}

function BusinessDashboard() {
  const { state, can, hasModule } = useSession();
  const t = useTranslations('dashboard');
  const today = lagosToday();
  const reports = can('reports:report:read') && can('accounting:invoice:read');
  const banks = can('accounting:bank_reconciliation:read');
  const invoices = can('accounting:invoice:read');
  const crm = hasModule('crm') && can('crm:lead:read');
  const invMod = hasModule('inventory') && can('inventory:item:read');
  const hrMod = hasModule('hr') && can('hr:leave:read');
  const faMod = hasModule('assets') && can('assets:asset:read');
  const prjMod = hasModule('projects') && can('projects:project:read');
  const summary = useApi<DashboardSummary>('/dashboard/summary', {
    from: monthStart(today),
    to: today,
  });
  const d = summary.data;
  if (state.status !== 'ready') return null;
  const name = state.me.name.split(' ')[0];
  const sub = state.access?.subscription;

  return (
    <>
      <PageHead
        title={t('welcome', { name: name ?? '' })}
        sub={t('standing', {
          greeting: t(greeting()),
          company: state.access?.company.name ?? t('yourBusiness'),
          date: showDate(today),
        })}
        actions={
          can('accounting:invoice:create') && (
            <Link className={buttonClass('primary')} href="/accounting/invoices/new">
              {t('newInvoice')}
            </Link>
          )
        }
      />
      {sub?.status === 'trialing' && sub.daysLeft !== null && (
        <TrialBanner daysLeft={sub.daysLeft} canChoose={can('billing:subscription:create')} />
      )}
      <QuickActions can={can} hasModule={hasModule} />
      <SetupChecklist />
      <ExpiryAlert from="/dashboard" />
      <div className="stats">
        {reports && (
          <Link className="stat-link" href="/accounting/reports?r=receivables-ageing">
            <Stat
              label={t('stats.receivables')}
              icon="file-text"
              chip="gold"
              value={d?.receivables ? <Money kobo={d.receivables.totals.net} /> : '…'}
              hint={t('stats.receivablesHint')}
            />
          </Link>
        )}
        {reports && (
          <Link className="stat-link" href="/accounting/reports?r=payables-ageing">
            <Stat
              label={t('stats.payables')}
              icon="file-text"
              chip="red"
              value={d?.payables ? <Money kobo={d.payables.totals.net} /> : '…'}
              hint={t('stats.payablesHint')}
            />
          </Link>
        )}
        {banks && (
          <Link className="stat-link" href="/banking/accounts">
            <Stat
              label={t('stats.cash')}
              icon="wallet"
              value={d?.cash ? <Money kobo={d.cash.total} /> : '…'}
              hint={t('stats.cashHint')}
            />
          </Link>
        )}
        {reports && (
          <Link className="stat-link" href="/accounting/reports">
            <Stat
              label={
                d?.profit && BigInt(d.profit.netProfit) < 0n ? t('stats.loss') : t('stats.profit')
              }
              icon="trending-up"
              value={d?.profit ? <Money kobo={d.profit.netProfit} /> : '…'}
              hint={t('stats.monthSoFar', { date: showDate(today) })}
            />
          </Link>
        )}
        {invoices && (
          <Link className="stat-link" href="/accounting/invoices?status=overdue">
            <Stat
              label={t('stats.overdue')}
              icon="triangle-alert"
              chip="red"
              value={
                d?.overdueCount !== undefined && d.overdueCount !== null ? d.overdueCount : '…'
              }
              tone={d?.overdueCount && d.overdueCount > 0 ? 'danger' : undefined}
              hint={d?.overdueCount === 0 ? t('stats.overdueNone') : t('stats.overdueHint')}
            />
          </Link>
        )}
        {crm && d?.crmSummary && d.crmSummary.overdueActivities > 0 && (
          <Link className="stat-link" href="/crm/activities">
            <Stat
              label={t('stats.crm')}
              icon="clock"
              chip="red"
              tone="danger"
              value={d.crmSummary.overdueActivities}
              hint={t('stats.crmHint')}
            />
          </Link>
        )}
        {invMod &&
          d?.lowStockCount !== undefined &&
          d.lowStockCount !== null &&
          d.lowStockCount > 0 && (
            <Link className="stat-link" href="/inventory">
              <Stat
                label={t('stats.lowStock')}
                icon="package"
                chip="gold"
                tone="danger"
                value={d.lowStockCount}
                hint={t('stats.lowStockHint')}
              />
            </Link>
          )}
        {hrMod &&
          d?.pendingLeaveCount !== undefined &&
          d.pendingLeaveCount !== null &&
          d.pendingLeaveCount > 0 && (
            <Link className="stat-link" href="/hr/leave">
              <Stat
                label={t('stats.leave')}
                icon="calendar"
                chip="gold"
                value={d.pendingLeaveCount}
                hint={t('stats.leaveHint')}
              />
            </Link>
          )}
        {faMod &&
          d?.maintenanceDueCount !== undefined &&
          d.maintenanceDueCount !== null &&
          d.maintenanceDueCount > 0 && (
            <Link className="stat-link" href="/assets">
              <Stat
                label={t('stats.maintenance')}
                icon="wrench"
                chip="gold"
                tone="danger"
                value={d.maintenanceDueCount}
                hint={t('stats.maintenanceHint')}
              />
            </Link>
          )}
        {prjMod &&
          d?.overBudgetProjectsCount !== undefined &&
          d.overBudgetProjectsCount !== null &&
          d.overBudgetProjectsCount > 0 && (
            <Link className="stat-link" href="/projects">
              <Stat
                label={t('stats.overBudget')}
                icon="folder-kanban"
                chip="red"
                tone="danger"
                value={d.overBudgetProjectsCount}
                hint={t('stats.overBudgetHint')}
              />
            </Link>
          )}
      </div>
      {reports && d?.receivables && <AgeingCard totals={d.receivables.totals} />}
      {reports && d?.topSellers && <TopSellers t={d.topSellers} />}
      {invoices && (
        <Card>
          <div className="card-head">
            <h2>{t('recent.title')}</h2>
            <Link className="link small" href="/accounting/invoices">
              {t('recent.viewAll')}
            </Link>
          </div>
          {summary.isPending ? (
            <Skeleton />
          ) : summary.isError ? (
            <Alert tone="danger">{summary.error.message}</Alert>
          ) : (d?.recentInvoices ?? []).length === 0 ? (
            <EmptyState
              title={t('recent.none')}
              action={
                can('accounting:invoice:create') ? (
                  <Link className={buttonClass('primary')} href="/accounting/invoices/new">
                    {t('recent.first')}
                  </Link>
                ) : undefined
              }
            >
              {t('recent.noneText')}
            </EmptyState>
          ) : (
            <div
              className="table-wrap stack"
              tabIndex={0}
              role="region"
              aria-label={t('recent.title')}
            >
              <table className="table">
                <caption className="visually-hidden">{t('recent.title')}</caption>
                <thead>
                  <tr>
                    <th>{t('recent.number')}</th>
                    <th>{t('recent.customer')}</th>
                    <th>{t('recent.due')}</th>
                    <th>{t('recent.status')}</th>
                    <th className="num-col">{t('recent.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(d?.recentInvoices ?? []).map((i) => (
                    <tr key={i.id}>
                      <td>
                        <Link className="link" href={`/accounting/invoices/${i.id}`}>
                          {i.number ?? t('recent.draft')}
                        </Link>
                      </td>
                      <td>
                        <Link className="link" href={`/accounting/customers/${i.contact.id}`}>
                          {i.contact.name}
                        </Link>
                      </td>
                      <td className={i.status === 'overdue' ? 'due-late' : undefined}>
                        {showDate(i.dueDate)}
                      </td>
                      <td>
                        <StatusBadge status={i.status === 'submitted' ? 'approved' : i.status} />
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

function QuickActions({
  can,
  hasModule,
}: {
  can: (p: string) => boolean;
  hasModule: (m: string) => boolean;
}) {
  const t = useTranslations('dashboard.quick');
  const items = [
    hasModule('accounting') &&
      can('accounting:quick_sale:create') && {
        href: '/accounting/quick-sale',
        label: t('quickSale'),
        icon: 'shopping-cart',
      },
    hasModule('accounting') &&
      can('accounting:payment:create') && {
        href: '/accounting/receipts/new',
        label: t('receipt'),
        icon: 'hand-coins',
      },
    hasModule('accounting') &&
      can('accounting:expense:create') && {
        href: '/accounting/expenses/new',
        label: t('expense'),
        icon: 'receipt',
      },
    hasModule('accounting') &&
      can('accounting:bill:create') && {
        href: '/accounting/bills/new',
        label: t('bill'),
        icon: 'file-text',
      },
    hasModule('inventory') &&
      can('inventory:stock_entry:create') && {
        href: '/inventory/entries/new',
        label: t('stock'),
        icon: 'package',
      },
    hasModule('payroll') &&
      can('payroll:run:read') && {
        href: '/payroll',
        label: t('payroll'),
        icon: 'wallet',
      },
  ].filter(Boolean) as Array<{ href: string; label: string; icon: string }>;

  if (items.length === 0) return null;
  return (
    <nav className="quick-actions" aria-label={t('label')}>
      {items.map((it) => (
        <Link key={it.href} href={it.href} className="quick-action">
          <Icon name={it.icon} size="sm" />
          <span>{it.label}</span>
        </Link>
      ))}
    </nav>
  );
}

function TopSellers({ t: top }: { t: NonNullable<DashboardSummary['topSellers']> }) {
  const t = useTranslations('dashboard.sellers');
  const tf = useTranslations('dashboard.ageing');
  const lead = top.people[0];
  return (
    <Card>
      <div className="card-head">
        <h2>{t('title')}</h2>
        <Link className="link small" href="/accounting/reports?r=sales-by-person">
          {tf('fullReport')}
        </Link>
      </div>
      {top.people.length === 0 ? (
        <p className="muted">{t('none')}</p>
      ) : (
        <ol className="leaderboard">
          {top.people.map((p) => (
            <li key={p.salesPersonId} className={p.rank === 1 ? 'leader' : undefined}>
              <span className="leader-rank" aria-label={t('rank', { rank: p.rank })}>
                {p.rank === 1 ? <Icon name="trending-up" size="sm" /> : p.rank}
              </span>
              <span className="leader-name">
                <strong>{p.name}</strong>
                <span className="muted small">
                  {t('invoices', { count: p.invoices, amount: formatNaira(p.collected) })}
                </span>
              </span>
              <span className="bar" aria-hidden="true">
                <span
                  style={{
                    inlineSize: `${lead && BigInt(lead.sales) > 0n ? Number((BigInt(p.sales) * 100n) / BigInt(lead.sales)) : 0}%`,
                  }}
                />
              </span>
              <span className="leader-amount">
                <Money kobo={p.sales} />
                <span className="muted small"> {p.share}%</span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {BigInt(top.unassignedSales) > 0n && (
        <p className="muted small">
          {t('unassigned', { amount: formatNaira(top.unassignedSales) })}
        </p>
      )}
    </Card>
  );
}
