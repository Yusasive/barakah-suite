'use client';

import {
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  Money,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  Stat,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { ISLAMIC_FUND_TYPES } from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import QRCode from 'qrcode';
import { useState, type FormEvent } from 'react';
import { DonationModal } from '@/components/foundation/forms';
import { api, apiFile, saveFile } from '@/lib/api';
import {
  downloadCsv,
  fundTypeLabel,
  koboToPlain,
  methodLabel,
  percentOf,
  showDate,
  today,
  type FundsData,
} from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface DonationRow {
  id: string;
  receipt_no: string;
  fund_name: string;
  fund_type: string;
  campaign_name: string | null;
  donor_id: string | null;
  donor_name: string;
  amount_kobo: string;
  donation_date: string;
  method: string;
  notes: string | null;
}

export default function DonationsPage() {
  const toast = useToast();
  const { can } = useSession();
  const [from, setFrom] = useState(`${today().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today());
  const [fundId, setFundId] = useState('');
  const [fundType, setFundType] = useState('');
  const [recordOpen, setRecordOpen] = useState(false);
  const [appealOpen, setAppealOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState<{
    name: string;
    url: string;
    qr: string;
  } | null>(null);

  const shareUrlOf = (a: { share_url?: string; share_token?: string }) =>
    a.share_url ||
    (a.share_token && typeof window !== 'undefined'
      ? `${window.location.origin}/appeal/${a.share_token}`
      : '');

  const copyAppealLink = (a: { name: string; share_url?: string; share_token?: string }) => {
    const url = shareUrlOf(a);
    if (!url) return;
    void navigator.clipboard?.writeText(url);
    toast(`Share link copied for "${a.name}"`, 'success');
  };

  const openShareQr = async (a: { name: string; share_url?: string; share_token?: string }) => {
    const url = shareUrlOf(a);
    if (!url) return;
    const qr = await QRCode.toDataURL(url, { width: 220, margin: 1 });
    setShareTarget({ name: a.name, url, qr });
  };

  const funds = useApi<FundsData>('/islamic/funds');
  const q = useApi<{ donations: DonationRow[]; count: number; totalKobo: string }>(
    '/foundation/donations',
    { from, to, fundId: fundId || undefined, fundType: fundType || undefined },
  );

  const receipt = async (r: DonationRow) => {
    try {
      const f = await apiFile(`/islamic/donations/${r.id}/receipt.pdf`);
      saveFile(f.blob, `${r.receipt_no}.pdf`);
    } catch (e) {
      toast((e as Error).message, 'danger');
    }
  };

  const exportCsv = () =>
    downloadCsv(
      'donations',
      [
        'Receipt',
        'Date',
        'Donor',
        'Fund',
        'Fund type',
        'Appeal',
        'Method',
        'Amount (NGN)',
        'Notes',
      ],
      (q.data?.donations ?? []).map((r) => [
        r.receipt_no,
        r.donation_date,
        r.donor_name,
        r.fund_name,
        fundTypeLabel(r.fund_type),
        r.campaign_name ?? '',
        methodLabel(r.method),
        koboToPlain(r.amount_kobo),
        r.notes ?? '',
      ]),
    );

  const appeals = funds.data?.campaigns ?? [];

  return (
    <>
      <PageHead
        title="Donations received"
        sub="Every gift into your Zakah, Waqf, Sadaqah and other funds, with an official receipt for the donor."
        actions={
          <>
            {can('islamic:fund:create') && (
              <Button variant="secondary" onClick={() => setAppealOpen(true)}>
                New appeal
              </Button>
            )}
            {can('islamic:donation:create') && (
              <Button onClick={() => setRecordOpen(true)}>
                <Icon name="plus" size="sm" /> Record donation
              </Button>
            )}
          </>
        }
      />

      <div className="stats">
        <Stat
          label="Received in this period"
          icon="hand-coins"
          chip="gold"
          value={q.data ? <Money kobo={q.data.totalKobo} /> : '…'}
          hint={q.data ? `${q.data.count} donation${q.data.count === 1 ? '' : 's'}` : undefined}
        />
        <Stat
          label="Active appeals"
          icon="flag"
          value={appeals.filter((a) => a.status === 'active').length}
          hint="Fundraising appeals with a target"
        />
      </div>

      <Card>
        <div className="toolbar">
          <TextField
            label="From"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <SelectField
            label="Fund type"
            value={fundType}
            onChange={(e) => setFundType(e.target.value)}
          >
            <option value="">All types</option>
            {ISLAMIC_FUND_TYPES.map((t) => (
              <option key={t} value={t}>
                {fundTypeLabel(t)}
              </option>
            ))}
          </SelectField>
          <SelectField label="Fund" value={fundId} onChange={(e) => setFundId(e.target.value)}>
            <option value="">All funds</option>
            {(funds.data?.funds ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </SelectField>
          <div className="toolbar-end">
            <Button
              allowReadOnly
              variant="secondary"
              disabled={!q.data?.donations.length}
              onClick={exportCsv}
            >
              <Icon name="download" size="sm" /> Export CSV
            </Button>
          </div>
        </div>

        {q.isLoading && <Skeleton />}
        {q.data && q.data.donations.length === 0 && (
          <EmptyState icon="hand-coins" title="No donations in this period">
            Record a donation when a gift arrives, or widen the dates.
          </EmptyState>
        )}
        {q.data && q.data.donations.length > 0 && (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Receipt</th>
                  <th>Date</th>
                  <th>Donor</th>
                  <th>Fund</th>
                  <th>Method</th>
                  <th className="num-col">Amount</th>
                  <th className="num-col">
                    <span className="visually-hidden">Receipt</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {q.data.donations.map((r) => (
                  <tr key={r.id}>
                    <td className="num">
                      <strong>{r.receipt_no}</strong>
                    </td>
                    <td>{showDate(r.donation_date)}</td>
                    <td>
                      {r.donor_id ? (
                        <Link href={`/foundation/donors/${r.donor_id}`}>{r.donor_name}</Link>
                      ) : (
                        r.donor_name
                      )}
                    </td>
                    <td>
                      <div>{r.fund_name}</div>
                      {r.campaign_name && <div className="small muted">{r.campaign_name}</div>}
                    </td>
                    <td>{methodLabel(r.method)}</td>
                    <td className="num num-col">
                      <Money kobo={r.amount_kobo} />
                    </td>
                    <td className="num-col">
                      <Button allowReadOnly small variant="secondary" onClick={() => receipt(r)}>
                        <Icon name="download" size="sm" /> Receipt
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {q.data.count > q.data.donations.length && (
              <p className="small muted">
                Showing the latest {q.data.donations.length} of {q.data.count}. Narrow the dates to
                see the rest.
              </p>
            )}
          </div>
        )}
      </Card>

      <Card title="Appeals">
        {appeals.length === 0 ? (
          <p className="small muted">
            No appeals yet. An appeal sets a target for a cause (for example a Ramadan food drive)
            and shows how much has been raised towards it.
          </p>
        ) : (
          <ul className="list">
            {appeals.map((a) => (
              <li key={a.id} style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span>
                    <strong>{a.name}</strong> <span className="muted">· {a.fund_name}</span>
                  </span>
                  <Badge tone={a.status === 'active' ? 'success' : 'neutral'}>{a.status}</Badge>
                </div>
                <div className="progress" aria-hidden="true">
                  <i style={{ inlineSize: `${percentOf(a.raised_kobo, a.target_amount_kobo)}%` }} />
                </div>
                <span className="small muted">
                  <Money kobo={a.raised_kobo} /> raised of <Money kobo={a.target_amount_kobo} /> (
                  {percentOf(a.raised_kobo, a.target_amount_kobo).toFixed(0)}%)
                  {a.end_date ? ` · ends ${showDate(a.end_date)}` : ''}
                </span>
                {(a.share_url || a.share_token) && (
                  <div className="actions" style={{ marginTop: 4 }}>
                    <Button small variant="secondary" onClick={() => copyAppealLink(a)}>
                      Copy share link
                    </Button>
                    <Button small variant="secondary" onClick={() => void openShareQr(a)}>
                      QR code
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <DonationModal open={recordOpen} onClose={() => setRecordOpen(false)} />
      <AppealModal open={appealOpen} onClose={() => setAppealOpen(false)} funds={funds.data} />
      <Modal
        open={Boolean(shareTarget)}
        onClose={() => setShareTarget(null)}
        title={`Share Appeal · ${shareTarget?.name ?? ''}`}
      >
        {shareTarget && (
          <div style={{ display: 'grid', gap: 14, justifyItems: 'center', textAlign: 'center' }}>
            <img
              src={shareTarget.qr}
              alt={`QR code for ${shareTarget.name}`}
              style={{
                width: 200,
                height: 200,
                borderRadius: 10,
                border: '1px solid var(--border)',
              }}
            />
            <div className="small muted" style={{ wordBreak: 'break-all' }}>
              {shareTarget.url}
            </div>
            <div className="actions">
              <Button
                onClick={() => {
                  void navigator.clipboard?.writeText(shareTarget.url);
                  toast('Appeal link copied', 'success');
                }}
              >
                Copy link
              </Button>
              <a
                className="btn btn-secondary"
                href={shareTarget.url}
                target="_blank"
                rel="noreferrer"
              >
                Open public page
              </a>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

function AppealModal({
  open,
  onClose,
  funds,
}: {
  open: boolean;
  onClose: () => void;
  funds: FundsData | undefined;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [fund, setFund] = useState('');
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [target, setTarget] = useState('');
  const [start, setStart] = useState(today());
  const [end, setEnd] = useState('');
  const [paymentUrl, setPaymentUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(target);
    if (!kobo || kobo <= 0n) {
      toast('Enter the target amount.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/islamic/campaigns', {
        method: 'POST',
        body: {
          fundId: fund || funds?.funds[0]?.id,
          name,
          description: desc.trim() || undefined,
          targetAmountKobo: kobo.toString(),
          startDate: start,
          endDate: end || undefined,
          paymentUrl: paymentUrl.trim() || undefined,
        },
      });
      await qc.invalidateQueries();
      toast('Appeal created', 'success');
      setName('');
      setDesc('');
      setTarget('');
      setPaymentUrl('');
      onClose();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="New appeal">
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
        <SelectField
          label="Fund it raises for"
          required
          value={fund}
          onChange={(e) => setFund(e.target.value)}
        >
          {(funds?.funds ?? []).map((f) => (
            <option key={f.id} value={f.id}>
              {f.name} ({fundTypeLabel(f.fund_type)})
            </option>
          ))}
        </SelectField>
        <TextField
          label="Appeal name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Ramadan Food Drive 1448"
        />
        <TextAreaField
          label="Description (optional)"
          rows={2}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
        />
        <MoneyField
          label="Target"
          required
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        />
        <div className="form-row">
          <TextField
            label="Starts"
            type="date"
            required
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
          <TextField
            label="Ends (optional)"
            type="date"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </div>
        <TextField
          label="Online payment link (optional)"
          type="url"
          value={paymentUrl}
          onChange={(e) => setPaymentUrl(e.target.value)}
          placeholder="https://paystack.com/pay/..."
          hint="Paystack, Flutterwave, or bank payment page shown as a Donate online button on the public appeal page."
        />
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Create appeal
          </Button>
        </div>
      </form>
    </Modal>
  );
}
