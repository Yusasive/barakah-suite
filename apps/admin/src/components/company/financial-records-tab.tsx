'use client';

import { Alert, Badge, Card, EmptyState, formatNaira, Skeleton, StatusBadge } from '@barakah/ui';
import { useEffect, useState } from 'react';
import { ApiError, get } from '@/lib/api';

type FinancialRecordsResponse =
  | {
      consentGranted: false;
      version: string | null;
      grantedAt: string | null;
      revokedAt: string | null;
    }
  | {
      consentGranted: true;
      version: string | null;
      grantedAt: string | null;
      summary: {
        totalAssetsKobo: string;
        totalLiabilitiesKobo: string;
        totalEquityKobo: string;
        totalRevenueKobo: string;
        totalExpensesKobo: string;
        netIncomeKobo: string;
        invoiced_kobo?: string;
        invoice_count?: number;
        billed_kobo?: string;
        bill_count?: number;
        receipts_kobo?: string;
        expenses_kobo?: string;
        customers_count?: number;
        suppliers_count?: number;
        assets?: { asset_count: number; total_cost_kobo: string; total_nbv_kobo: string };
      };
      trialBalance: Array<{
        code: string;
        name: string;
        type: string;
        debit_kobo: string;
        credit_kobo: string;
      }>;
      bankAccounts: Array<{
        id: string;
        name: string;
        bank_name: string | null;
        currency: string;
        is_active: boolean;
        balance_kobo: string;
      }>;
      invoices: Array<{
        id: string;
        number: string | null;
        issue_date: string;
        status: string;
        total: string;
        customer_name: string | null;
      }>;
      bills: Array<{
        id: string;
        number: string | null;
        bill_date: string;
        status: string;
        total: string;
        supplier_name: string | null;
      }>;
      receipts: Array<{
        id: string;
        number: string | null;
        received_date: string;
        method: string;
        amount: string;
        customer_name: string | null;
      }>;
      journals: Array<{
        id: string;
        entry_no: string | null;
        entry_date: string;
        description: string | null;
        source_type: string | null;
        total_debit: string;
      }>;
      payrollRuns: Array<{
        id: string;
        period_year: number;
        period_month: number;
        status: string;
        total_gross_kobo: string;
        total_net_kobo: string;
      }>;
    };

