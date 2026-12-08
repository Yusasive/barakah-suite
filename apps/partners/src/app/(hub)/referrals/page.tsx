'use client';

import {
  Alert,
  Button,
  Card,
  EmptyState,
  Modal,
  PageHead,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import QRCode from 'qrcode';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, get } from '@/lib/api';

interface ReferralToolsData {
  activated: boolean;
  customerCode: string | null;
  customerLink: string | null;
  partnerCode: string | null;
  partnerLink: string | null;
  attributionHistory: Array<{
    tenant_id: string;
    company_name: string;
    registered_at: string;
    plan_name: string | null;
    subscription_status: string | null;
    current_period_end: string | null;
  }>;
}

interface DisputeRow {
  id: string;
  company_name: string;
  current_referral_code: string | null;
  reason: string;
  status: string;
  resolution_notes: string | null;
  created_at: string;
}

export default function PartnerReferralsPage() {
  const toast = useToast();
  const [data, setData] = useState<ReferralToolsData | null>(null);
  const [disputes, setDisputes] = useState<DisputeRow[]>([]);
  const [custQr, setCustQr] = useState<string | null>(null);
  const [partQr, setPartQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [dispOpen, setDispOpen] = useState(false);
  const [companyRef, setCompanyRef] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, d] = await Promise.all([
        get<ReferralToolsData>('/partner/referrals'),
        get<{ disputes: DisputeRow[] }>('/partner/disputes'),
      ]);
      setData(r);
      setDisputes(d.disputes);
      if (r.customerLink) {
        setCustQr(await QRCode.toDataURL(r.customerLink, { width: 180, margin: 1 }));
      }
      if (r.partnerLink) {
        setPartQr(await QRCode.toDataURL(r.partnerLink, { width: 180, margin: 1 }));
      }
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function copy(text: string, label: string) {
    void navigator.clipboard?.writeText(text);
    toast(`${label} copied to clipboard`, 'success');
  }

  async function onCreateDispute(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/partner/disputes', {
        companyEmailOrId: companyRef.trim(),
        reason: reason.trim(),
      });
      toast('Attribution dispute submitted for Admin review', 'success');
      setDispOpen(false);
      setCompanyRef('');
      setReason('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Skeleton lines={6} />;

  return (
    <>
      <PageHead
        title="Referral Tools & Attribution"
        sub="Separate customer and partner referral links, codes, and QR assets. First valid attributable referral wins."
        actions={
          <Button variant="secondary" onClick={() => setDispOpen(true)}>
            Raise attribution dispute
          </Button>
        }
      />

      {!data.activated ? (
        <Alert tone="warning">
          Your unique customer and partner referral codes, links, and QR codes are issued only after
          KYC approval, agreement signing, and activation.
        </Alert>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: 16,
            marginBottom: 20,
          }}
        >
          <Card title="Customer Referral Link (L1 — 10% Y1 / 5% Renewals)">
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              {custQr && (
                <img
                  src={custQr}
                  alt="Customer referral QR"
                  style={{ width: 140, height: 140, borderRadius: 8, border: '1px solid #e5e7eb' }}
                />
              )}
              <div style={{ flex: 1, minWidth: 200 }}>
                <div className="small muted">Customer Code</div>
                <div style={{ fontSize: '1.15rem', fontWeight: 700, marginBottom: 8 }}>
                  <code>{data.customerCode}</code>
                </div>
                <div className="small muted" style={{ wordBreak: 'break-all', marginBottom: 12 }}>
                  {data.customerLink}
                </div>
                <div className="actions">
                  <Button small onClick={() => copy(data.customerLink!, 'Customer link')}>
                    Copy link
                  </Button>
                  <Button
                    small
                    variant="secondary"
                    onClick={() => copy(data.customerCode!, 'Customer code')}
                  >
                    Copy code
                  </Button>
                </div>
              </div>
            </div>
          </Card>

          <Card title="Partner Recruitment Link (L2 — 3% Y1 / 1.5% Override)">
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              {partQr && (
                <img
                  src={partQr}
                  alt="Partner recruitment QR"
                  style={{ width: 140, height: 140, borderRadius: 8, border: '1px solid #e5e7eb' }}
                />
              )}
              <div style={{ flex: 1, minWidth: 200 }}>
                <div className="small muted">Partner Recruitment Code</div>
                <div style={{ fontSize: '1.15rem', fontWeight: 700, marginBottom: 8 }}>
                  <code>{data.partnerCode}</code>
                </div>
                <div className="small muted" style={{ wordBreak: 'break-all', marginBottom: 12 }}>
                  {data.partnerLink}
                </div>
                <div className="actions">
                  <Button small onClick={() => copy(data.partnerLink!, 'Partner link')}>
                    Copy link
                  </Button>
                  <Button
                    small
                    variant="secondary"
                    onClick={() => copy(data.partnerCode!, 'Partner code')}
                  >
                    Copy code
                  </Button>
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}

      <Card title="Attributed Customers (Status, Plan & Renewal)">
        {data.attributionHistory.length === 0 ? (
          <EmptyState icon="handshake" title="No attributed customers yet">
            Businesses that sign up with your customer referral code appear here automatically.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th>Registered</th>
                  <th>Next Renewal</th>
                </tr>
              </thead>
              <tbody>
                {data.attributionHistory.map((c) => (
                  <tr key={c.tenant_id}>
                    <td>
                      <strong>{c.company_name}</strong>
                    </td>
                    <td>{c.plan_name ?? 'Trial'}</td>
                    <td>
                      <StatusBadge status={c.subscription_status ?? 'trialing'} />
                    </td>
                    <td className="small">{new Date(c.registered_at).toLocaleDateString()}</td>
                    <td className="small">
                      {c.current_period_end
                        ? new Date(c.current_period_end).toLocaleDateString()
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {disputes.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <Card title="My Attribution Disputes">
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Business</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Admin Resolution</th>
                  </tr>
                </thead>
                <tbody>
                  {disputes.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <strong>{d.company_name}</strong>
                      </td>
                      <td className="small">{d.reason}</td>
                      <td>
                        <StatusBadge status={d.status} />
                      </td>
                      <td className="small muted">{d.resolution_notes ?? 'Under review'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      <Modal
        open={dispOpen}
        title="Raise Customer Attribution Dispute"
        onClose={() => setDispOpen(false)}
      >
        <form onSubmit={onCreateDispute} className="stack-form">
          <TextField
            label="Business Name or Tenant ID"
            value={companyRef}
            onChange={(e) => setCompanyRef(e.target.value)}
            required
          />
          <TextField
            label="Evidence / Reason for attribution claim"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDispOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Submit dispute
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
