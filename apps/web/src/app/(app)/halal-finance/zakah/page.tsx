'use client';

import {
  Badge,
  Alert,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  RowActions,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, apiFile, saveFile } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { ExportRows, nairaCell } from '@/components/list-export';

interface ZakahOverview {
  nisabRates: Array<{
    standard: 'gold' | 'silver';
    weight_grams: string;
    price_per_gram_kobo: string;
    nisab_kobo: string;
    effective_date: string;
    source_note: string;
  }>;
  settings: {
    nisab_standard: 'gold' | 'silver';
    calculation_method: string;
    hawl_day_hijri: number;
    hawl_month_hijri: number;
    rate_bps: number;
    accrual_enabled: boolean;
  };
  assessments: Array<{
    id: string;
    assessment_no: string;
    mode: string;
    assessment_date: string;
    hijri_date: string;
    nisab_standard: string;
    nisab_kobo: string;
    zakatable_base_kobo: string;
    zakah_due_kobo: string;
    paid_kobo: string;
    status: string;
  }>;
}

interface ZakahFoundation {
  id: string;
  name: string;
  registration_no: string | null;
  bank_name: string;
  bank_account_no: string;
  bank_account_name: string;
  is_featured?: boolean;
}

interface ZakahRemittance {
  id: string;
  assessment_no: string;
  foundation_name: string;
  amount_kobo: string;
  zakah_due_kobo: string;
  method: string;
  payment_date: string;
  hijri_year: number;
  evidence_reference: string | null;
  status: string;
  decision_note: string | null;
}

const today = () => new Date().toISOString().slice(0, 10);

