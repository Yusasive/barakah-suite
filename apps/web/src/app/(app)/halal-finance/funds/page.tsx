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
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { ExportRows, nairaCell } from '@/components/list-export';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface ZakahFoundation {
  id: string;
  name: string;
  registration_no: string | null;
  email: string | null;
  phone: string | null;
  bank_name: string;
  bank_account_no: string;
  bank_account_name: string;
  status: string;
  focus?: 'zakah' | 'waqf' | 'zakah_waqf';
  description?: string | null;
  location?: string | null;
  is_featured?: boolean;
}

const FOCUS_LABEL: Record<string, string> = {
  zakah: 'Zakah',
  waqf: 'Waqf',
  zakah_waqf: 'Zakah & Waqf',
};

interface ZakahRemittance {
  id: string;
  assessment_no: string | null;
  foundation_id: string;
  foundation_name: string;
  amount_kobo: string;
  method: string;
  payment_date: string;
  hijri_year: number;
  evidence_reference: string | null;
  status: string;
  decision_note: string | null;
  created_at: string;
}

const today = () => new Date().toISOString().slice(0, 10);

export default function ChooseFoundationPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();

  const fq = useApi<{ foundations: ZakahFoundation[] }>('/islamic/zakah/foundations');
  const rq = useApi<{ remittances: ZakahRemittance[] }>('/islamic/zakah/remittances');

  const [selected, setSelected] = useState<ZakahFoundation | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'bank_transfer' | 'cash' | 'cheque'>('bank_transfer');
  const [paymentDate, setPaymentDate] = useState(today());
  const [hijriYear, setHijriYear] = useState('1448');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    const kobo = parseNairaToKobo(amount);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid amount.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/islamic/zakah/remittances', {
        method: 'POST',
        body: {
          foundationId: selected.id,
          amountKobo: kobo.toString(),
          method,
          paymentDate,
          hijriYear: Number(hijriYear) || 1448,
          evidenceReference: evidenceRef.trim() || undefined,
        },
      });
      await qc.invalidateQueries();
      toast(`Remittance recorded for ${selected.name}`, 'success');
      setSelected(null);
      setAmount('');
      setEvidenceRef('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const foundations = fq.data?.foundations ?? [];
  const remittances = rq.data?.remittances ?? [];

  return (
    <>
      <PageHead
        title="Choose Zakah & Waqf Foundation"
        sub="Select an accredited Zakah and Waqf foundation to remit your company's Zakah or charitable contributions, and track verification status."
        actions={
          <ExportRows
            label="Export remittances"
            fileName="zakah-waqf-remittances"
            rows={remittances}
            columns={[
              { title: 'Reference', value: (r) => r.assessment_no ?? '' },
              { title: 'Date', value: (r) => r.payment_date },
              { title: 'Foundation', value: (r) => r.foundation_name },
              { title: 'Method', value: (r) => r.method },
              { title: 'Amount', value: (r) => nairaCell(r.amount_kobo) },
              { title: 'Evidence Ref', value: (r) => r.evidence_reference ?? '' },
              { title: 'Status', value: (r) => r.status },
            ]}
          />
        }
      />

      <div style={{ display: 'grid', gap: 16 }}>
        <Card title="Accredited Zakah & Waqf Foundations">
          {fq.isLoading ? (
            <Skeleton lines={4} />
          ) : foundations.length === 0 ? (
            <EmptyState icon="heart-handshake" title="No accredited foundations listed yet">
              Accredited Zakah and Waqf foundations added by the Barakah Admin Console will appear
              here.
            </EmptyState>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
                gap: 14,
              }}
            >
              {foundations.map((f) => (
                <div
                  key={f.id}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 10,
                    padding: 14,
                    display: 'grid',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: 8,
                    }}
                  >
                    <strong>{f.name}</strong>
                    <span className="actions" style={{ gap: 6 }}>
                      {f.is_featured && <Badge tone="warning">Featured</Badge>}
                      <Badge tone="success">Accredited</Badge>
                    </span>
                  </div>
                  {f.focus && (
                    <div className="small muted">
                      {FOCUS_LABEL[f.focus]}
                      {f.location ? ` · ${f.location}` : ''}
                    </div>
                  )}
                  {f.description && <div className="small">{f.description}</div>}
                  {f.registration_no && (
                    <div className="small muted">CAC / Reg: {f.registration_no}</div>
                  )}
                  <div className="small">
                    <strong>{f.bank_name}</strong> · <code>{f.bank_account_no}</code>
                    <div className="muted">{f.bank_account_name}</div>
                  </div>
                  {(f.email || f.phone) && (
                    <div className="small muted">
                      {[f.email, f.phone].filter(Boolean).join(' · ')}
                    </div>
                  )}
                  {can('islamic:zakah:create') && (
                    <div style={{ marginTop: 4 }}>
                      <Button small onClick={() => setSelected(f)}>
                        Select &amp; remit
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Your Remittances to Foundations">
          {rq.isLoading ? (
            <Skeleton lines={4} />
          ) : remittances.length === 0 ? (
            <EmptyState icon="hand-coins" title="No remittances recorded yet">
              Choose an accredited Zakah &amp; Waqf foundation above to record a remittance.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Foundation</th>
                    <th>Method &amp; Ref</th>
                    <th className="num-col">Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {remittances.map((r) => (
                    <tr key={r.id}>
                      <td className="small">{r.payment_date}</td>
                      <td>
                        <strong>{r.foundation_name}</strong>
                        {r.assessment_no && (
                          <div className="small muted">
                            <code>{r.assessment_no}</code>
                          </div>
                        )}
                      </td>
                      <td className="small">
                        <span style={{ textTransform: 'capitalize' }}>
                          {r.method.replace('_', ' ')}
                        </span>
                        {r.evidence_reference && (
                          <div className="muted">Ref: {r.evidence_reference}</div>
                        )}
                      </td>
                      <td className="num num-col">{formatNaira(r.amount_kobo)}</td>
                      <td>
                        <StatusBadge status={r.status} />
                        {r.decision_note && <div className="small muted">{r.decision_note}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={`Remit to ${selected?.name ?? ''}`}
      >
        {selected && (
          <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
            <Alert tone="info">
              Transfer to <strong>{selected.bank_name}</strong> ·{' '}
              <code>{selected.bank_account_no}</code> ({selected.bank_account_name}), then record
              your transfer reference below for verification.
            </Alert>
            <MoneyField
              label="Amount (₦)"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <div className="form-row">
              <SelectField
                label="Payment method"
                value={method}
                onChange={(e) => setMethod(e.target.value as 'bank_transfer' | 'cash' | 'cheque')}
              >
                <option value="bank_transfer">Bank transfer</option>
                <option value="cheque">Cheque</option>
                <option value="cash">Cash</option>
              </SelectField>
              <TextField
                label="Payment date"
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
              />
            </div>
            <div className="form-row">
              <TextField
                label="Hijri year"
                type="number"
                value={hijriYear}
                onChange={(e) => setHijriYear(e.target.value)}
              />
              <TextField
                label="Bank transfer / receipt reference"
                value={evidenceRef}
                onChange={(e) => setEvidenceRef(e.target.value)}
                placeholder="e.g. FT2612080012"
              />
            </div>
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button type="button" variant="secondary" onClick={() => setSelected(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Record remittance
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
