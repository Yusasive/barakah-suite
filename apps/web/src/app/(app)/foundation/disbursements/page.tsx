'use client';

import {
  Button,
  Card,
  EmptyState,
  Icon,
  Money,
  PageHead,
  Skeleton,
  Stat,
  StatusBadge,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { DisbursementModal } from '@/components/foundation/forms';
import { api } from '@/lib/api';
import {
  categoryShort,
  downloadCsv,
  fundTypeLabel,
  koboToPlain,
  methodLabel,
  showDate,
  type Disbursement,
} from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

const VIEWS = [
  { key: 'pending_approval', label: 'Awaiting approval' },
  { key: 'approved', label: 'Approved, to pay' },
  { key: 'paid', label: 'Paid' },
  { key: 'rejected', label: 'Rejected' },
  { key: '', label: 'All' },
] as const;

export default function FoundationDisbursementsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can, state } = useSession();
  const me = state.status === 'ready' ? state.me.id : '';
  const q = useApi<{ disbursements: Disbursement[] }>('/islamic/disbursements');
  const [view, setView] = useState<(typeof VIEWS)[number]['key']>('pending_approval');
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState('');

  const all = q.data?.disbursements ?? [];
  const rows = all.filter((d) => !view || d.status === view);
  const sum = (s: string) =>
    all.filter((d) => d.status === s).reduce((t, d) => t + BigInt(d.amount_kobo), 0n);
  const count = (s: string) => all.filter((d) => d.status === s).length;

  const act = async (id: string, path: string, body: object | undefined, ok: string) => {
    setBusyId(id);
    try {
      await api(`/islamic/disbursements/${id}/${path}`, { method: 'POST', body });
      await qc.invalidateQueries();
      toast(ok, 'success');
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusyId('');
    }
  };

  return (
    <>
      <PageHead
        title="Disbursements"
        sub="Money paid out of your funds to beneficiaries. Each payment is requested by one person and approved by another before it is paid."
        actions={
          can('islamic:disbursement:create') && (
            <Button onClick={() => setOpen(true)}>
              <Icon name="send" size="sm" /> Request disbursement
            </Button>
          )
        }
      />
      <div className="stats">
        <Stat
          label="Awaiting approval"
          icon="hourglass"
          chip="gold"
          value={q.data ? <Money kobo={sum('pending_approval')} /> : '…'}
          hint={`${count('pending_approval')} request${count('pending_approval') === 1 ? '' : 's'}`}
        />
        <Stat
          label="Approved, to pay"
          icon="check-check"
          value={q.data ? <Money kobo={sum('approved')} /> : '…'}
          hint={`${count('approved')} payment${count('approved') === 1 ? '' : 's'}`}
        />
        <Stat
          label="Paid out"
          icon="hand-coins"
          value={q.data ? <Money kobo={sum('paid')} /> : '…'}
          hint="All time"
        />
      </div>
      <Card>
        <div className="toolbar">
          <div className="segmented" role="group" aria-label="Show disbursements">
            {VIEWS.map((v) => (
              <button
                key={v.key || 'all'}
                type="button"
                aria-pressed={view === v.key}
                onClick={() => setView(v.key)}
              >
                {v.label}
                {v.key && v.key !== 'paid' && v.key !== 'rejected' ? ` (${count(v.key)})` : ''}
              </button>
            ))}
          </div>
          <div className="toolbar-end">
            <Button
              allowReadOnly
              variant="secondary"
              disabled={!rows.length}
              onClick={() =>
                downloadCsv(
                  'disbursements',
                  [
                    'Ref',
                    'Date',
                    'Beneficiary',
                    'Category',
                    'Fund',
                    'Fund type',
                    'Programme',
                    'Purpose',
                    'Method',
                    'Amount (NGN)',
                    'Status',
                  ],
                  rows.map((d) => [
                    d.disbursement_no,
                    d.disbursement_date,
                    d.beneficiary_name,
                    categoryShort(d.beneficiary_category),
                    d.fund_name,
                    fundTypeLabel(d.fund_type),
                    d.project_name ?? '',
                    d.purpose,
                    methodLabel(d.method),
                    koboToPlain(d.amount_kobo),
                    d.status,
                  ]),
                )
              }
            >
              <Icon name="download" size="sm" /> Export CSV
            </Button>
          </div>
        </div>
        {q.isLoading && <Skeleton />}
        {q.data && rows.length === 0 && (
          <EmptyState icon="send" title="Nothing here">
            {view === 'pending_approval'
              ? 'No request is waiting for approval.'
              : 'No disbursement matches this view.'}
          </EmptyState>
        )}
        {rows.length > 0 && (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Ref</th>
                  <th>Beneficiary</th>
                  <th>From fund</th>
                  <th className="num-col">Amount</th>
                  <th>Status</th>
                  <th className="num-col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const mine = d.requested_by === me;
                  return (
                    <tr key={d.id}>
                      <td className="num">
                        <strong>{d.disbursement_no}</strong>
                        <div className="small muted">{showDate(d.disbursement_date)}</div>
                      </td>
                      <td>
                        <Link href={`/foundation/beneficiaries/${d.beneficiary_id}`}>
                          {d.beneficiary_name}
                        </Link>
                        <div className="small muted">
                          {d.purpose}
                          {d.project_name ? ` · ${d.project_name}` : ''}
                        </div>
                      </td>
                      <td>
                        <div>{d.fund_name}</div>
                        <div className="small muted">{fundTypeLabel(d.fund_type)}</div>
                      </td>
                      <td className="num num-col">
                        <Money kobo={d.amount_kobo} />
                      </td>
                      <td>
                        <StatusBadge status={d.status} />
                        {d.decision_note && <div className="small muted">{d.decision_note}</div>}
                      </td>
                      <td className="num-col">
                        <div className="actions" style={{ justifyContent: 'flex-end' }}>
                          {d.status === 'pending_approval' &&
                            can('islamic:disbursement:approve') &&
                            (mine ? (
                              <span className="small muted">Someone else approves</span>
                            ) : (
                              <>
                                <Button
                                  small
                                  loading={busyId === d.id}
                                  onClick={() =>
                                    act(d.id, 'decide', { decision: 'approved' }, 'Approved')
                                  }
                                >
                                  Approve
                                </Button>
                                <Button
                                  small
                                  variant="danger"
                                  loading={busyId === d.id}
                                  onClick={() =>
                                    act(d.id, 'decide', { decision: 'rejected' }, 'Rejected')
                                  }
                                >
                                  Reject
                                </Button>
                              </>
                            ))}
                          {d.status === 'approved' && can('islamic:disbursement:approve') && (
                            <Button
                              small
                              loading={busyId === d.id}
                              onClick={() =>
                                act(d.id, 'pay', undefined, 'Paid and recorded in the books')
                              }
                            >
                              Mark paid
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <DisbursementModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
