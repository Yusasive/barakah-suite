'use client';

import { Badge, Card, Money, StatusBadge } from '@barakah/ui';
import { categoryShort, methodLabel, showDate } from '@/lib/foundation';

/** /foundation/funds/:type */
export interface FundTypeSummary {
  fundType: string;
  funds: Array<{
    id: string;
    code: string;
    name: string;
    purpose: string;
    restricted: boolean;
    balance_kobo: string;
    received_kobo: string;
    received_year_kobo: string;
    distributed_kobo: string;
    pending_kobo: string;
    reserved_kobo: string;
    unallocated_kobo: string;
  }>;
  totals: {
    balanceKobo: string;
    receivedThisYearKobo: string;
    distributedKobo: string;
    pendingKobo: string;
  };
  byCategory: Array<{
    category: string;
    payments: number;
    beneficiaries: number;
    total_kobo: string;
  }>;
  receipts: Array<{
    id: string;
    receipt_no: string;
    fund_name: string;
    donor_name: string;
    amount_kobo: string;
    donation_date: string;
    method: string;
  }>;
  distributions: Array<{
    id: string;
    disbursement_no: string;
    fund_name: string;
    beneficiary_name: string;
    category: string;
    amount_kobo: string;
    purpose: string;
    disbursement_date: string;
    status: string;
  }>;
}

export function FundsTable({ s, empty }: { s: FundTypeSummary; empty: string }) {
  if (s.funds.length === 0) return <p className="small muted">{empty}</p>;
  return (
    <div className="table-wrap stack">
      <table className="table">
        <thead>
          <tr>
            <th>Fund</th>
            <th className="num-col">Received this year</th>
            <th className="num-col">Paid out</th>
            <th className="num-col">Balance</th>
            <th className="num-col">Allocated to programmes</th>
            <th className="num-col">Free to use</th>
          </tr>
        </thead>
        <tbody>
          {s.funds.map((f) => (
            <tr key={f.id}>
              <td>
                <strong>{f.name}</strong> {f.restricted && <Badge tone="info">Restricted</Badge>}
                <div className="small muted">
                  {f.code} · {f.purpose}
                </div>
              </td>
              <td className="num num-col">
                <Money kobo={f.received_year_kobo} />
              </td>
              <td className="num num-col">
                <Money kobo={f.distributed_kobo} />
              </td>
              <td className="num num-col">
                <strong>
                  <Money kobo={f.balance_kobo} />
                </strong>
              </td>
              <td className="num num-col">
                <Money kobo={f.reserved_kobo} />
              </td>
              <td className="num num-col">
                <Money kobo={f.unallocated_kobo} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RecentActivity({
  s,
  distributions = true,
}: {
  s: FundTypeSummary;
  distributions?: boolean;
}) {
  return (
    <div className={distributions ? 'cols-2' : undefined}>
      <Card title="Latest received">
        {s.receipts.length === 0 ? (
          <p className="small muted">Nothing received yet.</p>
        ) : (
          <ul className="list">
            {s.receipts.map((r) => (
              <li key={r.id}>
                <span>
                  {r.donor_name}
                  <span className="muted">
                    {' '}
                    · {showDate(r.donation_date)} · {methodLabel(r.method)}
                  </span>
                </span>
                <Money kobo={r.amount_kobo} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      {distributions && (
        <Card title="Latest distributions">
          {s.distributions.length === 0 ? (
            <p className="small muted">Nothing distributed yet.</p>
          ) : (
            <ul className="list">
              {s.distributions.map((d) => (
                <li key={d.id}>
                  <span>
                    {d.beneficiary_name}
                    <span className="muted">
                      {' '}
                      · {categoryShort(d.category)} · {showDate(d.disbursement_date)}
                    </span>
                  </span>
                  <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <Money kobo={d.amount_kobo} />
                    {d.status !== 'paid' && <StatusBadge status={d.status} />}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
