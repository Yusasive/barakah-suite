'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  Skeleton,
  StatusBadge,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { InvestmentProviders } from '@/components/investment-providers';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface OpenListing {
  id: string;
  title: string;
  description: string;
  listing_type: string;
  issuer: string;
  sector: string;
  geography: string;
  minimum_amount_kobo: string;
  target_amount_kobo: string;
  subscribed_amount_kobo: string;
  expected_return_bps: number;
  risk_level: string;
  risk_disclosure: string;
  start_date: string;
  end_date: string;
  eligible: boolean;
  ineligibleReasons: string[];
}

interface MyInvestmentApp {
  id: string;
  listing_title: string;
  listing_type: string;
  issuer: string;
  amount_kobo: string;
  status: string;
  reviewer_note: string | null;
  created_at: string;
}

export default function HalalInvestmentsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();

  const listingsQ = useApi<{ listings: OpenListing[] }>('/investments/listings');
  const appsQ = useApi<{ applications: MyInvestmentApp[] }>('/investments/applications');

  const [applyTarget, setApplyTarget] = useState<OpenListing | null>(null);
  const [amount, setAmount] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!applyTarget) return;
    const kobo = parseNairaToKobo(amount);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid amount.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/investments/applications', {
        method: 'POST',
        body: {
          listingId: applyTarget.id,
          amountKobo: kobo.toString(),
          riskDisclosureAcknowledged: ack,
        },
      });
      await qc.invalidateQueries();
      toast('Investment application submitted', 'success');
      setApplyTarget(null);
      setAmount('');
      setAck(false);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const listings = listingsQ.data?.listings ?? [];
  const apps = appsQ.data?.applications ?? [];

  return (
    <>
      <PageHead
        title="Shari’ah-Compliant Investments"
        sub="Sukuk, equity and fund opportunities Barakah has checked, and ethical investment providers you can ask to invest with."
      />

      {listingsQ.isLoading && (
        <Card>
          <Skeleton />
        </Card>
      )}

      {!listingsQ.isLoading && (
        <div className="cols-2">
          {listings.length === 0 ? (
            <Card>
              <EmptyState icon="trending-up" title="No open investment listings">
                Regulatory-approved investment offerings will appear here once published.
              </EmptyState>
            </Card>
          ) : (
            listings.map((l) => (
              <Card key={l.id}>
                <div className="card-head">
                  <div>
                    <h3>{l.title}</h3>
                    <p className="small muted">
                      {l.issuer} · {l.listing_type.replace(/_/g, ' ')} · {l.sector}
                    </p>
                  </div>
                  <Badge tone={l.risk_level === 'low' ? 'success' : 'warning'}>
                    {l.risk_level} risk · {(l.expected_return_bps / 100).toFixed(1)}%
                  </Badge>
                </div>
                <p className="small">{l.description}</p>
                <div className="kv" style={{ marginBlock: 12 }}>
                  <dt>Minimum</dt>
                  <dd className="num">{formatNaira(l.minimum_amount_kobo)}</dd>
                  <dt>Target / Subscribed</dt>
                  <dd className="num">
                    {formatNaira(l.target_amount_kobo)} / {formatNaira(l.subscribed_amount_kobo)}
                  </dd>
                  <dt>Closing date</dt>
                  <dd className="num">{l.end_date}</dd>
                </div>
                {!l.eligible && <Alert tone="warning">{l.ineligibleReasons.join(' ')}</Alert>}
                <div className="actions" style={{ marginBlockStart: 10 }}>
                  {can('funding:investment:create') && (
                    <Button
                      disabled={!l.eligible}
                      onClick={() => {
                        setApplyTarget(l);
                        setAmount((BigInt(l.minimum_amount_kobo) / 100n).toString());
                        setAck(false);
                      }}
                    >
                      Apply to invest
                    </Button>
                  )}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      <InvestmentProviders />

      <Card title="My Investment Applications">
        {apps.length === 0 ? (
          <p className="small muted">You have not submitted any investment applications yet.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Listing</th>
                  <th>Issuer</th>
                  <th className="num-col">Amount</th>
                  <th>Status</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {apps.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.listing_title}</strong>
                    </td>
                    <td>{a.issuer}</td>
                    <td className="num num-col">{formatNaira(a.amount_kobo)}</td>
                    <td>
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="small muted">{a.reviewer_note ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(applyTarget)}
        onClose={() => setApplyTarget(null)}
        title={`Invest · ${applyTarget?.title ?? ''}`}
      >
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <Alert tone="warning">{applyTarget?.risk_disclosure}</Alert>
          <MoneyField
            label="Subscription amount"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <label
            style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: '0.875rem' }}
          >
            <input
              type="checkbox"
              required
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
            />
            <span>I have read and accept the risk disclosure and terms above.</span>
          </label>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setApplyTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ack} loading={busy}>
              Submit application
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
