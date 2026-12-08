'use client';

import {
  Button,
  buttonClass,
  Card,
  Icon,
  Money,
  PageHead,
  Skeleton,
  Stat,
  TextField,
} from '@barakah/ui';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import {
  categoryLabel,
  downloadCsv,
  fundTypeLabel,
  koboToPlain,
  methodLabel,
  today,
} from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

type Row = Record<string, string | number | boolean | null>;
interface ReportData {
  period: { from: string; to: string };
  totals: {
    received_kobo: string;
    donations: number;
    donors: number;
    distributed_kobo: string;
    beneficiaries: number;
  };
  donationsByFund: Row[];
  donationsByMonth: Row[];
  donationsByMethod: Row[];
  topDonors: Row[];
  distributionsByCategory: Row[];
  distributionsByFund: Row[];
  distributionsByProgramme: Row[];
  fundStatement: Row[];
}

interface Col {
  title: string;
  key: string;
  money?: boolean;
  format?: (v: Row[string] | undefined) => string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (v: Row[string] | undefined) => {
  const [y, m] = String(v).split('-');
  return `${MONTHS[Number(m) - 1] ?? m} ${y}`;
};

function ReportTable({
  title,
  sub,
  rows,
  cols,
  file,
}: {
  title: string;
  sub?: string;
  rows: Row[];
  cols: Col[];
  file: string;
}) {
  const cell = (c: Col, r: Row): ReactNode =>
    c.money ? (
      <Money kobo={String(r[c.key] ?? '0')} />
    ) : c.format ? (
      c.format(r[c.key])
    ) : (
      String(r[c.key] ?? '')
    );
  return (
    <Card>
      <div className="card-head">
        <div>
          <h2>{title}</h2>
          {sub && <p className="small muted">{sub}</p>}
        </div>
        <Button
          allowReadOnly
          small
          variant="secondary"
          disabled={!rows.length}
          onClick={() =>
            downloadCsv(
              file,
              cols.map((c) => (c.money ? `${c.title} (NGN)` : c.title)),
              rows.map((r) =>
                cols.map((c) =>
                  c.money
                    ? koboToPlain(String(r[c.key] ?? '0'))
                    : c.format
                      ? c.format(r[c.key])
                      : String(r[c.key] ?? ''),
                ),
              ),
            )
          }
        >
          <Icon name="download" size="sm" /> CSV
        </Button>
      </div>
      {rows.length === 0 ? (
        <p className="small muted">Nothing in this period.</p>
      ) : (
        <div className="table-wrap stack">
          <table className="table">
            <thead>
              <tr>
                {cols.map((c) => (
                  <th
                    key={c.key}
                    className={
                      c.money || typeof rows[0]?.[c.key] === 'number' ? 'num-col' : undefined
                    }
                  >
                    {c.title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {cols.map((c) => (
                    <td
                      key={c.key}
                      className={
                        c.money || typeof r[c.key] === 'number' ? 'num num-col' : undefined
                      }
                    >
                      {cell(c, r)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export default function FoundationReportsPage() {
  const { can } = useSession();
  const t = today();
  const [from, setFrom] = useState(`${t.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(t);
  const q = useApi<ReportData>('/foundation/reports', { from, to });
  const d = q.data;
  const setYear = (y: number) => {
    setFrom(`${y}-01-01`);
    setTo(y === Number(t.slice(0, 4)) ? t : `${y}-12-31`);
  };
  const type = (v: Row[string] | undefined) => fundTypeLabel(String(v));

  return (
    <>
      <PageHead
        title="Reports"
        sub="What came in, where it went, and who it reached. Use these for trustees, donors and regulators."
        actions={
          <>
            {can('reports:report:read') && can('accounting:account:read') && (
              <Link className={buttonClass('secondary')} href="/accounting/reports">
                Financial statements
              </Link>
            )}
            <Button allowReadOnly variant="secondary" onClick={() => window.print()}>
              <Icon name="file-text" size="sm" /> Print
            </Button>
          </>
        }
      />
      <Card>
        <div className="toolbar">
          <TextField
            label="From"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <div className="segmented" role="group" aria-label="Quick periods">
            <button type="button" onClick={() => setYear(Number(t.slice(0, 4)))}>
              This year
            </button>
            <button type="button" onClick={() => setYear(Number(t.slice(0, 4)) - 1)}>
              Last year
            </button>
            <button
              type="button"
              onClick={() => {
                setFrom(`${t.slice(0, 7)}-01`);
                setTo(t);
              }}
            >
              This month
            </button>
          </div>
        </div>
      </Card>
      {q.isLoading && <Skeleton />}
      {q.error && <p className="small muted">{q.error.message}</p>}
      {d && (
        <>
          <div className="stats">
            <Stat
              label="Received"
              icon="hand-coins"
              chip="gold"
              value={<Money kobo={d.totals.received_kobo} />}
              hint={`${d.totals.donations} donations from ${d.totals.donors} named donors`}
            />
            <Stat
              label="Distributed"
              icon="send"
              value={<Money kobo={d.totals.distributed_kobo} />}
              hint="Paid disbursements"
            />
            <Stat
              label="Beneficiaries reached"
              icon="heart-handshake"
              value={d.totals.beneficiaries}
            />
          </div>

          <ReportTable
            title="Fund statement"
            sub="Received and paid out in the period; balance as of today."
            file="fund-statement"
            rows={d.fundStatement}
            cols={[
              { title: 'Code', key: 'code' },
              { title: 'Fund', key: 'fund_name' },
              { title: 'Type', key: 'fund_type', format: type },
              { title: 'Received', key: 'received_kobo', money: true },
              { title: 'Distributed', key: 'distributed_kobo', money: true },
              { title: 'Balance now', key: 'balance_kobo', money: true },
            ]}
          />
          <div className="cols-2">
            <ReportTable
              title="Donations by fund"
              file="donations-by-fund"
              rows={d.donationsByFund}
              cols={[
                { title: 'Fund', key: 'fund_name' },
                { title: 'Type', key: 'fund_type', format: type },
                { title: 'Donations', key: 'donations' },
                { title: 'Amount', key: 'total_kobo', money: true },
              ]}
            />
            <ReportTable
              title="Donations by month"
              file="donations-by-month"
              rows={d.donationsByMonth}
              cols={[
                { title: 'Month', key: 'month', format: monthLabel },
                { title: 'Donations', key: 'donations' },
                { title: 'Amount', key: 'total_kobo', money: true },
              ]}
            />
          </div>
          <div className="cols-2">
            <ReportTable
              title="Zakah and other distributions by category"
              sub="Paid disbursements by beneficiary category (asnaf)."
              file="distributions-by-category"
              rows={d.distributionsByCategory}
              cols={[
                { title: 'Category', key: 'category', format: (v) => categoryLabel(String(v)) },
                { title: 'Beneficiaries', key: 'beneficiaries' },
                { title: 'Payments', key: 'payments' },
                { title: 'Amount', key: 'total_kobo', money: true },
              ]}
            />
            <ReportTable
              title="Distributions by programme"
              file="distributions-by-programme"
              rows={d.distributionsByProgramme}
              cols={[
                { title: 'Programme', key: 'programme' },
                { title: 'Beneficiaries', key: 'beneficiaries' },
                { title: 'Payments', key: 'payments' },
                { title: 'Amount', key: 'total_kobo', money: true },
              ]}
            />
          </div>
          <div className="cols-2">
            <ReportTable
              title="Distributions by fund"
              file="distributions-by-fund"
              rows={d.distributionsByFund}
              cols={[
                { title: 'Fund', key: 'fund_name' },
                { title: 'Type', key: 'fund_type', format: type },
                { title: 'Payments', key: 'payments' },
                { title: 'Amount', key: 'total_kobo', money: true },
              ]}
            />
            <ReportTable
              title="Donations by method"
              file="donations-by-method"
              rows={d.donationsByMethod}
              cols={[
                { title: 'Method', key: 'method', format: (v) => methodLabel(String(v)) },
                { title: 'Donations', key: 'donations' },
                { title: 'Amount', key: 'total_kobo', money: true },
              ]}
            />
          </div>
          <ReportTable
            title="Top donors"
            sub="The 25 named donors who gave most in the period. Anonymous donors stay anonymous."
            file="top-donors"
            rows={d.topDonors}
            cols={[
              { title: 'Donor', key: 'donor_name' },
              {
                title: 'Type',
                key: 'donor_type',
                format: (v) => (v === 'organisation' ? 'Organisation' : 'Individual'),
              },
              { title: 'Donations', key: 'donations' },
              { title: 'Amount', key: 'total_kobo', money: true },
            ]}
          />
        </>
      )}
    </>
  );
}
