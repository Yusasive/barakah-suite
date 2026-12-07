'use client';

import { Alert, Card, EmptyState, formatNaira, PageHead, Skeleton, StatusBadge } from '@barakah/ui';
import { useEffect, useState } from 'react';
import { get } from '@/lib/api';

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

  return (
    <>
      <PageHead
        title="Partner Network (Level 2)"
        sub="Direct partners recruited with your partner recruitment code. Overrides accrue strictly on verified customer subscription payments (no reward for recruitment alone)."
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <Card>
        {!recruits ? (
          <Skeleton lines={5} />
        ) : recruits.length === 0 ? (
          <EmptyState icon="users" title="No recruited partners yet">
            Share your Partner Recruitment link from Referral Tools to build your Level 2 network.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Partner</th>
                  <th>Category &amp; Tier</th>
                  <th>Stage</th>
                  <th className="num-col">Active Customers</th>
                  <th className="num-col">Your L2 Override</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {recruits.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.name}</strong>
                    </td>
                    <td style={{ textTransform: 'capitalize' }}>
                      {r.category} · <strong>{r.tier}</strong>
                    </td>
                    <td>
                      <StatusBadge status={r.onboarding_stage} />
                    </td>
                    <td className="num num-col">{r.active_customers}</td>
                    <td className="num num-col">{formatNaira(r.l2_override_earned_kobo)}</td>
                    <td className="small">{new Date(r.joined_at).toLocaleDateString()}</td>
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
