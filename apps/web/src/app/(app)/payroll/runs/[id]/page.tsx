'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  formatNaira,
  Icon,
  Modal,
  Money,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { withFrom } from '@/components/back-link';
import { ConfirmDialog } from '@/components/confirm';
import { api, apiFile, saveFile } from '@/lib/api';
import {
  fmtPeriod,
  RUN_STATUS_TONE,
  type PayrollRunDetail,
  type PayrollRunItem,
} from '@/lib/payroll-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';
import { whatsappUrl } from '@/lib/whatsapp';

export default function PayrollRunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [adjOpen, setAdjOpen] = useState(false);
  const [adjEmpId, setAdjEmpId] = useState('');
  const [adjKind, setAdjKind] = useState<'earning' | 'deduction'>('earning');
  const [adjLabel, setAdjLabel] = useState('');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');

  const [payOpen, setPayOpen] = useState(false);
  const [payAccountId, setPayAccountId] = useState('');
  const [payRef, setPayRef] = useState('');

  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectNote, setRejectNote] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [bankFormat, setBankFormat] = useState<'nibss' | 'gtbank' | 'zenith' | 'access'>('nibss');
  const [inspectSlip, setInspectSlip] = useState<PayrollRunItem | null>(null);

  const q = useApi<PayrollRunDetail>(`/payroll/runs/${id}`);
  const accQ = useApi<{
    accounts: Array<{ id: string; code: string; name: string; subtype: string }>;
  }>('/accounting/accounts');

  const bankAccounts = (accQ.data?.accounts ?? []).filter((a) =>
    ['bank', 'cash'].includes(a.subtype),
  );

  const act = (endpoint: string, message: string, body?: object) =>
    void s.run(async () => {
      await api(`/payroll/runs/${id}/${endpoint}`, { method: 'POST', body: body ?? {} });
      toast(message);
      await qc.invalidateQueries();
    });

  const addAdj = (e: React.FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(adjAmount);
    if (!kobo || kobo <= 0n) {
      s.fail('Enter a valid amount greater than 0.');
      return;
    }
    void s.run(async () => {
      await api(`/payroll/runs/${id}/adjustments`, {
        method: 'POST',
        body: {
          employeeId: adjEmpId,
          kind: adjKind,
          label: adjLabel,
          amount: kobo.toString(),
          reason: adjReason || null,
        },
      });
      toast('Adjustment added and payroll recalculated');
      setAdjOpen(false);
      setAdjLabel('');
      setAdjAmount('');
      setAdjReason('');
      await qc.invalidateQueries();
    });
  };

  const removeAdj = (adjId: string) =>
    void s.run(async () => {
      await api(`/payroll/runs/${id}/adjustments/${adjId}`, { method: 'DELETE' });
      toast('Adjustment removed');
      await qc.invalidateQueries();
    });

  const downloadPayslip = (item: PayrollRunItem) =>
    void s.run(async () => {
      const f = await apiFile(`/payroll/payslips/${item.id}/pdf`);
      saveFile(f.blob, f.fileName);
    });

  const downloadBankFile = () =>
    void s.run(async () => {
      const f = await apiFile(`/payroll/runs/${id}/bank-file`, { query: { format: bankFormat } });
      saveFile(f.blob, f.fileName);
      toast('Bank payment CSV downloaded');
    });

  const sendEmails = (body: { itemIds?: string[]; onlyUnsent?: boolean }) =>
    void s.run(async () => {
      const res = await api<{ sent: number; noEmail: string[]; failed: string[] }>(
        `/payroll/runs/${id}/email-payslips`,
        { method: 'POST', body },
      );
      await qc.invalidateQueries();
      const notes = [
        res.noEmail.length ? `no email address for ${res.noEmail.join(', ')}` : '',
        res.failed.length ? `could not send to ${res.failed.join(', ')}` : '',
      ].filter(Boolean);
      toast(
        `Emailed ${res.sent} payslip${res.sent === 1 ? '' : 's'}${notes.length ? `; ${notes.join('; ')}` : ''}`,
        res.failed.length || (res.sent === 0 && notes.length) ? 'danger' : undefined,
      );
    });

  if (q.isPending) return <Skeleton lines={8} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;

  const run = q.data;
  const editable = ['draft', 'calculated', 'rejected'].includes(run.status);
  const emailable = ['approved', 'posted', 'paid'].includes(run.status);
  const unsent = run.items.filter((i) => !i.payslipEmailedAt).length;
  const missingBankStaff = run.items.filter((i) => !i.bankName || !i.bankAccountMasked);
  const payslipWhatsAppHref = (item: PayrollRunItem) =>
    whatsappUrl(
      item.employeePhone,
      [
        `Hello ${item.employeeName},`,
        `Your payslip for ${fmtPeriod(run.periodYear, run.periodMonth)} (${run.number}) is ready.`,
        `Gross: ${formatNaira(item.grossPay)} | Deductions: ${formatNaira(item.totalDeductions)} | Net pay: ${formatNaira(item.netPay)}.`,
      ].join('\n'),
    );

  return (
    <>
      <PageHead
        title={`${run.number} — ${fmtPeriod(run.periodYear, run.periodMonth)}`}
        sub={`${run.runType.replace('_', ' ')} · ${run.departmentName ?? run.branchName ?? 'All staff'} · Prepared by ${run.createdByName ?? '—'}`}
        actions={
          <Badge tone={RUN_STATUS_TONE[run.status] ?? 'neutral'}>
            {run.status.replace('_', ' ')}
          </Badge>
        }
      />

      {!run.statutoryVerified && (
        <Alert tone="warning">
          Calculated using unverified statutory rates ({run.statutoryTableName}). Have your
          accountant or tax adviser verify the rates under{' '}
          <Link
            href={withFrom('/payroll/statutory', `/payroll/runs/${id}`, run.number)}
            className="link"
          >
            Statutory Tables
          </Link>{' '}
          before filing.
        </Alert>
      )}
      {missingBankStaff.length > 0 && (
        <Alert tone="warning">
          {missingBankStaff.length} employee{missingBankStaff.length === 1 ? ' is' : 's are'}{' '}
          missing bank details ({missingBankStaff.map((x) => x.employeeName).join(', ')}). Update
          their HR profile before uploading a bank transfer CSV.
        </Alert>
      )}
      {(run.postingJournalId || run.paymentJournalId) && (
        <Alert tone="info">
          Ledger journals:{' '}
          {run.postingJournalId && (
            <Link
              href={withFrom(
                `/accounting/journal-entries/${run.postingJournalId}`,
                `/payroll/runs/${id}`,
                run.number,
              )}
              className="link"
            >
              Payroll accrual journal
            </Link>
          )}
          {run.postingJournalId && run.paymentJournalId && ' · '}
          {run.paymentJournalId && (
            <Link
              href={withFrom(
                `/accounting/journal-entries/${run.paymentJournalId}`,
                `/payroll/runs/${id}`,
                run.number,
              )}
              className="link"
            >
              Salary payment journal
            </Link>
          )}
        </Alert>
      )}
      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <div className="stats">
        <Stat icon="users" label="Employees" value={String(run.employeeCount)} />
        <Stat icon="banknote" label="Gross pay" value={<Money kobo={run.totalGross} />} />
        <Stat
          icon="arrow-down-right"
          label="Total deductions"
          value={<Money kobo={run.totalDeductions} />}
        />
        <Stat icon="banknote" label="Net pay" value={<Money kobo={run.totalNet} />} />
        <Stat
          icon="banknote"
          label="Employer pension"
          value={<Money kobo={run.totalPensionEmployer} />}
        />
      </div>

      <Card>
        <div className="toolbar">
          <div className="actions">
            {editable && can('payroll:run:edit') && (
              <>
                <Button
                  variant="secondary"
                  loading={s.pending}
                  onClick={() => act('recalculate', 'Payroll recalculated')}
                >
                  Recalculate
                </Button>
                <Button variant="secondary" onClick={() => setAdjOpen(true)}>
                  <Icon name="plus" size="sm" /> Add adjustment
                </Button>
              </>
            )}
            {['draft', 'calculated'].includes(run.status) && can('payroll:run:create') && (
              <Button loading={s.pending} onClick={() => act('submit', 'Submitted for approval')}>
                Submit for approval
              </Button>
            )}
            {run.status === 'pending_approval' && can('payroll:run:approve') && (
              <>
                <Button
                  loading={s.pending}
                  onClick={() => act('approve', 'Payroll approved and posted to ledger')}
                >
                  Approve &amp; post to ledger
                </Button>
                <Button variant="danger" onClick={() => setRejectOpen(true)}>
                  Reject
                </Button>
              </>
            )}
            {run.status === 'rejected' && can('payroll:run:create') && (
              <Button loading={s.pending} onClick={() => act('reopen', 'Payroll reopened')}>
                Reopen
              </Button>
            )}
            {run.status === 'posted' && can('payroll:run:approve') && (
              <Button onClick={() => setPayOpen(true)}>Mark as paid</Button>
            )}
            {emailable && can('payroll:payslip:export') && run.items.length > 0 && (
              <Button
                variant="secondary"
                loading={s.pending}
                onClick={() => sendEmails(unsent > 0 ? { onlyUnsent: true } : {})}
              >
                <Icon name="mail" size="sm" />{' '}
                {unsent === run.items.length
                  ? 'Email payslips to staff'
                  : unsent > 0
                    ? `Email the ${unsent} not yet sent`
                    : 'Resend all payslips'}
              </Button>
            )}
            {!['posted', 'paid', 'cancelled'].includes(run.status) && can('payroll:run:create') && (
              <Button variant="ghost" onClick={() => setCancelOpen(true)}>
                Cancel run
              </Button>
            )}
          </div>

          {can('payroll:run:export') && run.items.length > 0 && (
            <div className="toolbar-end actions">
              <SelectField
                label="Bank format"
                value={bankFormat}
                onChange={(e) =>
                  setBankFormat(e.target.value as 'nibss' | 'gtbank' | 'zenith' | 'access')
                }
              >
                <option value="nibss">NIBSS / Standard</option>
                <option value="gtbank">GTBank</option>
                <option value="zenith">Zenith Bank</option>
                <option value="access">Access Bank</option>
              </SelectField>
              <Button
                allowReadOnly
                variant="secondary"
                loading={s.pending}
                onClick={downloadBankFile}
              >
                <Icon name="download" size="sm" /> Export bank CSV
              </Button>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <div className="card-head">
          <h2>Payslips ({run.items.length})</h2>
          {can('payroll:payslip:export') && run.items.length > 0 && (
            <span className="muted small">
              {emailable
                ? `${run.items.length - unsent} of ${run.items.length} emailed to staff`
                : 'Payslips can be emailed to staff once the run is approved'}
            </span>
          )}
        </div>
        <div className="table-wrap stack">
          <table className="table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Structure</th>
                <th className="num-col">Gross</th>
                <th className="num-col">PAYE</th>
                <th className="num-col">Pension (8%)</th>
                <th className="num-col">NHF</th>
                <th className="num-col">Net pay</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {run.items.map((i) => (
                <tr key={i.id}>
                  <td>
                    <strong>{i.employeeName}</strong>
                    <div className="muted">
                      {i.staffNo}
                      {i.departmentName ? ` · ${i.departmentName}` : ''}
                    </div>
                    {i.payslipEmailedAt && (
                      <div className="muted small">
                        <Icon name="mail" size="sm" /> Emailed{' '}
                        {new Date(i.payslipEmailedAt).toLocaleDateString('en-GB', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </div>
                    )}
                  </td>
                  <td>{i.structureName ?? '—'}</td>
                  <td className="num-col">
                    <Money kobo={i.grossPay} />
                  </td>
                  <td className="num-col">
                    <Money kobo={i.paye} />
                  </td>
                  <td className="num-col">
                    <Money kobo={i.pensionEmployee} />
                  </td>
                  <td className="num-col">
                    <Money kobo={i.nhf} />
                  </td>
                  <td className="num-col">
                    <strong>
                      <Money kobo={i.netPay} />
                    </strong>
                  </td>
                  <td className="num-col">
                    <div className="actions">
                      <Button allowReadOnly small variant="ghost" onClick={() => setInspectSlip(i)}>
                        View
                      </Button>
                      {can('payroll:payslip:export') && (
                        <Button
                          allowReadOnly
                          small
                          variant="secondary"
                          onClick={() => downloadPayslip(i)}
                        >
                          PDF
                        </Button>
                      )}
                      {emailable && can('payroll:payslip:export') && (
                        <>
                          <Button
                            small
                            variant="ghost"
                            disabled={s.pending}
                            aria-label={`${i.payslipEmailedAt ? 'Resend' : 'Email'} payslip to ${i.employeeName}`}
                            onClick={() => sendEmails({ itemIds: [i.id] })}
                          >
                            {i.payslipEmailedAt ? 'Resend' : 'Email'}
                          </Button>
                          <a
                            className="btn btn-ghost btn-sm"
                            href={payslipWhatsAppHref(i)}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Send payslip via WhatsApp to ${i.employeeName}`}
                          >
                            WhatsApp
                          </a>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {run.adjustments.length > 0 && (
        <Card>
          <div className="card-head">
            <h2>One-off adjustments ({run.adjustments.length})</h2>
          </div>
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Type</th>
                  <th>Label</th>
                  <th className="num-col">Amount</th>
                  <th>Reason</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {run.adjustments.map((ad) => (
                  <tr key={ad.id}>
                    <td>
                      {ad.employeeName} <span className="muted">({ad.staffNo})</span>
                    </td>
                    <td>
                      <Badge tone={ad.kind === 'earning' ? 'success' : 'warning'}>{ad.kind}</Badge>
                    </td>
                    <td>{ad.label}</td>
                    <td className="num-col">
                      <Money kobo={ad.amount} />
                    </td>
                    <td>{ad.reason ?? '—'}</td>
                    <td className="num-col">
                      {editable && can('payroll:run:edit') && (
                        <Button small variant="ghost" onClick={() => removeAdj(ad.id)}>
                          Remove
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={adjOpen}
        onClose={() => {
          setAdjOpen(false);
          s.clear();
        }}
        title="Add one-off adjustment"
        error={s.message}
      >
        <form onSubmit={addAdj}>
          <div className="form-grid">
            <SelectField
              label="Employee"
              value={adjEmpId}
              onChange={(e) => setAdjEmpId(e.target.value)}
              required
            >
              <option value="">Choose employee</option>
              {run.items.map((i) => (
                <option key={i.employeeId} value={i.employeeId}>
                  {i.employeeName} ({i.staffNo})
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Kind"
              value={adjKind}
              onChange={(e) => setAdjKind(e.target.value as 'earning' | 'deduction')}
            >
              <option value="earning">Earning (bonus, overtime, arrears)</option>
              <option value="deduction">Deduction (unpaid leave, loan, penalty)</option>
            </SelectField>
            <TextField
              label="Label"
              value={adjLabel}
              onChange={(e) => setAdjLabel(e.target.value)}
              placeholder="e.g. Performance bonus"
              required
            />
            <MoneyField
              label="Amount (NGN)"
              value={adjAmount}
              onChange={(e) => setAdjAmount(e.target.value)}
              placeholder="25000.00"
              required
            />
            <div className="full">
              <TextField
                label="Reason (optional)"
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
              />
            </div>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setAdjOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save &amp; recalculate
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={payOpen}
        onClose={() => {
          setPayOpen(false);
          s.clear();
        }}
        title="Mark payroll as paid"
        error={s.message}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPayOpen(false);
            act('pay', 'Payroll paid and bank journal posted', {
              paymentAccountId: payAccountId || undefined,
              reference: payRef || undefined,
            });
          }}
        >
          <p className="muted">
            Posts Debit Salaries Payable (<Money kobo={run.totalNet} />) and Credit Bank.
          </p>
          <div className="form-grid">
            <SelectField
              label="Payment bank / cash account"
              value={payAccountId}
              onChange={(e) => setPayAccountId(e.target.value)}
            >
              <option value="">Default Bank account (1110)</option>
              {bankAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Transfer reference (optional)"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="NIP batch ref"
            />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setPayOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Confirm payment
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={rejectOpen}
        onClose={() => {
          setRejectOpen(false);
          s.clear();
        }}
        title="Reject payroll run"
        error={s.message}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setRejectOpen(false);
            act('reject', 'Payroll run rejected', { comment: rejectNote });
          }}
        >
          <TextField
            label="Reason for rejection"
            value={rejectNote}
            onChange={(e) => setRejectNote(e.target.value)}
            required
          />
          <div className="form-actions">
            <Button
              allowReadOnly
              type="button"
              variant="ghost"
              onClick={() => setRejectOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={s.pending}>
              Reject run
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={cancelOpen}
        title="Cancel payroll run?"
        confirmLabel="Cancel run"
        danger
        pending={s.pending}
        onClose={() => setCancelOpen(false)}
        onConfirm={() => {
          setCancelOpen(false);
          act('cancel', 'Payroll run cancelled', { comment: 'Cancelled by user' });
        }}
      >
        Cancelling this run frees the period so a fresh run can be created.
      </ConfirmDialog>

      <Modal
        open={inspectSlip !== null}
        onClose={() => setInspectSlip(null)}
        title={inspectSlip ? `Payslip — ${inspectSlip.employeeName}` : 'Payslip'}
        wide
        error={s.message}
      >
        {inspectSlip && (
          <div className="stack">
            <p className="muted">
              {inspectSlip.staffNo} · {inspectSlip.departmentName ?? 'Unassigned'} · Bank:{' '}
              {inspectSlip.bankName ?? '—'} {inspectSlip.bankAccountMasked ?? ''}
            </p>
            <table className="table">
              <thead>
                <tr>
                  <th>Component</th>
                  <th>Type</th>
                  <th className="num-col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {inspectSlip.lines.map((l, idx) => (
                  <tr key={`${l.code}-${idx}`}>
                    <td>{l.label}</td>
                    <td>
                      <Badge
                        tone={
                          l.kind === 'earning'
                            ? 'success'
                            : l.kind === 'deduction'
                              ? 'warning'
                              : 'info'
                        }
                      >
                        {l.kind.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td className="num-col">
                      <Money kobo={l.amount} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="stats">
              <Stat
                icon="banknote"
                label="Gross pay"
                value={<Money kobo={inspectSlip.grossPay} />}
              />
              <Stat
                icon="arrow-down-right"
                label="Total deductions"
                value={<Money kobo={inspectSlip.totalDeductions} />}
              />
              <Stat icon="banknote" label="Net pay" value={<Money kobo={inspectSlip.netPay} />} />
            </div>
            {emailable && can('payroll:payslip:export') && (
              <div className="actions" style={{ justifyContent: 'flex-end' }}>
                <Button
                  small
                  variant="secondary"
                  disabled={s.pending}
                  onClick={() => sendEmails({ itemIds: [inspectSlip.id] })}
                >
                  <Icon name="mail" size="sm" /> Email PDF
                </Button>
                <a
                  className="btn btn-secondary btn-sm"
                  href={payslipWhatsAppHref(inspectSlip)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Send via WhatsApp
                </a>
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
