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
  parseNairaToKobo,
  RowActions,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { PAGE_SIZE, Pager } from '@/components/console';
import { act, get } from '@/lib/api';
import {
  type AdminFacility,
  type AdminRepayment,
  FACILITY_STRUCTURE_LABELS,
  today,
} from '@/lib/funding-admin';
import {
  FacilityModal,
  loadError,
  type OnError,
  useCompanies,
  useFundingAction,
  usePartners,
} from './shared';

const FILTERS = ['all', 'active', 'defaulted', 'repaid'] as const;

/** Disbursed facilities and their repayment schedules: verify payments, confirm defaults (ADM-07). */
export function FacilitiesTab({ onError }: { onError: OnError }) {
  const toast = useToast();
  const { busyId, run } = useFundingAction();
  const { partners } = usePartners(onError);
  const companies = useCompanies();
  const [rows, setRows] = useState<AdminFacility[] | null>(null);
  const [total, setTotal] = useState<number>();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [directOpen, setDirectOpen] = useState(false);
  const [verifyTarget, setVerifyTarget] = useState<{
    facility: AdminFacility;
    repayment: AdminRepayment;
  } | null>(null);
  const [paidAmount, setPaidAmount] = useState('');
  const [paidDate, setPaidDate] = useState(today());
  const [paidRef, setPaidRef] = useState('');
  const [defaultTarget, setDefaultTarget] = useState<AdminFacility | null>(null);
  const [defaultReason, setDefaultReason] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await get<{ facilities: AdminFacility[]; total: number }>(
        `/admin/funding/facilities?status=${filter}&limit=${PAGE_SIZE}&offset=${offset}`,
      );
      setRows(r.facilities);
      setTotal(r.total);
      onError(null);
    } catch (e) {
      onError(loadError(e));
    }
  }, [filter, offset, onError]);
  useEffect(() => {
    void load();
  }, [load]);

  const submitVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (!verifyTarget) return;
    const kobo = parseNairaToKobo(paidAmount);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid positive payment amount.', 'danger');
      return;
    }
    const r = verifyTarget.repayment;
    const ok = await run(
      r.id,
      () =>
        act('POST', `/admin/funding/repayments/${r.id}/verify`, {
          amountPaidKobo: kobo.toString(),
          paidDate,
          paymentReference: paidRef,
        }),
      { message: `Verified instalment #${r.instalmentNo}` },
    );
    if (ok) {
      setVerifyTarget(null);
      await load();
    }
  };

  const submitDefault = async (e: FormEvent) => {
    e.preventDefault();
    if (!defaultTarget) return;
    const f = defaultTarget;
    const ok = await run(
      f.id,
      () => act('POST', `/admin/funding/facilities/${f.id}/default`, { reason: defaultReason }),
      { message: `Confirmed default on ${f.facilityRef}`, tone: 'danger' },
    );
    if (ok) {
      setDefaultTarget(null);
      setDefaultReason('');
      await load();
    }
  };

  return (
    <>
      <Card>
        <div className="card-head">
          <div>
            <h2>Disbursed Facilities &amp; Repayment Schedules</h2>
            <p className="small muted">
              Verify partner repayments or confirm defaults. Changes recalculate AFCR and BAI
              immediately.
            </p>
          </div>
          <div className="actions">
            <div className="segmented">
              {FILTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={filter === s}
                  onClick={() => {
                    setFilter(s);
                    setOffset(0);
                  }}
                >
                  {s}
                </button>
              ))}
            </div>
            <Button onClick={() => setDirectOpen(true)}>Record partner facility</Button>
          </div>
        </div>

        {!rows ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <EmptyState icon="landmark" title="No financing facilities">
            Disburse an approved application or record a partner-verified facility.
          </EmptyState>
        ) : (
          <div style={{ display: 'grid', gap: 14 }}>
            {rows.map((f) => {
              const open = expanded === f.id;
              const overdueMax = Math.max(0, ...f.repayments.map((r) => r.daysOverdue));
              return (
                <div
                  key={f.id}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 12,
                    padding: 16,
                    display: 'grid',
                    gap: 12,
                  }}
                >
                  <div className="card-head" style={{ margin: 0 }}>
                    <div>
                      <strong>
                        {f.facilityRef} · {f.companyName}
                      </strong>
                      <div className="small muted">
                        {f.partnerName} · {FACILITY_STRUCTURE_LABELS[f.facilityStructure]} · Total{' '}
                        {formatNaira(f.totalRepayableKobo)} · Maturity {f.maturityDate}
                      </div>
                    </div>
                    <div className="actions">
                      {overdueMax > 0 && <Badge tone="danger">{overdueMax}d overdue</Badge>}
                      <StatusBadge status={f.status} />
                      <Button
                        small
                        variant="secondary"
                        onClick={() => setExpanded(open ? null : f.id)}
                      >
                        {open ? 'Hide schedule' : `Schedule (${f.repayments.length})`}
                      </Button>
                      {f.status !== 'repaid' && f.status !== 'defaulted' && (
                        <Button
                          small
                          variant="danger"
                          onClick={() => {
                            setDefaultTarget(f);
                            setDefaultReason('');
                          }}
                        >
                          Confirm default
                        </Button>
                      )}
                    </div>
                  </div>

                  {open && (
                    <div className="table-wrap stack">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>Due date</th>
                            <th className="num-col">Due</th>
                            <th className="num-col">Paid</th>
                            <th>Status</th>
                            <th>Overdue</th>
                            <th>Reference</th>
                            <th className="num-col">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {f.repayments.map((r) => (
                            <tr key={r.id}>
                              <td className="num">{r.instalmentNo}</td>
                              <td className="num">{r.dueDate}</td>
                              <td className="num num-col">{formatNaira(r.amountDueKobo)}</td>
                              <td className="num num-col">{formatNaira(r.amountPaidKobo)}</td>
                              <td>
                                <StatusBadge status={r.effectiveStatus} />
                              </td>
                              <td className="num">
                                {r.daysOverdue > 0
                                  ? `${r.daysOverdue}d active`
                                  : r.maxDaysOverdue > 0
                                    ? `${r.maxDaysOverdue}d resolved`
                                    : '—'}
                              </td>
                              <td className="small">{r.paymentReference ?? '—'}</td>
                              <td className="num-col">
                                <RowActions
                                  title={`${f.facilityRef} · instalment ${r.instalmentNo}`}
                                  sub={f.companyName}
                                  actions={[
                                    {
                                      label: 'Verify payment',
                                      hidden: r.status === 'paid' || r.status === 'waived',
                                      onSelect: () => {
                                        const rem =
                                          BigInt(r.amountDueKobo) - BigInt(r.amountPaidKobo);
                                        setVerifyTarget({ facility: f, repayment: r });
                                        setPaidAmount((rem / 100n).toString());
                                        setPaidDate(today());
                                        setPaidRef('');
                                      },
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
                </div>
              );
            })}
          </div>
        )}
        <Pager total={total} offset={offset} onChange={setOffset} noun="facilities" />
      </Card>

      <FacilityModal
        open={directOpen}
        application={null}
        partners={partners ?? []}
        companies={companies}
        onClose={() => setDirectOpen(false)}
        onSaved={() => void load()}
      />

      <Modal
        open={Boolean(verifyTarget)}
        onClose={() => setVerifyTarget(null)}
        title={`Verify Payment · ${verifyTarget?.facility.facilityRef ?? ''} #${verifyTarget?.repayment.instalmentNo ?? ''}`}
      >
        <form onSubmit={submitVerify} style={{ display: 'grid', gap: 14 }}>
          <MoneyField
            label="Verified amount paid"
            required
            value={paidAmount}
            onChange={(e) => setPaidAmount(e.target.value)}
          />
          <TextField
            label="Partner settlement date"
            type="date"
            required
            value={paidDate}
            onChange={(e) => setPaidDate(e.target.value)}
          />
          <TextField
            label="Partner payment reference"
            required
            value={paidRef}
            onChange={(e) => setPaidRef(e.target.value)}
            placeholder="e.g. JAIZ-STL-90211"
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setVerifyTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === verifyTarget?.repayment.id}>
              Verify payment
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(defaultTarget)}
        onClose={() => setDefaultTarget(null)}
        title={`Confirm Default · ${defaultTarget?.facilityRef ?? ''}`}
      >
        <form onSubmit={submitDefault} style={{ display: 'grid', gap: 14 }}>
          <Alert tone="danger">
            Confirming default applies a 50-point AFCR deduction and classifies the business as
            Restricted until formally cleared via secondary approval.
          </Alert>
          <TextAreaField
            label="Partner default confirmation & reference"
            required
            rows={3}
            value={defaultReason}
            onChange={(e) => setDefaultReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDefaultTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busyId === defaultTarget?.id}>
              Confirm default
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