export default function ZakahPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<ZakahOverview>('/islamic/zakah');
  const fq = useApi<{ foundations: ZakahFoundation[] }>('/islamic/zakah/foundations');
  const rq = useApi<{ remittances: ZakahRemittance[] }>('/islamic/zakah/remittances');

  const [calcOpen, setCalcOpen] = useState(false);
  const [mode, setMode] = useState<'ledger' | 'manual'>('ledger');
  const [standard, setStandard] = useState<'gold' | 'silver'>('gold');
  const [assessmentDate, setAssessmentDate] = useState(today());
  const [cash, setCash] = useState('');
  const [recv, setRecv] = useState('');
  const [inv, setInv] = useState('');
  const [liab, setLiab] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const [payTarget, setPayTarget] = useState<ZakahOverview['assessments'][number] | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(today());
  const [payRecipient, setPayRecipient] = useState('');

  const [remOpen, setRemOpen] = useState(false);
  const [remAssessmentId, setRemAssessmentId] = useState('');
  const [remFoundationId, setRemFoundationId] = useState('');
  const [remAmount, setRemAmount] = useState('');
  const [remMethod, setRemMethod] = useState<'bank_transfer' | 'cash' | 'cheque'>('bank_transfer');
  const [remDate, setRemDate] = useState(today());
  const [remHijriYear, setRemHijriYear] = useState('1448');
  const [remRef, setRemRef] = useState('');

  const canCreate = can('islamic:zakah:create');
  const canApprove = can('islamic:zakah:approve');

  const createAssessment = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        mode,
        assessmentDate,
        nisabStandard: standard,
        overrideReason: reason.trim() || undefined,
      };
      if (mode === 'manual' || cash.trim())
        body.cashAndBankKobo = (parseNairaToKobo(cash || '0') ?? 0n).toString();
      if (mode === 'manual' || recv.trim())
        body.receivablesKobo = (parseNairaToKobo(recv || '0') ?? 0n).toString();
      if (mode === 'manual' || inv.trim())
        body.inventoryKobo = (parseNairaToKobo(inv || '0') ?? 0n).toString();
      if (mode === 'manual' || liab.trim())
        body.deductibleLiabilitiesKobo = (parseNairaToKobo(liab || '0') ?? 0n).toString();
      await api('/islamic/zakah/assessments', { method: 'POST', body });
      await qc.invalidateQueries();
      toast('Zakah assessment created', 'success');
      setCalcOpen(false);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const approve = async (id: string) => {
    setBusy(true);
    try {
      await api(`/islamic/zakah/assessments/${id}/approve`, { method: 'POST' });
      await qc.invalidateQueries();
      toast('Zakah assessment approved', 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const submitRemittance = async (e: FormEvent) => {
    e.preventDefault();
    const amtKobo = parseNairaToKobo(remAmount);
    if (amtKobo === null || amtKobo <= 0n) {
      toast('Enter a valid remittance amount', 'danger');
      return;
    }
    const foundationId = remFoundationId || fq.data?.foundations[0]?.id || '';
    if (!foundationId) {
      toast('Select an accredited foundation', 'danger');
      return;
    }
    const selectedAssessment = q.data?.assessments.find((a) => a.id === remAssessmentId);
    setBusy(true);
    try {
      await api('/islamic/zakah/remittances', {
        method: 'POST',
        body: {
          assessmentId: selectedAssessment?.id || undefined,
          assessmentNo: selectedAssessment?.assessment_no || 'MANUAL-ZAKAH',
          foundationId,
          amountKobo: amtKobo.toString(),
          zakahDueKobo: selectedAssessment?.zakah_due_kobo ?? amtKobo.toString(),
          method: remMethod,
          paymentDate: remDate,
          hijriYear: Number(remHijriYear) || 1448,
          evidenceReference: remRef.trim() || undefined,
        },
      });
      await qc.invalidateQueries();
      toast('Zakah remittance submitted for verification', 'success');
      setRemOpen(false);
      setRemAmount('');
      setRemRef('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const pay = async (e: FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    const kobo = parseNairaToKobo(payAmount);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid amount.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api(`/islamic/zakah/assessments/${payTarget.id}/payments`, {
        method: 'POST',
        body: {
          amountKobo: kobo.toString(),
          paidDate: payDate,
          method: 'bank_transfer',
          recipientName: payRecipient,
        },
      });
      await qc.invalidateQueries();
      toast('Zakah payment recorded and posted to ledger', 'success');
      setPayTarget(null);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const downloadCert = async (id: string, no: string) => {
    try {
      const f = await apiFile(`/islamic/zakah/assessments/${id}/certificate.pdf`);
      saveFile(f.blob, `${no}-certificate.pdf`);
    } catch (err) {
      toast((err as Error).message, 'danger');
    }
  };

  const d = q.data;

  return (
    <>
      <PageHead
        title="Business Zakah Management"
        sub="Calculate net zakatable assets from the ledger or manual entry against live Gold/Silver Nisab benchmarks."
        actions={
          <div className="actions">
            <ExportRows
              fileName="zakah-assessments"
              rows={q.data?.assessments}
              columns={[
                { title: 'Assessment', value: (r) => r.assessment_no },
                { title: 'Date', value: (r) => r.assessment_date },
                { title: 'Hijri date', value: (r) => r.hijri_date },
                { title: 'Mode', value: (r) => r.mode },
                { title: 'Nisab standard', value: (r) => r.nisab_standard },
                { title: 'Nisab', value: (r) => nairaCell(r.nisab_kobo) },
                { title: 'Zakatable base', value: (r) => nairaCell(r.zakatable_base_kobo) },
                { title: 'Zakah due', value: (r) => nairaCell(r.zakah_due_kobo) },
                { title: 'Paid', value: (r) => nairaCell(r.paid_kobo) },
                { title: 'Status', value: (r) => r.status },
              ]}
            />
            {canCreate && <Button onClick={() => setCalcOpen(true)}>New Zakah Assessment</Button>}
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
          <div className="cols-2">
            {d.nisabRates.map((n) => (
              <Card
                key={n.standard}
                title={`${n.standard.toUpperCase()} Nisab Benchmark (${n.weight_grams}g)`}
              >
                <div className="kv">
                  <dt>Nisab threshold</dt>
                  <dd className="num">{formatNaira(n.nisab_kobo)}</dd>
                  <dt>Effective date</dt>
                  <dd className="num">{n.effective_date}</dd>
                  <dt>Source note</dt>
                  <dd className="small muted">{n.source_note}</dd>
                </div>
              </Card>
            ))}
          </div>

          <Alert tone="info">
            Methodology: {d.settings.calculation_method.replace(/_/g, ' ')} at{' '}
            {(d.settings.rate_bps / 100).toFixed(2)}% · Hawl anniversary {d.settings.hawl_day_hijri}
            /{d.settings.hawl_month_hijri} AH · Accrual posting:{' '}
            {d.settings.accrual_enabled ? 'Enabled' : 'Disabled'}.
          </Alert>

          <Card title="Zakah Assessments">
            {d.assessments.length === 0 ? (
              <EmptyState icon="landmark" title="No Zakah assessments yet">
                Run a ledger-backed or manual Zakah assessment to evaluate Nisab eligibility.
              </EmptyState>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Assessment</th>
                      <th>Dates</th>
                      <th className="num-col">Zakatable Base</th>
                      <th className="num-col">Zakah Due</th>
                      <th className="num-col">Paid</th>
                      <th>Status</th>
                      <th className="num-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.assessments.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <strong className="num">{a.assessment_no}</strong>
                          <div className="small muted">
                            {a.mode} · {a.nisab_standard} nisab
                          </div>
                        </td>
                        <td>
                          <div className="num">{a.assessment_date}</div>
                          <div className="small muted">{a.hijri_date}</div>
                        </td>
                        <td className="num num-col">{formatNaira(a.zakatable_base_kobo)}</td>
                        <td className="num num-col">{formatNaira(a.zakah_due_kobo)}</td>
                        <td className="num num-col">{formatNaira(a.paid_kobo)}</td>
                        <td>
                          <StatusBadge status={a.status} />
                        </td>
                        <td className="num-col">
                          <RowActions
                            title={a.assessment_no}
                            actions={[
                              {
                                label: 'Approve',
                                hidden: !(a.status === 'draft' && canApprove),
                                onSelect: () => approve(a.id),
                              },
                              {
                                label: 'Record payment',
                                hidden: !(
                                  (a.status === 'approved' || a.status === 'partly_paid') &&
                                  canCreate
                                ),
                                onSelect: () => {
                                  const rem = BigInt(a.zakah_due_kobo) - BigInt(a.paid_kobo);
                                  setPayTarget(a);
                                  setPayAmount((rem / 100n).toString());
                                  setPayRecipient('');
                                },
                              },
                              {
                                label: 'Certificate PDF',
                                icon: 'file-text',
                                onSelect: () => downloadCert(a.id, a.assessment_no),
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Recognised Zakah Foundations & Remittances">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <p className="small muted" style={{ margin: 0 }}>
                Remit Zakah to an accredited foundation and submit payment evidence for platform
                verification.
              </p>
              {canCreate && (
                <Button small onClick={() => setRemOpen(true)}>
                  Submit foundation remittance
                </Button>
              )}
            </div>
            {fq.data && fq.data.foundations.length > 0 && (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
                {fq.data.foundations.map((f) => (
                  <div
                    key={f.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 8,
                      padding: '8px 12px',
                    }}
                  >
                    <strong>{f.name}</strong>{' '}
                    {f.is_featured && <Badge tone="warning">Featured</Badge>}
                    <div className="small muted">
                      {f.bank_name} · <code>{f.bank_account_no}</code> ({f.bank_account_name})
                    </div>
                  </div>
                ))}
              </div>
            )}
            {rq.data && rq.data.remittances.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Assessment</th>
                      <th>Foundation</th>
                      <th>Date</th>
                      <th>Method</th>
                      <th className="num">Amount</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rq.data.remittances.map((r) => (
                      <tr key={r.id}>
                        <td>{r.assessment_no}</td>
                        <td>{r.foundation_name}</td>
                        <td>
                          {r.payment_date} ({r.hijri_year} AH)
                        </td>
                        <td>
                          {r.method}
                          {r.evidence_reference ? ` · ${r.evidence_reference}` : ''}
                        </td>
                        <td className="num num-col">{formatNaira(r.amount_kobo)}</td>
                        <td>
                          <StatusBadge status={r.status} />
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

      <Modal open={calcOpen} onClose={() => setCalcOpen(false)} title="New Zakah Assessment">
        <form onSubmit={createAssessment} style={{ display: 'grid', gap: 12 }}>
          <div className="form-row">
            <SelectField
              label="Calculation mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as 'ledger' | 'manual')}
            >
              <option value="ledger">Read from Ledger (with optional overrides)</option>
              <option value="manual">Manual figures</option>
            </SelectField>
            <SelectField
              label="Nisab standard"
              value={standard}
              onChange={(e) => setStandard(e.target.value as 'gold' | 'silver')}
            >
              <option value="gold">Gold (85g)</option>
              <option value="silver">Silver (595g)</option>
            </SelectField>
          </div>
          <TextField
            label="Assessment date"
            type="date"
            required
            value={assessmentDate}
            onChange={(e) => setAssessmentDate(e.target.value)}
          />
          <div className="form-row">
            <MoneyField
              label={mode === 'ledger' ? 'Cash & Bank (override optional)' : 'Cash & Bank'}
              value={cash}
              onChange={(e) => setCash(e.target.value)}
            />
            <MoneyField
              label={mode === 'ledger' ? 'Receivables (override optional)' : 'Receivables'}
              value={recv}
              onChange={(e) => setRecv(e.target.value)}
            />
          </div>
          <div className="form-row">
            <MoneyField
              label={mode === 'ledger' ? 'Trading Stock (override optional)' : 'Trading Stock'}
              value={inv}
              onChange={(e) => setInv(e.target.value)}
            />
            <MoneyField
              label={
                mode === 'ledger'
                  ? 'Deductible Liabilities (override optional)'
                  : 'Deductible Liabilities'
              }
              value={liab}
              onChange={(e) => setLiab(e.target.value)}
            />
          </div>
          <TextField
            label="Override / audit note (optional)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setCalcOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Compute &amp; save draft
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(payTarget)}
        onClose={() => setPayTarget(null)}
        title={`Pay Zakah · ${payTarget?.assessment_no ?? ''}`}
      >
        <form onSubmit={pay} style={{ display: 'grid', gap: 12 }}>
          <MoneyField
            label="Amount"
            required
            value={payAmount}
            onChange={(e) => setPayAmount(e.target.value)}
          />
          <TextField
            label="Payment date"
            type="date"
            required
            value={payDate}
            onChange={(e) => setPayDate(e.target.value)}
          />
          <TextField
            label="Recipient / Foundation"
            required
            value={payRecipient}
            onChange={(e) => setPayRecipient(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setPayTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Record payment
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={remOpen}
        onClose={() => setRemOpen(false)}
        title="Submit Zakah Foundation Remittance"
      >
        <form onSubmit={submitRemittance} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Zakah Assessment (optional)"
            value={remAssessmentId}
            onChange={(e) => setRemAssessmentId(e.target.value)}
          >
            <option value="">General / Manual Assessment</option>
            {(q.data?.assessments ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.assessment_no} ({formatNaira(a.zakah_due_kobo)})
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Accredited Foundation"
            required
            value={remFoundationId || fq.data?.foundations[0]?.id || ''}
            onChange={(e) => setRemFoundationId(e.target.value)}
          >
            {(fq.data?.foundations ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
                {f.is_featured ? ' (Featured)' : ''}
              </option>
            ))}
          </SelectField>
          <MoneyField
            label="Remittance Amount"
            required
            value={remAmount}
            onChange={(e) => setRemAmount(e.target.value)}
          />
          <div className="form-row">
            <SelectField
              label="Payment Method"
              value={remMethod}
              onChange={(e) => setRemMethod(e.target.value as 'bank_transfer' | 'cash' | 'cheque')}
            >
              <option value="bank_transfer">Bank Transfer</option>
              <option value="cheque">Cheque</option>
              <option value="cash">Cash</option>
            </SelectField>
            <TextField
              label="Payment Date"
              type="date"
              required
              value={remDate}
              onChange={(e) => setRemDate(e.target.value)}
            />
          </div>
          <div className="form-row">
            <TextField
              label="Hijri Year"
              type="number"
              required
              value={remHijriYear}
              onChange={(e) => setRemHijriYear(e.target.value)}
            />
            <TextField
              label="Evidence / Transfer Reference"
              placeholder="Required for bank transfer/cheque approval"
              value={remRef}
              onChange={(e) => setRemRef(e.target.value)}
            />
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setRemOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Submit remittance
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
