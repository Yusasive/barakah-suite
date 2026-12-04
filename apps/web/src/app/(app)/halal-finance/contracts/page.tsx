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
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface HalalContract {
  id: string;
  contract_no: string;
  title: string;
  contract_type: string;
  counterparty_name: string;
  amount_kobo: string;
  start_date: string;
  end_date: string | null;
  terms_summary: string;
  shariah_reviewed: boolean;
  status: 'draft' | 'under_review' | 'approved' | 'active' | 'completed' | 'terminated';
}

const today = () => new Date().toISOString().slice(0, 10);

export default function HalalContractsPage() {
  const toast = useToast();
  const [contracts, setContracts] = useState<HalalContract[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [title, setTitle] = useState('');
  const [contractType, setContractType] = useState('murabahah');
  const [counterpartyName, setCounterpartyName] = useState('');
  const [amount, setAmount] = useState('');
  const [startDate, setStartDate] = useState(today());
  const [endDate, setEndDate] = useState('');
  const [termsSummary, setTermsSummary] = useState('');

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await api<{ contracts: HalalContract[] }>('/islamic/contracts');
      setContracts(res.contracts);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const kobo = parseNairaToKobo(amount);
    if (kobo === null) {
      toast('Enter a valid contract value', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/islamic/contracts', {
        method: 'POST',
        body: {
          title: title.trim(),
          contractType,
          counterpartyName: counterpartyName.trim(),
          amountKobo: kobo.toString(),
          startDate,
          endDate: endDate || undefined,
          termsSummary: termsSummary.trim(),
        },
      });
      toast('Halal contract drafted', 'success');
      setOpen(false);
      setTitle('');
      setCounterpartyName('');
      setAmount('');
      setTermsSummary('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function update(
    id: string,
    patch: { status?: HalalContract['status']; shariahReviewed?: boolean },
    msg: string,
  ) {
    setBusy(true);
    try {
      await api(`/islamic/contracts/${id}`, { method: 'PATCH', body: patch });
      toast(msg, 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Halal Contracts Register"
        sub="Manage Murabahah, Ijarah, Mudarabah, Musharakah, Istisna, Salam, Wakalah, and Qard Hasan agreements with Shariah review sign-off."
        actions={<Button onClick={() => setOpen(true)}>New Halal contract</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && <Skeleton lines={5} />}

      {!loading && contracts.length === 0 && (
        <EmptyState title="No Halal contracts registered">
          Draft your first Islamic commercial contract to track terms and Shariah review.
        </EmptyState>
      )}

      {!loading && contracts.length > 0 && (
        <Card>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Ref</th>
                  <th>Agreement</th>
                  <th>Type</th>
                  <th>Counterparty</th>
                  <th className="num">Value</th>
                  <th>Shariah Review</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {contracts.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <code>{c.contract_no}</code>
                    </td>
                    <td>
                      <strong>{c.title}</strong>
                      <div className="small muted">{c.terms_summary.slice(0, 70)}</div>
                    </td>
                    <td>
                      <Badge tone="info">{c.contract_type}</Badge>
                    </td>
                    <td>{c.counterparty_name}</td>
                    <td className="num num-col">{formatNaira(c.amount_kobo)}</td>
                    <td>
                      <Badge tone={c.shariah_reviewed ? 'success' : 'warning'}>
                        {c.shariah_reviewed ? 'Reviewed' : 'Pending Review'}
                      </Badge>
                    </td>
                    <td>
                      <StatusBadge status={c.status} />
                    </td>
                    <td>
                      <div className="actions">
                        {!c.shariah_reviewed && (
                          <Button
                            small
                            variant="secondary"
                            disabled={busy}
                            onClick={() =>
                              void update(
                                c.id,
                                { shariahReviewed: true, status: 'approved' },
                                'Marked Shariah reviewed & approved',
                              )
                            }
                          >
                            Approve review
                          </Button>
                        )}
                        {c.status === 'approved' && (
                          <Button
                            small
                            disabled={busy}
                            onClick={() => void update(c.id, { status: 'active' }, 'Activated')}
                          >
                            Activate
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Draft Halal commercial contract">
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Contract title"
            required
            placeholder="e.g. Murabahah Raw Material Supply"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <SelectField
            label="Contract structure"
            value={contractType}
            onChange={(e) => setContractType(e.target.value)}
          >
            <option value="murabahah">Murabahah (Cost-Plus Sale)</option>
            <option value="ijarah">Ijarah (Asset Lease)</option>
            <option value="mudarabah">Mudarabah (Profit Sharing)</option>
            <option value="musharakah">Musharakah (Joint Venture)</option>
            <option value="istisna">Istisna (Manufacturing)</option>
            <option value="salam">Salam (Forward Purchase)</option>
            <option value="wakalah">Wakalah (Agency)</option>
            <option value="qard_hasan">Qard Hasan (Benevolent Loan)</option>
          </SelectField>
          <TextField
            label="Counterparty name"
            required
            value={counterpartyName}
            onChange={(e) => setCounterpartyName(e.target.value)}
          />
          <MoneyField
            label="Principal / Contract Value"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <div className="form-row">
            <TextField
              label="Start date"
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
            <TextField
              label="End date (optional)"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
          <TextAreaField
            label="Key commercial & Shariah terms"
            required
            rows={3}
            value={termsSummary}
            onChange={(e) => setTermsSummary(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save contract draft
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