export function FinancialRecordsTab({ companyId }: { companyId: string }) {
  const [data, setData] = useState<FinancialRecordsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    get<FinancialRecordsResponse>(`/admin/companies/${companyId}/financial-records`)
      .then(setData)
      .catch((e: ApiError) => setError(e.message));
  }, [companyId]);

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Skeleton lines={8} />;

  if (!data.consentGranted) {
    return (
      <Card title="Financial Records (Customer-Controlled)">
        <EmptyState icon="lock" title="Financial records are private">
          This business has not accepted the Funding Terms &amp; Conditions data-sharing consent
          {data.revokedAt
            ? ` (consent was revoked on ${new Date(data.revokedAt).toLocaleDateString()})`
            : ''}
          . Financial records become visible here automatically when the customer accepts the Terms
          &amp; Conditions while applying for funding.
        </EmptyState>
      </Card>
    );
  }

  const { summary, bankAccounts, trialBalance, invoices, bills, receipts, journals, payrollRuns } =
    data;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Alert tone="success">
        <strong>Customer Consent Active</strong>
        {data.grantedAt ? ` · Granted ${new Date(data.grantedAt).toLocaleString()}` : ''}
        {data.version ? ` · Terms ${data.version}` : ''} — All views of this business&apos;s
        financial records are recorded in the platform audit log.
      </Alert>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: 12,
        }}
      >
        <Card>
          <div className="small muted">Total Revenue</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(summary.totalRevenueKobo)}
          </div>
        </Card>
        <Card>
          <div className="small muted">Total Expenses</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(summary.totalExpensesKobo)}
          </div>
        </Card>
        <Card>
          <div className="small muted">Net Income</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(summary.netIncomeKobo)}
          </div>
        </Card>
        <Card>
          <div className="small muted">Total Assets</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(summary.totalAssetsKobo)}
          </div>
        </Card>
        <Card>
          <div className="small muted">Total Liabilities</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(summary.totalLiabilitiesKobo)}
          </div>
        </Card>
        <Card>
          <div className="small muted">Invoices / Bills</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: 4 }}>
            {summary.invoice_count ?? 0} / {summary.bill_count ?? 0}
          </div>
          <div className="small muted">Receipts: {formatNaira(summary.receipts_kobo ?? '0')}</div>
        </Card>
      </div>

      <Card title="Cash & Bank Accounts">
        {bankAccounts.length === 0 ? (
          <EmptyState icon="landmark" title="No bank accounts recorded" />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Bank</th>
                  <th>Status</th>
                  <th className="num-col">Ledger Balance</th>
                </tr>
              </thead>
              <tbody>
                {bankAccounts.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <strong>{b.name}</strong>
                    </td>
                    <td>{b.bank_name ?? '—'}</td>
                    <td>
                      <Badge tone={b.is_active ? 'success' : 'neutral'}>
                        {b.is_active ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                    <td className="num num-col">{formatNaira(b.balance_kobo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Trial Balance (Posted Ledger Accounts)">
        {trialBalance.length === 0 ? (
          <EmptyState icon="file-text" title="No posted ledger balances yet" />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Account</th>
                  <th>Type</th>
                  <th className="num-col">Debit</th>
                  <th className="num-col">Credit</th>
                </tr>
              </thead>
              <tbody>
                {trialBalance.map((a) => (
                  <tr key={a.code}>
                    <td>
                      <code>{a.code}</code>
                    </td>
                    <td>{a.name}</td>
                    <td style={{ textTransform: 'capitalize' }}>{a.type}</td>
                    <td className="num num-col">{formatNaira(a.debit_kobo)}</td>
                    <td className="num num-col">{formatNaira(a.credit_kobo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
          gap: 16,
        }}
      >
        <Card title="Recent Sales Invoices">
          {invoices.length === 0 ? (
            <EmptyState icon="file-text" title="No sales invoices" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Customer</th>
                    <th>Status</th>
                    <th className="num-col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((i) => (
                    <tr key={i.id}>
                      <td>
                        <strong>{i.number ?? 'Draft'}</strong>
                        <div className="small muted">{i.issue_date}</div>
                      </td>
                      <td>{i.customer_name ?? '—'}</td>
                      <td>
                        <StatusBadge status={i.status} />
                      </td>
                      <td className="num num-col">{formatNaira(i.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Recent Supplier Bills">
          {bills.length === 0 ? (
            <EmptyState icon="file-text" title="No supplier bills" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Bill</th>
                    <th>Supplier</th>
                    <th>Status</th>
                    <th className="num-col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {bills.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <strong>{b.number ?? 'Draft'}</strong>
                        <div className="small muted">{b.bill_date}</div>
                      </td>
                      <td>{b.supplier_name ?? '—'}</td>
                      <td>
                        <StatusBadge status={b.status} />
                      </td>
                      <td className="num num-col">{formatNaira(b.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
          gap: 16,
        }}
      >
        <Card title="Recent Receipts">
          {receipts.length === 0 ? (
            <EmptyState icon="banknote" title="No receipts recorded" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Receipt</th>
                    <th>Customer</th>
                    <th>Method</th>
                    <th className="num-col">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {receipts.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.number ?? '—'}</strong>
                        <div className="small muted">{r.received_date}</div>
                      </td>
                      <td>{r.customer_name ?? '—'}</td>
                      <td style={{ textTransform: 'capitalize' }}>{r.method.replace('_', ' ')}</td>
                      <td className="num num-col">{formatNaira(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Recent Posted Journals">
          {journals.length === 0 ? (
            <EmptyState icon="file-text" title="No posted journal entries" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Entry</th>
                    <th>Description</th>
                    <th className="num-col">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {journals.map((j) => (
                    <tr key={j.id}>
                      <td>
                        <strong>{j.entry_no ?? '—'}</strong>
                        <div className="small muted">{j.entry_date}</div>
                      </td>
                      <td className="small">{j.description ?? j.source_type ?? '—'}</td>
                      <td className="num num-col">{formatNaira(j.total_debit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {payrollRuns.length > 0 && (
        <Card title="Recent Payroll Runs">
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Status</th>
                  <th className="num-col">Gross</th>
                  <th className="num-col">Net</th>
                </tr>
              </thead>
              <tbody>
                {payrollRuns.map((pr) => (
                  <tr key={pr.id}>
                    <td>
                      <strong>
                        {pr.period_year}-{String(pr.period_month).padStart(2, '0')}
                      </strong>
                    </td>
                    <td>
                      <StatusBadge status={pr.status} />
                    </td>
                    <td className="num num-col">{formatNaira(pr.total_gross_kobo)}</td>
                    <td className="num num-col">{formatNaira(pr.total_net_kobo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
