'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { act, ApiError, download, get, qs } from '@/lib/api';

interface SettlementRow {
  settlementId: string;
  tenantId: string;
  companyName: string;
  invoiceNumber: string | null;
  billingPeriod: string | null;
  kind: string | null;
  planKey: string;
  planVersion: number;
  amountPaidKobo: string;
  partnerAmountKobo: string;
  netAmountKobo: string;
  referralCode: string | null;
  paidAt: string;
  provider: string | null;
  method: string | null;
  integrityOk: boolean;
}

interface SettlementReport {
  period: { year: number; month: number };
  batch: {
    id: string;
    status: string;
    notes: string | null;
    approvedAt: string | null;
    approvedBy: string | null;
  } | null;
  totals: {
    paymentCount: number;
    grossAmountKobo: string;
    partnerAmountKobo: string;
    netAmountKobo: string;
    anomaliesCount: number;
  };
  anomalies: Array<{ settlementId: string; invoiceNumber: string | null; reason: string }>;
  rows: SettlementRow[];
}

interface CompanyFinance {
  readOnly: boolean;
  company: { id: string; name: string; status: string };
  subscription: {
    status: string;
    billing_period: string;
    plan_key: string;
    plan_name: string;
    version: number;
  } | null;
  billingTotals: {
    invoice_count: number;
    paid_invoice_count: number;
    total_paid_kobo: string;
    partner_share_kobo: string;
  };
  recentInvoices: Array<{
    id: string;
    number: string;
    kind: string;
    status: string;
    total: string;
    due_at: string;
    paid_at: string | null;
  }>;
  financingSummary: {
    active_count: number;
    total_repayable_kobo: string;
  };
}

