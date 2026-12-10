'use client';

import {
  Alert,
  Badge,
  Card,
  EmptyState,
  formatNaira,
  Icon,
  PageHead,
  Skeleton,
  Stat,
} from '@barakah/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { get } from '@/lib/api';
import { showDate, words } from '@/lib/format';

interface RecruitRow {
  id: string;
  name: string;
  category: string;
  tier: string;
  onboarding_stage: string;
  joined_at: string;
  active_customers: number;
  l2_override_earned_kobo: string;
}

export default function PartnerNetworkPage() {
  const [recruits, setRecruits] = useState<RecruitRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    get<{ recruits: RecruitRow[] }>('/partner/network')
      .then((r) => setRecruits(r.recruits))
      .catch((e: Error) => setError(e.message));
  }, []);

  const earned = (recruits ?? []).reduce((a, r) => a + BigInt(r.l2_override_earned_kobo), 0n);
  const businesses = (recruits ?? []).reduce((a, r) => a + r.active_customers, 0);
  const activeCount = (recruits ?? []).filter((r) => r.onboarding_stage === 'active').length;

  return (
    <>
      <PageHead
        title="Partners you recruited"
        sub="People who joined the programme with your partner link. You earn when the businesses they bring pay, never for the sign-up alone."
        actions={
          <Link className="btn btn-secondary" href="/referrals">
            <Icon name="send" size="sm" /> Invite a partner
          </Link>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}

      {recruits && recruits.length > 0 && (
        <div className="stats">
          <Stat
            label="Partners recruited"
            icon="users"
            value={recruits.length}
            hint={`${activeCount} active`}
          />
          <Stat
            label="Paying businesses they brought"
            icon="handshake"
            chip="blue"
            value={businesses}
          />
          <Stat
            label="You earned from them"
            icon="coins"
            chip="gold"
            value={formatNaira(earned.toString())}
          />
        </div>
      )}

      <Card>
        {!recruits ? (
          <Skeleton lines={5} />
        ) : recruits.length === 0 ? (
          <EmptyState
            icon="users"
            title="No partners yet"
            action={
              <Link className="btn btn-primary" href="/referrals">
                Get your partner link
              </Link>
            }
          >
            Know someone who could introduce businesses to Barakah Suite? Send them your partner
            link. When the businesses they bring pay, you earn too.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <caption className="visually-hidden">Partners you recruited</caption>
              <thead>
                <tr>
                  <th>Partner</th>
                  <th>Status</th>
                  <th className="num-col">Paying businesses</th>
                  <th className="num-col">You earned</th>
                </tr>
              </thead>
              <tbody>
                {recruits.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Partner">
                      <strong>{r.name}</strong>
                      <div className="small muted">
                        {words(r.category)} · {words(r.tier)} tier · joined {showDate(r.joined_at)}
                      </div>
                    </td>
                    <td data-label="Status">
                      {r.onboarding_stage === 'active' ? (
                        <Badge tone="success">Active</Badge>
                      ) : (
                        <Badge tone="warning">Setting up</Badge>
                      )}
                    </td>
                    <td data-label="Paying businesses" className="num num-col">
                      {r.active_customers}
                    </td>
                    <td data-label="You earned" className="num num-col">
                      {formatNaira(r.l2_override_earned_kobo)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
