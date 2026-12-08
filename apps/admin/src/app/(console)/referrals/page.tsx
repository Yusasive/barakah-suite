'use client';
import { PAGE_SIZE, Pager } from '@/components/console';
import { Alert, EmptyState, PageHead, Skeleton } from '@barakah/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError, get } from '@/lib/api';
import { day, naira } from '@/lib/companies';

interface Partner {
  code: string;
  businesses: number;
  paying: number;
  totalPaid: string;
  partnerShare: string;
  latestSignup: string;
}

export default function ReferralsPage() {
  const [rows, setRows] = useState<Partner[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState<number>();
  useEffect(() => {
    get<{ partners: Partner[]; total: number }>(
      `/admin/partners?limit=${PAGE_SIZE}&offset=${offset}`,
    )
      .then((r) => {
        setRows(r.partners);
        setTotal(r.total);
      })
      .catch((e: ApiError) =>
        setError(e.status === 403 ? 'Your role does not see partner figures.' : e.message),
      );
  }, [offset]);
  return (
    <>
      <PageHead
        title="Referrals"
        sub="Each referral code with the businesses it brought in and what they have paid. The partner share is what was frozen when each payment was made."
      />
      <Alert tone="info">
        Manage partner KYC, monthly settlement batches, payouts, and attribution disputes in{' '}
        <Link className="link" href="/partners">
          <strong>Partner Hub Management</strong>
        </Link>
        .
      </Alert>
      {error && <Alert tone="danger">{error}</Alert>}
      {!rows && !error && <Skeleton lines={5} />}
      {rows && rows.length === 0 && (
        <EmptyState icon="handshake" title="No referral codes yet">
          Codes appear once a business signs up with one.
        </EmptyState>
      )}
      {rows && rows.length > 0 && (
        <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Referral codes">
          <table className="table">
            <caption className="visually-hidden">Referral codes</caption>
            <thead>
              <tr>
                <th>Code</th>
                <th className="num-col">Businesses</th>
                <th className="num-col">Paying</th>
                <th className="num-col">Paid in total</th>
                <th className="num-col">Partner share</th>
                <th>Latest sign-up</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.code}>
                  <td>
                    <Link
                      className="link"
                      href={`/companies?referral=${encodeURIComponent(p.code)}`}
                    >
                      <strong>{p.code}</strong>
                    </Link>
                  </td>
                  <td className="num-col">{p.businesses}</td>
                  <td className="num-col">{p.paying}</td>
                  <td className="num-col">{naira(p.totalPaid)}</td>
                  <td className="num-col">{naira(p.partnerShare)}</td>
                  <td>{day(p.latestSignup)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager total={total} offset={offset} onChange={setOffset} noun="referral codes" />
    </>
  );
}
