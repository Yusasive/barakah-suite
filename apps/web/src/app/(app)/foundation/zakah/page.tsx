'use client';

import { ZAKAH_ASNAF } from '@barakah/contracts';
import { Alert, Button, Card, Icon, Money, PageHead, Skeleton, Stat } from '@barakah/ui';
import { useState } from 'react';
import { DisbursementModal, DonationModal, FundModal } from '@/components/foundation/forms';
import {
  FundsTable,
  RecentActivity,
  type FundTypeSummary,
} from '@/components/foundation/fund-type';
import { categoryLabel, percentOf } from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

export default function ZakahFundPage() {
  const { can } = useSession();
  const q = useApi<FundTypeSummary>('/foundation/funds/zakah');
  const [receive, setReceive] = useState(false);
  const [distribute, setDistribute] = useState(false);
  const [newFund, setNewFund] = useState(false);
  const s = q.data;
  const paidTotal = s?.byCategory.reduce((t, c) => t + BigInt(c.total_kobo), 0n) ?? 0n;

  return (
    <>
      <PageHead
        title="Zakah fund"
        sub="Zakah you collect and distribute on behalf of donors, kept apart from other money and paid only to the eight eligible categories."
        actions={
          <>
            {can('islamic:fund:create') && (
              <Button variant="secondary" onClick={() => setNewFund(true)}>
                New Zakah fund
              </Button>
            )}
            {can('islamic:disbursement:create') && (
              <Button variant="secondary" onClick={() => setDistribute(true)}>
                <Icon name="send" size="sm" /> Distribute Zakah
              </Button>
            )}
            {can('islamic:donation:create') && (
              <Button onClick={() => setReceive(true)}>
                <Icon name="plus" size="sm" /> Record Zakah received
              </Button>
            )}
          </>
        }
      />
      {q.isLoading && <Skeleton />}
      {s && (
        <>
          <div className="stats">
            <Stat
              label="Zakah held"
              icon="moon"
              chip="gold"
              value={<Money kobo={s.totals.balanceKobo} />}
              hint={`${s.funds.length} Zakah fund${s.funds.length === 1 ? '' : 's'}`}
            />
            <Stat
              label="Received this year"
              icon="hand-coins"
              value={<Money kobo={s.totals.receivedThisYearKobo} />}
            />
            <Stat
              label="Distributed"
              icon="send"
              value={<Money kobo={s.totals.distributedKobo} />}
              hint="All time, to the asnaf"
            />
            <Stat
              label="Awaiting approval or payment"
              icon="hourglass"
              value={<Money kobo={s.totals.pendingKobo} />}
            />
          </div>
          {s.funds.length === 0 && (
            <Alert tone="warning">
              You have no Zakah fund yet. Create one, or use “Set up standard funds” on the
              dashboard, before recording Zakah.
            </Alert>
          )}
          <Card title="Zakah funds">
            <FundsTable s={s} empty="No Zakah fund yet." />
          </Card>
          <Card>
            <div className="card-head">
              <div>
                <h2>Distribution by the eight asnaf</h2>
                <p className="small muted">
                  Qur’an 9:60. Paid distributions from all Zakah funds, all time.
                </p>
              </div>
            </div>
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th className="num-col">Beneficiaries</th>
                    <th className="num-col">Payments</th>
                    <th className="num-col">Amount</th>
                    <th style={{ inlineSize: '22%' }}>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {ZAKAH_ASNAF.map((c) => {
                    const row = s.byCategory.find((r) => r.category === c);
                    const share = percentOf(row?.total_kobo ?? '0', paidTotal.toString());
                    return (
                      <tr key={c}>
                        <td>{categoryLabel(c)}</td>
                        <td className="num num-col">{row?.beneficiaries ?? 0}</td>
                        <td className="num num-col">{row?.payments ?? 0}</td>
                        <td className="num num-col">
                          <Money kobo={row?.total_kobo ?? '0'} />
                        </td>
                        <td>
                          <div className="progress" title={`${share.toFixed(1)}%`}>
                            <i style={{ inlineSize: `${share}%` }} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
          <RecentActivity s={s} />
        </>
      )}
      <DonationModal open={receive} onClose={() => setReceive(false)} fundType="zakah" />
      <DisbursementModal open={distribute} onClose={() => setDistribute(false)} fundType="zakah" />
      <FundModal open={newFund} onClose={() => setNewFund(false)} fundType="zakah" />
    </>
  );
}
