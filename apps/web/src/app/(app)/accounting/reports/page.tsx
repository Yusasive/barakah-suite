'use client';
import { Alert, Button, Card, PageHead, SelectField, Skeleton, TextField } from '@barakah/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import {
  Ageing,
  BalanceSheet,
  CashFlow,
  GeneralLedger,
  ProfitAndLoss,
  SalesAnalytics,
  SalesByPerson,
  TrialBalance,
  VatSummary,
} from '@/components/report-views';
import { SectionSelect } from '@/components/list-kit';
import { apiFile, saveFile } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

type Kind = 'range' | 'asof';
const REPORTS: Array<{ key: string; label: string; path: string; kind: Kind; blurb: string }> = [
  {
    key: 'profit-and-loss',
    label: 'Profit and loss',
    path: '/accounting/reports/profit-and-loss',
    kind: 'range',
    blurb: 'What you earned and spent in a period.',
  },
  {
    key: 'cash-flow',
    label: 'Cash flow',
    path: '/accounting/reports/cash-flow',
    kind: 'range',
    blurb: 'Where your cash came from and where it went: operating, investing and financing.',
  },
  {
    key: 'general-ledger',
    label: 'General ledger',
    path: '/accounting/reports/general-ledger',
    kind: 'range',
    blurb: 'Every entry in your books, account by account, with a running balance.',
  },
  {
    key: 'sales-analytics',
    label: 'Sales analytics',
    path: '/accounting/reports/sales-analytics',
    kind: 'range',
    blurb: 'Total sales, best and worst sellers, and profit after cost, for a period.',
  },
  {
    key: 'sales-by-person',
    label: 'Sales by sales person',
    path: '/accounting/reports/sales-by-person',
    kind: 'range',
    blurb: 'What each sales person sold and collected in a period, and what is still owed.',
  },
  {
    key: 'balance-sheet',
    label: 'Balance sheet',
    path: '/accounting/reports/balance-sheet',
    kind: 'asof',
    blurb: 'What you own and owe on a date.',
  },
  {
    key: 'trial-balance',
    label: 'Trial balance',
    path: '/accounting/reports/trial-balance',
    kind: 'asof',
    blurb: 'Every account’s balance; debits equal credits.',
  },
  {
    key: 'vat-summary',
    label: 'VAT summary',
    path: '/accounting/reports/vat-summary',
    kind: 'range',
    blurb: 'VAT charged, VAT paid, and what is due.',
  },
  {
    key: 'receivables-ageing',
    label: 'Receivables ageing',
    path: '/accounting/reports/receivables-ageing',
    kind: 'asof',
    blurb: 'Who owes you, and for how long.',
  },
  {
    key: 'payables-ageing',
    label: 'Payables ageing',
    path: '/accounting/reports/payables-ageing',
    kind: 'asof',
    blurb: 'Whom you owe, and for how long.',
  },
];