export default function AdminFinancePage() {
  const toast = useToast();
  const now = new Date();
  const [year, setYear] = useState(String(now.getUTCFullYear()));
  const [month, setMonth] = useState(String(now.getUTCMonth() + 1));
  const [report, setReport] = useState<SettlementReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Read-only company finance inspector
  const [lookupId, setLookupId] = useState('');
  const [companyFin, setCompanyFin] = useState<CompanyFinance | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await get<SettlementReport>(`/admin/finance/settlements${qs({ year, month })}`);
      setReport(res);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Your role cannot view finance and settlement figures.'
          : (e as Error).message,
      );
    }
  }, [year, month]);

  useEffect(() => {
    void load();
  }, [load]);

  async function approveMonth() {
    setBusy(true);
    try {
      await act('POST', '/admin/finance/settlements/approve', {
        year: Number(year),
        month: Number(month),
      });
      toast(`Settlement ${year}-${month.padStart(2, '0')} locked`, 'success');
      await load();
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function inspectCompany(e: FormEvent) {
    e.preventDefault();
    if (!lookupId.trim()) return;
    setBusy(true);
    try {
      const res = await get<CompanyFinance>(
        `/admin/finance/company/${encodeURIComponent(lookupId.trim())}`,
      );
      setCompanyFin(res);
      toast('Read-only finance inspection logged', 'info');
    } catch (err) {
      toast((err as Error).message, 'danger');
      setCompanyFin(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Finance & Partner Settlement"
        sub="Monthly subscription revenue, partner revenue shares frozen at payment time, price-integrity verification, and read-only company billing inspection."
        actions={
          <div className="actions">
            <SelectField label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i + 1} value={String(i + 1)}>
                  {new Date(Date.UTC(2026, i, 1)).toLocaleString('en-US', { month: 'long' })}
                </option>
              ))}
            </SelectField>
            <SelectField label="Year" value={year} onChange={(e) => setYear(e.target.value)}>
              {[2025, 2026, 2027].map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </SelectField>
            <Button
              variant="secondary"
              onClick={() =>
                download(
                  `/admin/finance/settlements/export.csv${qs({ year, month })}`,
                  `settlement-${year}-${month.padStart(2, '0')}.csv`,
                )
              }
            >
              Export CSV
            </Button>
            {report && !report.batch && (
              <Button loading={busy} onClick={approveMonth}>
                Approve &amp; lock month
              </Button>
            )}
          </div>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {!report && !error && <Skeleton lines={6} />}

      {report && (
        <div style={{ display: 'grid', gap: 16 }}>
          {report.batch && (
            <Alert tone="success">
              Settlement batch locked ({report.batch.status}) by{' '}
              {report.batch.approvedBy ?? 'Staff'} on {report.batch.approvedAt?.slice(0, 10)}.
            </Alert>
          )}

          {report.anomalies.length > 0 && (
            <Alert tone="warning">
              <strong>{report.anomalies.length} price-integrity notice(s)</strong> detected in this
              period:{' '}
              {report.anomalies
                .map((a) => `${a.invoiceNumber ?? a.settlementId}: ${a.reason}`)
                .join(' · ')}
            </Alert>
          )}

          <div className="metrics">
            <Stat label="Payments settled" value={String(report.totals.paymentCount)} />
            <Stat label="Gross revenue" value={formatNaira(report.totals.grossAmountKobo)} />
            <Stat label="Partner share owed" value={formatNaira(report.totals.partnerAmountKobo)} />
            <Stat label="Platform net" value={formatNaira(report.totals.netAmountKobo)} />
          </div>

          <Card title="Settlement Ledger">
            {report.rows.length === 0 ? (
              <EmptyState icon="landmark" title="No settlements recorded in this period" />
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>Invoice &amp; Plan</th>
                      <th className="num-col">Paid</th>
                      <th className="num-col">Partner Share</th>
                      <th className="num-col">Net</th>
                      <th>Referral</th>
                      <th>Integrity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((r) => (
                      <tr key={r.settlementId}>
                        <td>
                          <strong>{r.companyName}</strong>
                          <div className="small muted">{r.paidAt.slice(0, 10)}</div>
                        </td>
                        <td>
                          <div>{r.invoiceNumber ?? 'Direct'}</div>
                          <div className="small muted">
                            {r.planKey} v{r.planVersion} ({r.billingPeriod ?? '—'})
                          </div>
                        </td>
                        <td className="num num-col">{formatNaira(r.amountPaidKobo)}</td>
                        <td className="num num-col">{formatNaira(r.partnerAmountKobo)}</td>
                        <td className="num num-col">{formatNaira(r.netAmountKobo)}</td>
                        <td>{r.referralCode ?? '—'}</td>
                        <td>
                          {r.integrityOk ? (
                            <Badge tone="success">Verified</Badge>
                          ) : (
                            <Badge tone="warning">Check</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Read-Only Company Finance Inspector">
            <p className="small muted">
              Every inspection is recorded to the immutable platform audit log.
            </p>
            <form
              onSubmit={inspectCompany}
              style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}
            >
              <TextField
                label="Company UUID"
                value={lookupId}
                onChange={(e) => setLookupId(e.target.value)}
                placeholder="00000000-0000-..."
              />
              <Button type="submit" loading={busy}>
                Inspect finance summary
              </Button>
            </form>

            {companyFin && (
              <div className="stack" style={{ display: 'grid', gap: 12 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <strong>{companyFin.company.name}</strong>
                  <StatusBadge status={companyFin.company.status} />
                  {companyFin.subscription && (
                    <Badge tone="info">
                      {companyFin.subscription.plan_name} v{companyFin.subscription.version} (
                      {companyFin.subscription.status})
                    </Badge>
                  )}
                </div>
                <div className="metrics">
                  <Stat
                    label="Invoices (Paid)"
                    value={`${companyFin.billingTotals.paid_invoice_count} / ${companyFin.billingTotals.invoice_count}`}
                  />
                  <Stat
                    label="Total Subscription Paid"
                    value={formatNaira(companyFin.billingTotals.total_paid_kobo)}
                  />
                  <Stat
                    label="Partner Share"
                    value={formatNaira(companyFin.billingTotals.partner_share_kobo)}
                  />
                  <Stat
                    label="Active Financing"
                    value={`${companyFin.financingSummary.active_count} (${formatNaira(companyFin.financingSummary.total_repayable_kobo)})`}
                  />
                </div>
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
