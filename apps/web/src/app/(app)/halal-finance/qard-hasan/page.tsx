'use client';

import {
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
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { ExportRows, nairaCell } from '@/components/list-export';

interface QardData {
  loans: Array<{
    id: string;
    loan_no: string;
    employee_id?: string | null;
    employee_name?: string | null;
    staff_no?: string | null;
    beneficiary_name: string;
    principal_kobo: string;
    repaid_kobo: string;
    tenure_months: number;
    disbursed_date: string;
    first_due_date: string;
    monthly_repayment_kobo: string | null;
    deduct_via_payroll: boolean;
    purpose: string;
    status: string;
  }>;
  staff: Array<{
    id: string;
    full_name: string;
    staff_no: string;
  }>;
}

const today = () => new Date().toISOString().slice(0, 10);

export default function QardHasanPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<QardData>('/islamic/qard-hasan');

  const [loanOpen, setLoanOpen] = useState(false);
  const [employeeId, setEmployeeId] = useState('');
  const [principal, setPrincipal] = useState('');
  const [monthly, setMonthly] = useState('');
  const [viaPayroll, setViaPayroll] = useState(true);
  const [paidOutBy, setPaidOutBy] = useState<'bank_transfer' | 'cash'>('bank_transfer');
  const [disbursedDate, setDisbursedDate] = useState(today());
  const [firstDueDate, setFirstDueDate] = useState(today());
  const [purpose, setPurpose] = useState('');

  // How many months the repayment rate takes to cover the principal, shown as the user types.
  const principalKobo = parseNairaToKobo(principal);
  const monthlyKobo = parseNairaToKobo(monthly);
  const months =
    principalKobo && monthlyKobo && monthlyKobo > 0n
      ? Number((principalKobo + monthlyKobo - 1n) / monthlyKobo)
      : null;

  const [repayTarget, setRepayTarget] = useState<QardData['loans'][number] | null>(null);
  const [repayAmt, setRepayAmt] = useState('');
  const [repayDate, setRepayDate] = useState(today());
  const [busy, setBusy] = useState(false);

  const refresh = () => qc.invalidateQueries();

  const createLoan = async (e: FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(principal);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid principal amount.', 'danger');
      return;
    }
    if (!monthlyKobo || monthlyKobo <= 0n) {
      toast('Enter the monthly repayment.', 'danger');
      return;
    }
    if (monthlyKobo > kobo) {
      toast('The monthly repayment cannot be more than the amount lent.', 'danger');
      return;
    }
    if (months !== null && months > 120) {
      toast('At this monthly repayment the loan would take more than 120 months.', 'danger');
      return;
    }
    if (firstDueDate < disbursedDate) {
      toast('Repayment cannot start before the loan is given.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/islamic/qard-hasan', {
        method: 'POST',
        body: {
          employeeId: employeeId || q.data?.staff[0]?.id,
          principalKobo: kobo.toString(),
          monthlyRepaymentKobo: monthlyKobo.toString(),
          disbursedDate,
          firstDueDate,
          purpose,
          deductViaPayroll: viaPayroll,
          disbursementMethod: paidOutBy,
        },
      });
      await refresh();
      toast('Qard Hasan loan created with 0% profit', 'success');
      setLoanOpen(false);
      setPrincipal('');
      setMonthly('');
      setViaPayroll(true);
      setPurpose('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const recordRepay = async (e: FormEvent) => {
    e.preventDefault();
    if (!repayTarget) return;
    const kobo = parseNairaToKobo(repayAmt);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid amount.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api(`/islamic/qard-hasan/${repayTarget.id}/repayments`, {
        method: 'POST',
        body: {
          amountKobo: kobo.toString(),
          paidDate: repayDate,
          method: 'bank_transfer',
        },
      });
      await refresh();
      toast('Repayment recorded', 'success');
      setRepayTarget(null);
      setRepayAmt('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const loans = q.data?.loans ?? [];

  return (
    <>
      <PageHead
        title="Qard Hasan (Benevolent Lending)"
        sub="Zero-interest, zero-fee benevolent loans with clear repayment schedules."
        actions={
          <div className="actions">
            <ExportRows
              fileName="qard-hasan-loans"
              rows={q.data?.loans}
              columns={[
                { title: 'Loan', value: (r) => r.loan_no },
                { title: 'Staff', value: (r) => r.beneficiary_name },
                { title: 'Disbursed', value: (r) => r.disbursed_date },
                { title: 'Tenure (months)', value: (r) => r.tenure_months },
                {
                  title: 'Monthly repayment',
                  value: (r) =>
                    r.monthly_repayment_kobo ? nairaCell(r.monthly_repayment_kobo) : '',
                },
                { title: 'Repayment starts', value: (r) => r.first_due_date },
                { title: 'Payroll deduction', value: (r) => (r.deduct_via_payroll ? 'Yes' : 'No') },
                { title: 'Principal', value: (r) => nairaCell(r.principal_kobo) },
                { title: 'Repaid', value: (r) => nairaCell(r.repaid_kobo) },
                {
                  title: 'Outstanding',
                  value: (r) => nairaCell(String(BigInt(r.principal_kobo) - BigInt(r.repaid_kobo))),
                },
                { title: 'Purpose', value: (r) => r.purpose },
                { title: 'Status', value: (r) => r.status },
              ]}
            />
            {can('islamic:qard_hasan:create') && (
              <Button
                onClick={() => {
                  setEmployeeId(q.data?.staff[0]?.id ?? '');
                  setLoanOpen(true);
                }}
              >
                Issue Qard Hasan Loan
              </Button>
            )}
          </div>
        }
      />

      <Alert tone="info">
        Qard Hasan carries strictly 0% interest and zero administrative fees; only the principal is
        repayable. For staff, the monthly repayment is deducted from each regular payroll run from
        the month repayment starts, and recorded against the loan when the run is approved.
      </Alert>

      {q.isLoading && (
        <Card>
          <Skeleton />
        </Card>
      )}

      {!q.isLoading && (
        <Card title="Benevolent Loans">
          {loans.length === 0 ? (
            <EmptyState icon="hand-coins" title="No Qard Hasan loans issued" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Loan #</th>
                    <th>Staff</th>
                    <th className="num-col">Principal</th>
                    <th className="num-col">Monthly</th>
                    <th>Starts</th>
                    <th className="num-col">Repaid</th>
                    <th className="num-col">Outstanding</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {loans.map((l) => {
                    const out = BigInt(l.principal_kobo) - BigInt(l.repaid_kobo);
                    return (
                      <tr key={l.id}>
                        <td className="num">
                          <strong>{l.loan_no}</strong>
                        </td>
                        <td>
                          <div>{l.beneficiary_name}</div>
                          <div className="small muted">{l.purpose}</div>
                        </td>
                        <td className="num num-col">{formatNaira(l.principal_kobo)}</td>
                        <td className="num num-col">
                          {l.monthly_repayment_kobo ? formatNaira(l.monthly_repayment_kobo) : ''}
                          {l.employee_id && (
                            <div className="small muted">
                              {l.deduct_via_payroll ? 'From payroll' : 'Paid directly'}
                            </div>
                          )}
                        </td>
                        <td>{l.first_due_date}</td>
                        <td className="num num-col">{formatNaira(l.repaid_kobo)}</td>
                        <td className="num num-col">{formatNaira(out)}</td>
                        <td>
                          <StatusBadge status={l.status} />
                        </td>
                        <td className="num-col">
                          <RowActions
                            title={l.loan_no}
                            sub={l.beneficiary_name}
                            actions={[
                              {
                                label: 'Record repayment',
                                hidden: !(
                                  l.status === 'active' && can('islamic:qard_hasan:create')
                                ),
                                onSelect: () => setRepayTarget(l),
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Modal open={loanOpen} onClose={() => setLoanOpen(false)} title="Issue Qard Hasan Loan">
        <form onSubmit={createLoan} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Staff member"
            required
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
          >
            {(q.data?.staff ?? []).length === 0 ? (
              <option value="">No active staff found — add staff in HR first</option>
            ) : (
              (q.data?.staff ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} ({s.staff_no})
                </option>
              ))
            )}
          </SelectField>
          <div className="form-row">
            <MoneyField
              label="Principal (0% profit)"
              required
              value={principal}
              onChange={(e) => setPrincipal(e.target.value)}
            />
            <MoneyField
              label="Monthly repayment"
              required
              value={monthly}
              onChange={(e) => setMonthly(e.target.value)}
              hint={months ? `Repaid in ${months} month${months === 1 ? '' : 's'}` : undefined}
            />
          </div>
          <div className="form-row">
            <TextField
              label="Disbursed date"
              type="date"
              required
              value={disbursedDate}
              onChange={(e) => setDisbursedDate(e.target.value)}
            />
            <TextField
              label="Repayment start date"
              type="date"
              required
              min={disbursedDate}
              value={firstDueDate}
              onChange={(e) => setFirstDueDate(e.target.value)}
            />
          </div>
          <SelectField
            label="Paid out by"
            value={paidOutBy}
            onChange={(e) => setPaidOutBy(e.target.value as 'bank_transfer' | 'cash')}
          >
            <option value="bank_transfer">Bank transfer</option>
            <option value="cash">Cash</option>
          </SelectField>
          <label className="check">
            <input
              type="checkbox"
              checked={viaPayroll}
              onChange={(e) => setViaPayroll(e.target.checked)}
            />{' '}
            Deduct the monthly repayment from this staff member&apos;s payroll, starting the month
            repayment starts
          </label>
          <TextField
            label="Purpose"
            required
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setLoanOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Issue loan
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(repayTarget)}
        onClose={() => setRepayTarget(null)}
        title={`Repay ${repayTarget?.loan_no ?? ''}`}
      >
        <form onSubmit={recordRepay} style={{ display: 'grid', gap: 12 }}>
          <MoneyField
            label="Repayment amount"
            required
            value={repayAmt}
            onChange={(e) => setRepayAmt(e.target.value)}
          />
          <TextField
            label="Payment date"
            type="date"
            required
            value={repayDate}
            onChange={(e) => setRepayDate(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setRepayTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save repayment
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
