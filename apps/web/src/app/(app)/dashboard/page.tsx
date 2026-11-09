'use client';
import {
  Alert,
  buttonClass,
  Card,
  EmptyState,
  Money,
  PageHead,
  Skeleton,
  Stat,
  StatusBadge,
} from '@barakah/ui';
import Link from 'next/link';
import { useApi } from '@/lib/queries';
import { lagosToday, monthStart, showDate } from '@/lib/invoice-form';
import { useSession } from '@/lib/session';
import type { Ageing, CashAndBank, InvoiceRow, ProfitAndLoss } from '@/lib/types';

/** Real figures from the books, shown only to people allowed to see them. */
export default function DashboardPage() {
  const { state, can } = useSession();
  const today = lagosToday();
  const reports = can('reports:report:read') && can('accounting:invoice:read');
  const banks = can('accounting:bank_reconciliation:read');
  const invoices = can('accounting:invoice:read');
  const receivables = useApi<Ageing>('/accounting/reports/receivables-ageing', undefined, {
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
  if (state.status !== 'ready') return null;
  const name = state.me.name.split(' ')[0];
  const sub = state.access?.subscription;

  return (
    <>
      <PageHead
        title={`Welcome, ${name}`}
        sub={state.access?.company.name}
        actions={
          can('accounting:invoice:create') && (
            <Link className={buttonClass('primary')} href="/accounting/invoices/new">
              New invoice
            </Link>
          )
        }
      />
      {sub?.status === 'trialing' && (
        <Alert tone="info">
          You are on a free trial with {sub.daysLeft} day{sub.daysLeft === 1 ? '' : 's'} left.
          Everything is available; nothing is charged.
        </Alert>
      )}
      <div className="stats">
        {reports && (
          <Stat
            label="Owed to you"
            icon="file-text"
            chip="gold"
            value={receivables.data ? <Money kobo={receivables.data.totals.net} /> : '…'}
            hint="Open customer invoices, less credit held"
          />
        )}
        {banks && (
          <Stat
            label="Cash and bank"
            icon="wallet"
            value={cash.data ? <Money kobo={cash.data.total} /> : '…'}
            hint="All cash and bank accounts"
          />
        )}
        {reports && (
          <Stat
            label="Profit this month"
            icon="trending-up"
            value={profit.data ? <Money kobo={profit.data.netProfit} /> : '…'}
            hint={`1 to ${showDate(today)}`}
          />
        )}
        {invoices && (
          <Stat
            label="Overdue invoices"
            icon="triangle-alert"
            chip="red"
            value={overdue.data ? overdue.data.invoices.length : '…'}
            tone={overdue.data && overdue.data.invoices.length > 0 ? 'danger' : undefined}
            hint="Past their due date"
          />
        )}
      </div>
      {invoices && (
        <Card title="Recent invoices">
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
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Recent invoices">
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
                      <td>{showDate(i.dueDate)}</td>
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
