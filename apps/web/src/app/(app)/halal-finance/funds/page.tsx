'use client';

import {
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { ISLAMIC_FUND_TYPES, type IslamicFundType } from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, apiFile, saveFile } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { ExportRows, nairaCell } from '@/components/list-export';

interface FundsOverview {
  funds: Array<{
    id: string;
    code: string;
    name: string;
    fund_type: string;
    purpose: string;
    restricted: boolean;
    opening_balance_kobo: string;
    current_balance_kobo: string;
  }>;
  donors: Array<{ id: string; donor_type: string; name: string; anonymous: boolean }>;
  campaigns: Array<{
    id: string;
    fund_name: string;
    name: string;
    target_amount_kobo: string;
    raised_kobo: string;
    start_date: string;
    status: string;
  }>;
  donations: Array<{
    id: string;
    receipt_no: string;
    fund_name: string;
    donor_name: string;
    amount_kobo: string;
    donation_date: string;
    method: string;
  }>;
}

const today = () => new Date().toISOString().slice(0, 10);

export default function FundsAndDonationsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<FundsOverview>('/islamic/funds');

  const [fundOpen, setFundOpen] = useState(false);
  const [fCode, setFCode] = useState('');
  const [fName, setFName] = useState('');
  const [fType, setFType] = useState<IslamicFundType>('sadaqah');
  const [fPurpose, setFPurpose] = useState('');
  const [fRestricted, setFRestricted] = useState(true);

  const [donorOpen, setDonorOpen] = useState(false);
  const [dName, setDName] = useState('');
  const [dType, setDType] = useState<'individual' | 'organisation'>('individual');
  const [dAnon, setDAnon] = useState(false);

  const [donOpen, setDonOpen] = useState(false);
  const [donFundId, setDonFundId] = useState('');
  const [donDonorId, setDonDonorId] = useState('');
  const [donAmt, setDonAmt] = useState('');
  const [donDate, setDonDate] = useState(today());

  const [busy, setBusy] = useState(false);

  const refresh = () => qc.invalidateQueries();

  const createFund = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/islamic/funds', {
        method: 'POST',
        body: {
          code: fCode.toUpperCase(),
          name: fName,
          fundType: fType,
          purpose: fPurpose,
          restricted: fRestricted,
          openingBalanceKobo: '0',
        },
      });
      await refresh();
      toast('Fund created', 'success');
      setFundOpen(false);
      setFCode('');
      setFName('');
      setFPurpose('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const createDonor = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/islamic/donors', {
        method: 'POST',
        body: { donorType: dType, name: dName, anonymous: dAnon },
      });
      await refresh();
      toast('Donor saved', 'success');
      setDonorOpen(false);
      setDName('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const recordDonation = async (e: FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(donAmt);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid amount.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/islamic/donations', {
        method: 'POST',
        body: {
          fundId: donFundId || q.data?.funds[0]?.id,
          donorId: donDonorId || undefined,
          amountKobo: kobo.toString(),
          donationDate: donDate,
          method: 'bank_transfer',
        },
      });
      await refresh();
      toast('Donation recorded & receipt generated', 'success');
      setDonOpen(false);
      setDonAmt('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const downloadReceipt = async (id: string, no: string) => {
    try {
      const f = await apiFile(`/islamic/donations/${id}/receipt.pdf`);
      saveFile(f.blob, `${no}.pdf`);
    } catch (err) {
      toast((err as Error).message, 'danger');
    }
  };

  const d = q.data;

  return (
    <>
      <PageHead
        title="Funds, Donors & Donations"
        sub="Manage restricted and unrestricted Islamic funds, donors, campaigns, and digital PDF receipts."
        actions={
          <div className="actions">
            <ExportRows
              label="Export funds"
              fileName="funds"
              rows={q.data?.funds}
              columns={[
                { title: 'Code', value: (r) => r.code },
                { title: 'Fund', value: (r) => r.name },
                { title: 'Type', value: (r) => r.fund_type },
                { title: 'Purpose', value: (r) => r.purpose },
                { title: 'Restricted', value: (r) => (r.restricted ? 'Yes' : 'No') },
                { title: 'Opening balance', value: (r) => nairaCell(r.opening_balance_kobo) },
                { title: 'Balance', value: (r) => nairaCell(r.current_balance_kobo) },
              ]}
            />
            <ExportRows
              label="Export donations"
              fileName="donations"
              rows={q.data?.donations}
              columns={[
                { title: 'Receipt', value: (r) => r.receipt_no },
                { title: 'Date', value: (r) => r.donation_date },
                { title: 'Donor', value: (r) => r.donor_name },
                { title: 'Fund', value: (r) => r.fund_name },
                { title: 'Method', value: (r) => r.method },
                { title: 'Amount', value: (r) => nairaCell(r.amount_kobo) },
              ]}
            />
            {can('islamic:fund:create') && (
              <Button variant="secondary" onClick={() => setFundOpen(true)}>
                New Fund
              </Button>
            )}
            {can('islamic:donation:create') && (
              <>
                <Button variant="secondary" onClick={() => setDonorOpen(true)}>
                  New Donor
                </Button>
                <Button
                  onClick={() => {
                    setDonFundId(d?.funds[0]?.id ?? '');
                    setDonOpen(true);
                  }}
                >
                  Record Donation
                </Button>
              </>
            )}
          </div>
        }
      />

      {q.isLoading && (
        <Card>
          <Skeleton />
        </Card>
      )}

      {d && (
        <>
          <Card title="Funds Register">
            {d.funds.length === 0 ? (
              <EmptyState icon="hand-coins" title="No funds configured">
                Create Sadaqah, Zakah, Waqf, or Qard Hasan funds to track restricted balances.
              </EmptyState>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Name &amp; Purpose</th>
                      <th>Type</th>
                      <th>Restriction</th>
                      <th className="num-col">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.funds.map((f) => (
                      <tr key={f.id}>
                        <td className="num">
                          <strong>{f.code}</strong>
                        </td>
                        <td>
                          <div>{f.name}</div>
                          <div className="small muted">{f.purpose}</div>
                        </td>
                        <td>{f.fund_type.replace(/_/g, ' ')}</td>
                        <td>
                          <Badge tone={f.restricted ? 'warning' : 'success'}>
                            {f.restricted ? 'Restricted' : 'Unrestricted'}
                          </Badge>
                        </td>
                        <td className="num num-col">{formatNaira(f.current_balance_kobo)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Recent Donations & Receipts">
            {d.donations.length === 0 ? (
              <p className="small muted">No donations recorded yet.</p>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Receipt</th>
                      <th>Date</th>
                      <th>Donor</th>
                      <th>Fund</th>
                      <th className="num-col">Amount</th>
                      <th className="num-col">PDF</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.donations.map((dn) => (
                      <tr key={dn.id}>
                        <td className="num">
                          <strong>{dn.receipt_no}</strong>
                        </td>
                        <td className="num">{dn.donation_date}</td>
                        <td>{dn.donor_name}</td>
                        <td>{dn.fund_name}</td>
                        <td className="num num-col">{formatNaira(dn.amount_kobo)}</td>
                        <td className="num-col">
                          <Button
                            small
                            variant="secondary"
                            onClick={() => downloadReceipt(dn.id, dn.receipt_no)}
                          >
                            Receipt PDF
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      <Modal open={fundOpen} onClose={() => setFundOpen(false)} title="Create Fund">
        <form onSubmit={createFund} style={{ display: 'grid', gap: 12 }}>
          <div className="form-row">
            <TextField
              label="Code"
              required
              value={fCode}
              onChange={(e) => setFCode(e.target.value)}
              placeholder="SAD-01"
            />
            <SelectField
              label="Fund type"
              value={fType}
              onChange={(e) => setFType(e.target.value as IslamicFundType)}
            >
              {ISLAMIC_FUND_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, ' ')}
                </option>
              ))}
            </SelectField>
          </div>
          <TextField
            label="Fund name"
            required
            value={fName}
            onChange={(e) => setFName(e.target.value)}
          />
          <TextField
            label="Purpose"
            required
            value={fPurpose}
            onChange={(e) => setFPurpose(e.target.value)}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={fRestricted}
              onChange={(e) => setFRestricted(e.target.checked)}
            />
            <span>Restricted fund (may only be spent on its stated purpose)</span>
          </label>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setFundOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create fund
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={donorOpen} onClose={() => setDonorOpen(false)} title="Add Donor">
        <form onSubmit={createDonor} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Donor type"
            value={dType}
            onChange={(e) => setDType(e.target.value as 'individual' | 'organisation')}
          >
            <option value="individual">Individual</option>
            <option value="organisation">Organisation</option>
          </SelectField>
          <TextField
            label="Name"
            required
            value={dName}
            onChange={(e) => setDName(e.target.value)}
          />
          <label className="check">
            <input type="checkbox" checked={dAnon} onChange={(e) => setDAnon(e.target.checked)} />
            <span>Keep donor anonymous in restricted lists</span>
          </label>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDonorOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save donor
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={donOpen} onClose={() => setDonOpen(false)} title="Record Donation">
        <form onSubmit={recordDonation} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Fund"
            required
            value={donFundId}
            onChange={(e) => setDonFundId(e.target.value)}
          >
            {(d?.funds ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} ({f.code})
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Donor (optional)"
            value={donDonorId}
            onChange={(e) => setDonDonorId(e.target.value)}
          >
            <option value="">General / Walk-in</option>
            {(d?.donors ?? []).map((dn) => (
              <option key={dn.id} value={dn.id}>
                {dn.name}
              </option>
            ))}
          </SelectField>
          <div className="form-row">
            <MoneyField
              label="Amount"
              required
              value={donAmt}
              onChange={(e) => setDonAmt(e.target.value)}
            />
            <TextField
              label="Date"
              type="date"
              required
              value={donDate}
              onChange={(e) => setDonDate(e.target.value)}
            />
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDonOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Record donation
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
