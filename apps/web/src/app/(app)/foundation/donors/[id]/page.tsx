'use client';

import {
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Money,
  PageHead,
  Skeleton,
  Stat,
  useToast,
} from '@barakah/ui';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { BackLink } from '@/components/back-link';
import { DonationModal, DonorModal, type DonorDraft } from '@/components/foundation/forms';
import { apiFile, saveFile } from '@/lib/api';
import { fundTypeLabel, methodLabel, showDate } from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface DonorDetail {
  donor: DonorDraft & { id: string; created_at: string };
  donations: Array<{
    id: string;
    receipt_no: string;
    fund_name: string;
    fund_type: string;
    campaign_name: string | null;
    amount_kobo: string;
    donation_date: string;
    method: string;
  }>;
}

export default function DonorPage() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const { can } = useSession();
  const q = useApi<DonorDetail>(`/foundation/donors/${id}`);
  const [edit, setEdit] = useState(false);
  const [give, setGive] = useState(false);

  const receipt = async (donationId: string, no: string) => {
    try {
      const f = await apiFile(`/islamic/donations/${donationId}/receipt.pdf`);
      saveFile(f.blob, `${no}.pdf`);
    } catch (e) {
      toast((e as Error).message, 'danger');
    }
  };

  const d = q.data;
  const total = d?.donations.reduce((s, x) => s + BigInt(x.amount_kobo), 0n) ?? 0n;
  const funds = new Set(d?.donations.map((x) => x.fund_name));

  return (
    <>
      <BackLink fallback={{ href: '/foundation/donors', label: 'Back to donors' }} />
      {q.isLoading && <Skeleton />}
      {q.error && (
        <EmptyState icon="users" title="Donor not found">
          {q.error.message}
        </EmptyState>
      )}
      {d && (
        <>
          <PageHead
            title={d.donor.name}
            sub={`${d.donor.donor_type === 'organisation' ? 'Organisation' : 'Individual'} donor since ${showDate(d.donor.created_at)}`}
            actions={
              <>
                {can('islamic:donation:edit') && (
                  <Button variant="secondary" onClick={() => setEdit(true)}>
                    <Icon name="pencil" size="sm" /> Edit
                  </Button>
                )}
                {can('islamic:donation:create') && (
                  <Button onClick={() => setGive(true)}>
                    <Icon name="plus" size="sm" /> Record donation
                  </Button>
                )}
              </>
            }
          />
          <div className="stats">
            <Stat
              label="Total given"
              icon="hand-coins"
              chip="gold"
              value={<Money kobo={total} />}
            />
            <Stat label="Gifts" icon="receipt" value={d.donations.length} />
            <Stat label="Funds supported" icon="landmark" value={funds.size} />
          </div>
          <Card title="Contact">
            <ul className="list">
              <li>
                <span className="muted">Email</span>
                <span>{d.donor.email ?? '—'}</span>
              </li>
              <li>
                <span className="muted">Phone</span>
                <span>{d.donor.phone ?? '—'}</span>
              </li>
              <li>
                <span className="muted">Privacy</span>
                <span>
                  {d.donor.anonymous ? <Badge tone="info">Anonymous</Badge> : 'Name may be shown'}
                </span>
              </li>
            </ul>
          </Card>
          <Card title="Giving history">
            {d.donations.length === 0 ? (
              <p className="small muted">No gifts recorded from this donor yet.</p>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Receipt</th>
                      <th>Date</th>
                      <th>Fund</th>
                      <th>Method</th>
                      <th className="num-col">Amount</th>
                      <th className="num-col">
                        <span className="visually-hidden">Receipt</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.donations.map((x) => (
                      <tr key={x.id}>
                        <td className="num">
                          <strong>{x.receipt_no}</strong>
                        </td>
                        <td>{showDate(x.donation_date)}</td>
                        <td>
                          <div>{x.fund_name}</div>
                          <div className="small muted">
                            {fundTypeLabel(x.fund_type)}
                            {x.campaign_name ? ` · ${x.campaign_name}` : ''}
                          </div>
                        </td>
                        <td>{methodLabel(x.method)}</td>
                        <td className="num num-col">
                          <Money kobo={x.amount_kobo} />
                        </td>
                        <td className="num-col">
                          <Button
                            allowReadOnly
                            small
                            variant="secondary"
                            onClick={() => receipt(x.id, x.receipt_no)}
                          >
                            <Icon name="download" size="sm" /> Receipt
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <DonorModal open={edit} onClose={() => setEdit(false)} donor={d.donor} />
          <DonationModal open={give} onClose={() => setGive(false)} donorId={d.donor.id} />
        </>
      )}
    </>
  );
}