function Reports() {
  const { can } = useSession();
  const pick = useSearchParams().get('r') ?? 'profit-and-loss';
  const rep = REPORTS.find((r) => r.key === pick) ?? REPORTS[0]!;
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [asOf, setAsOf] = useState('');
  // The profit and loss can be read on the other basis for comparison. Blank follows the company's setting.
  const [basis, setBasis] = useState('');
  // the general ledger is every account, or the one chosen
  const [ledgerAccount, setLedgerAccount] = useState('');
  const ledgerAccounts = useApi<{ accounts: Array<{ id: string; code: string; name: string }> }>(
    '/accounting/reports/ledger-accounts',
    undefined,
    { enabled: can('reports:report:read') && pick === 'general-ledger' },
  );
  const path =
    rep.key === 'general-ledger' && ledgerAccount ? `${rep.path}/${ledgerAccount}` : rep.path;
  const query =
    rep.kind === 'range'
      ? { from, to, ...(rep.key === 'profit-and-loss' && basis ? { basis } : {}) }
      : { asOf };
  const q = useApi<Record<string, any>>(path, query, { enabled: can('reports:report:read') });
  const exp = useSubmit();
  /** This report as it is now, for "Back" on any document opened from it. */
  const here = `/accounting/reports?r=${rep.key}`;

  if (!can('reports:report:read'))
    return <Alert tone="warning">You do not have permission to see reports. Ask the owner.</Alert>;
  const download = (format: 'xlsx' | 'pdf') =>
    void exp.run(async () => {
      const f = await apiFile(path, { query: { ...query, format } });
      saveFile(f.blob, f.fileName);
    });

  return (
    <>
      <PageHead
        title="Reports"
        sub="Every figure comes straight from the books. Export any report to Excel or PDF."
      />
      <nav className="subnav report-nav" aria-label="Reports">
        <SectionSelect
          label="Report"
          current={`/accounting/reports?r=${rep.key}`}
          groups={[
            {
              items: REPORTS.map((r) => ({
                href: `/accounting/reports?r=${r.key}`,
                label: r.label,
              })),
            },
          ]}
        />
        <div className="subnav-items">
          {REPORTS.map((r) => (
            <Link
              key={r.key}
              className="subnav-item"
              href={`/accounting/reports?r=${r.key}`}
              aria-current={r.key === rep.key ? 'page' : undefined}
            >
              {r.label}
            </Link>
          ))}
        </div>
      </nav>
      <Card>
        <p className="report-blurb">{rep.blurb}</p>
        <div className="toolbar">
          {rep.kind === 'range' ? (
            <>
              <TextField
                label="From"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                hint="Blank: start of your financial year."
              />
              <TextField
                label="To"
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                hint={`Blank: today (${lagosToday()}).`}
              />
            </>
          ) : (
            <TextField
              label="As at"
              type="date"
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
              hint="Blank: today."
            />
          )}
          {rep.key === 'general-ledger' && (
            <SelectField
              label="Account"
              value={ledgerAccount}
              onChange={(e) => setLedgerAccount(e.target.value)}
            >
              <option value="">All accounts</option>
              {ledgerAccounts.data?.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                </option>
              ))}
            </SelectField>
          )}
          {rep.key === 'profit-and-loss' && (
            <SelectField label="Basis" value={basis} onChange={(e) => setBasis(e.target.value)}>
              <option value="">Company setting</option>
              <option value="accrual">Accrual basis</option>
              <option value="cash">Cash basis</option>
            </SelectField>
          )}
          {can('reports:report:export') && (
            <div className="toolbar-end">
              <Button
                allowReadOnly
                variant="secondary"
                loading={exp.pending}
                onClick={() => download('xlsx')}
              >
                Export Excel
              </Button>
              <Button
                allowReadOnly
                variant="secondary"
                loading={exp.pending}
                onClick={() => download('pdf')}
              >
                Export PDF
              </Button>
            </div>
          )}
        </div>
        {exp.message && <Alert tone="danger">{exp.message}</Alert>}
        {q.isPending ? (
          <Skeleton lines={6} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : (
          <>
            <p className="muted small">
              {rep.kind === 'range' ? `${q.data.from} to ${q.data.to}` : `As at ${q.data.asOf}`}
            </p>
            {rep.key === 'profit-and-loss' && <ProfitAndLoss d={q.data} />}
            {rep.key === 'cash-flow' && <CashFlow d={q.data} />}
            {rep.key === 'general-ledger' && <GeneralLedger d={q.data} from={here} />}
            {rep.key === 'sales-by-person' && <SalesByPerson d={q.data} from={here} />}
            {rep.key === 'sales-analytics' && <SalesAnalytics d={q.data} />}
            {rep.key === 'balance-sheet' && <BalanceSheet d={q.data} />}
            {rep.key === 'trial-balance' && <TrialBalance d={q.data} />}
            {rep.key === 'vat-summary' && <VatSummary d={q.data} />}
            {rep.key === 'receivables-ageing' && <Ageing d={q.data} who="Customer" from={here} />}
            {rep.key === 'payables-ageing' && <Ageing d={q.data} who="Supplier" from={here} />}
          </>
        )}
      </Card>
    </>
  );
}

export default function ReportsPage() {
  return (
    <Suspense>
      <Reports />
    </Suspense>
  );
}
