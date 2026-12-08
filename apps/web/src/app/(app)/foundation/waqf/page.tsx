'use client';

import { Alert, Button, Card, Icon, Money, PageHead, Skeleton, Stat } from '@barakah/ui';
import { useState } from 'react';
import { DonationModal, FundModal } from '@/components/foundation/forms';
import {
  FundsTable,
  RecentActivity,
  type FundTypeSummary,
} from '@/components/foundation/fund-type';
import { WaqfRegister } from '@/components/islamic/waqf-register';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface WaqfAssets {
  assets: Array<{ capital_value_kobo: string; distributableIncomeKobo: string }>;
}

export default function WaqfFundPage() {
  const { can } = useSession();
  const q = useApi<FundTypeSummary>('/foundation/funds/waqf');
  const assets = useApi<WaqfAssets>('/islamic/waqf', undefined, {
    enabled: can('islamic:waqf:read'),
  });
  const [receive, setReceive] = useState(false);
  const [newFund, setNewFund] = useState(false);
  const s = q.data;
  const capital = assets.data?.assets.reduce((t, a) => t + BigInt(a.capital_value_kobo), 0n) ?? 0n;
  const distributable =
    assets.data?.assets.reduce((t, a) => t + BigInt(a.distributableIncomeKobo), 0n) ?? 0n;

  return (
    <>
      <PageHead
        title="Waqf fund"
        sub="Endowments given to you in perpetuity: cash Waqf funds and endowed assets. The capital is preserved; only what it earns is distributed."
        actions={
          <>
            {can('islamic:fund:create') && (
              <Button variant="secondary" onClick={() => setNewFund(true)}>
                New cash Waqf fund
              </Button>
            )}
            {can('islamic:donation:create') && (
              <Button onClick={() => setReceive(true)}>
                <Icon name="plus" size="sm" /> Record Waqf received
              </Button>
            )}
          </>
        }
      />
      <Alert tone="info">
        Waqf capital is never spent or paid out. Record what it earns (rent, or profit from
        investing cash Waqf) against the asset below, and distribute only that income to
        beneficiaries. To track a cash Waqf, register it as an asset of type “cash waqf”.
      </Alert>
      {q.isLoading && <Skeleton />}
      {s && (
        <>
          <div className="stats">
            <Stat
              label="Cash Waqf held"
              icon="landmark"
              chip="gold"
              value={<Money kobo={s.totals.balanceKobo} />}
              hint={`${s.funds.length} cash Waqf fund${s.funds.length === 1 ? '' : 's'}`}
            />
            <Stat
              label="Endowed assets (capital)"
              icon="building-2"
              value={assets.data ? <Money kobo={capital} /> : '…'}
              hint={assets.data ? `${assets.data.assets.length} assets` : undefined}
            />
            <Stat
              label="Asset income to distribute"
              icon="hand-coins"
              value={assets.data ? <Money kobo={distributable} /> : '…'}
              hint="Net income not yet distributed"
            />
            <Stat
              label="Received this year"
              icon="trending-up"
              value={<Money kobo={s.totals.receivedThisYearKobo} />}
            />
          </div>
          <Card title="Cash Waqf funds">
            <FundsTable s={s} empty="No cash Waqf fund yet." />
          </Card>
          {can('islamic:waqf:read') && <WaqfRegister embedded />}
          <RecentActivity s={s} distributions={false} />
        </>
      )}
      <DonationModal open={receive} onClose={() => setReceive(false)} fundType="waqf" />
      <FundModal open={newFund} onClose={() => setNewFund(false)} fundType="waqf" />
    </>
  );
}
