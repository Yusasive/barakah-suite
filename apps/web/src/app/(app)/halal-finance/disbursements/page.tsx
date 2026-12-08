'use client';

import {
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
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface DisbursementsData {
  beneficiaries: Array<{
    id: string;
    name: string;
    category: string;
    phone: string | null;
    household_size: number | null;
    status: string;
  }>;
  disbursements: Array<{
    id: string;
    disbursement_no: string;
    fund_name: string;
    beneficiary_name: string;
    amount_kobo: string;
    purpose: string;
    disbursement_date: string;
    status: string;
    requested_by: string;
  }>;
}

interface FundsLite {
  funds: Array<{ id: string; name: string; current_balance_kobo: string }>;
}

const today = () => new Date().toISOString().slice(0, 10);

export default function DisbursementsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can, state } = useSession();
  const userId = state.status === 'ready' ? state.me.id : '';

  const q = useApi<DisbursementsData>('/islamic/disbursements');
  const fQ = useApi<FundsLite>('/islamic/funds');

  const [benOpen, setBenOpen] = useState(false);
  const [bName, setBName] = useState('');
  const [bCat, setBCat] = useState('faqir');
  const [bPhone, setBPhone] = useState('');

  const [disOpen, setDisOpen] = useState(false);
  const [dFund, setDFund] = useState('');
  const [dBen, setDBen] = useState('');
  const [dAmt, setDAmt] = useState('');
  const [dPurpose, setDPurpose] = useState('');
  const [dDate, setDDate] = useState(today());
  const [busy, setBusy] = useState(false);

  const refresh = () => qc.invalidateQueries();

  const addBeneficiary = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/islamic/beneficiaries', {
        method: 'POST',
        body: { name: bName, category: bCat, phone: bPhone.trim() || undefined },
      });
      await refresh();
      toast('Beneficiary added', 'success');
      setBenOpen(false);
      setBName('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const requestDisbursement = async (e: FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(dAmt);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid amount.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/islamic/disbursements', {
        method: 'POST',
        body: {
          fundId: dFund || fQ.data?.funds[0]?.id,
          beneficiaryId: dBen || q.data?.beneficiaries[0]?.id,
          amountKobo: kobo.toString(),
          purpose: dPurpose,
          disbursementDate: dDate,
          method: 'bank_transfer',
        },
      });
      await refresh();
      toast('Disbursement submitted for approval', 'success');
      setDisOpen(false);
      setDAmt('');
      setDPurpose('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const decide = async (id: string, decision: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await api(`/islamic/disbursements/${id}/decide`, { method: 'POST', body: { decision } });
      await refresh();
      toast(`Disbursement ${decision}`, 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const pay = async (id: string) => {
    setBusy(true);
    try {
      await api(`/islamic/disbursements/${id}/pay`, { method: 'POST' });
      await refresh();
      toast('Disbursement paid and posted to ledger', 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const d = q.data;

  return (
    <>
      <PageHead
        title="Beneficiaries & Fund Disbursements"
        sub="Maintain eligible beneficiaries and enforce fund-balance checks with separation-of-duties disbursement approvals."
        actions={
          can('islamic:disbursement:create') && (
            <div className="actions">
              <Button variant="secondary" onClick={() => setBenOpen(true)}>
                New Beneficiary
              </Button>
              <Button
                onClick={() => {
                  setDFund(fQ.data?.funds[0]?.id ?? '');
                  setDBen(d?.beneficiaries[0]?.id ?? '');
                  setDisOpen(true);
                }}
              >
                Request Disbursement
              </Button>
            </div>
          )
        }
      />

      {q.isLoading && (
        <Card>
          <Skeleton />
        </Card>
      )}

      {d && (
        <>
          <Card title="Disbursements">
            {d.disbursements.length === 0 ? (
              <EmptyState icon="hand-coins" title="No disbursements yet">
                Request a fund disbursement to an eligible beneficiary.
              </EmptyState>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Ref</th>
                      <th>Fund</th>
                      <th>Beneficiary</th>
                      <th className="num-col">Amount</th>
                      <th>Status</th>
                      <th className="num-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.disbursements.map((row) => (
                      <tr key={row.id}>
                        <td className="num">
                          <strong>{row.disbursement_no}</strong>
                        </td>
                        <td>{row.fund_name}</td>
                        <td>
                          <div>{row.beneficiary_name}</div>
                          <div className="small muted">{row.purpose}</div>
                        </td>
                        <td className="num num-col">{formatNaira(row.amount_kobo)}</td>
                        <td>
                          <StatusBadge status={row.status} />
                        </td>
                        <td className="num-col">
                          <RowActions
                            title={row.disbursement_no}
                            sub={row.beneficiary_name}
                            actions={[
                              {
                                label: 'Approve',
                                hidden: !(
                                  row.status === 'pending_approval' &&
                                  can('islamic:disbursement:approve') &&
                                  row.requested_by !== userId
                                ),
                                onSelect: () => decide(row.id, 'approved'),
                              },
                              {
                                label: 'Reject',
                                danger: true,
                                hidden: !(
                                  row.status === 'pending_approval' &&
                                  can('islamic:disbursement:approve') &&
                                  row.requested_by !== userId
                                ),
                                onSelect: () => decide(row.id, 'rejected'),
                              },
                              {
                                label: 'Pay',
                                hidden: !(
                                  row.status === 'approved' && can('islamic:disbursement:approve')
                                ),
                                onSelect: () => pay(row.id),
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

          <Card title={`Beneficiaries (${d.beneficiaries.length})`}>
            {d.beneficiaries.length === 0 ? (
              <p className="small muted">No beneficiaries registered.</p>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Asnaf / Category</th>
                      <th>Phone</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.beneficiaries.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <strong>{b.name}</strong>
                        </td>
                        <td>{b.category.replace(/_/g, ' ')}</td>
                        <td>{b.phone ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      <Modal open={benOpen} onClose={() => setBenOpen(false)} title="Register Beneficiary">
        <form onSubmit={addBeneficiary} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Full name"
            required
            value={bName}
            onChange={(e) => setBName(e.target.value)}
          />
          <SelectField label="Category" value={bCat} onChange={(e) => setBCat(e.target.value)}>
            {[
              'faqir',
              'miskin',
              'amil',
              'muallaf',
              'riqab',
              'gharimin',
              'fisabilillah',
              'ibn_sabil',
              'general_welfare',
            ].map((c) => (
              <option key={c} value={c}>
                {c.replace(/_/g, ' ')}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Phone (optional)"
            value={bPhone}
            onChange={(e) => setBPhone(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setBenOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save beneficiary
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={disOpen} onClose={() => setDisOpen(false)} title="Request Disbursement">
        <form onSubmit={requestDisbursement} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Fund"
            required
            value={dFund}
            onChange={(e) => setDFund(e.target.value)}
          >
            {(fQ.data?.funds ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} ({formatNaira(f.current_balance_kobo)})
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Beneficiary"
            required
            value={dBen}
            onChange={(e) => setDBen(e.target.value)}
          >
            {(d?.beneficiaries ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </SelectField>
          <div className="form-row">
            <MoneyField
              label="Amount"
              required
              value={dAmt}
              onChange={(e) => setDAmt(e.target.value)}
            />
            <TextField
              label="Date"
              type="date"
              required
              value={dDate}
              onChange={(e) => setDDate(e.target.value)}
            />
          </div>
          <TextField
            label="Purpose"
            required
            value={dPurpose}
            onChange={(e) => setDPurpose(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDisOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Submit request
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
