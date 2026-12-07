'use client';

import {
  Badge,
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
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { BackLink } from '@/components/back-link';
import {
  BeneficiaryModal,
  DisbursementModal,
  type BeneficiaryDraft,
} from '@/components/foundation/forms';
import { api } from '@/lib/api';
import { categoryLabel, fundTypeLabel, isAsnaf, showDate } from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface Detail {
  beneficiary: BeneficiaryDraft & { id: string; status: 'active' | 'inactive'; created_at: string };
  disbursements: Array<{
    id: string;
    disbursement_no: string;
    fund_name: string;
    fund_type: string;
    project_name: string | null;
    amount_kobo: string;
    purpose: string;
    disbursement_date: string;
    status: string;
  }>;
  waqf: Array<{
    id: string;
    asset_name: string;
    amount_kobo: string;
    txn_date: string;
    description: string;
  }>;
  loans: Array<{
    id: string;
    loan_no: string;
    principal_kobo: string;
    repaid_kobo: string;
    status: string;
    disbursed_date: string;
  }>;
}

export default function BeneficiaryPage() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<Detail>(`/foundation/beneficiaries/${id}`);
  const [edit, setEdit] = useState(false);
  const [support, setSupport] = useState(false);
  const [busy, setBusy] = useState(false);

  const d = q.data;
  const paid =
    d?.disbursements
      .filter((x) => x.status === 'paid')
      .reduce((s, x) => s + BigInt(x.amount_kobo), 0n) ?? 0n;
  const waqf = d?.waqf.reduce((s, x) => s + BigInt(x.amount_kobo), 0n) ?? 0n;

  const setStatus = async (status: 'active' | 'inactive') => {
    setBusy(true);
    try {
      await api(`/foundation/beneficiaries/${id}`, { method: 'PATCH', body: { status } });
      await qc.invalidateQueries();
      toast(
        status === 'active' ? 'Beneficiary reactivated' : 'Beneficiary marked inactive',
        'success',
      );
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <BackLink fallback={{ href: '/foundation/beneficiaries', label: 'Back to beneficiaries' }} />
      {q.isLoading && <Skeleton />}
      {q.error && (
        <EmptyState icon="heart-handshake" title="Beneficiary not found">
          {q.error.message}
        </EmptyState>
      )}
      {d && (
        <>
          <PageHead
            title={d.beneficiary.name}
            sub={`${categoryLabel(d.beneficiary.category)} · registered ${showDate(d.beneficiary.created_at)}`}
            actions={
              <>
                {can('islamic:disbursement:edit') && (
                  <>
                    <Button variant="secondary" onClick={() => setEdit(true)}>
                      <Icon name="pencil" size="sm" /> Edit
                    </Button>
                    <Button
                      variant="secondary"
                      loading={busy}
                      onClick={() =>
                        setStatus(d.beneficiary.status === 'active' ? 'inactive' : 'active')
                      }
                    >
                      {d.beneficiary.status === 'active' ? 'Mark inactive' : 'Reactivate'}
                    </Button>
                  </>
                )}
                {can('islamic:disbursement:create') && d.beneficiary.status === 'active' && (
                  <Button onClick={() => setSupport(true)}>
                    <Icon name="send" size="sm" /> Request support
                  </Button>
                )}
              </>
            }
          />
          <div className="stats">
            <Stat
              label="Disbursements paid"
              icon="send"
              chip="gold"
              value={<Money kobo={paid} />}
            />
            <Stat label="Waqf distributions" icon="landmark" value={<Money kobo={waqf} />} />
            <Stat
              label="Zakah eligible"
              icon="moon"
              value={isAsnaf(d.beneficiary.category) ? 'Yes' : 'No'}
              hint={
                isAsnaf(d.beneficiary.category)
                  ? 'One of the eight asnaf'
                  : 'Pay from Sadaqah or general funds'
              }
            />
          </div>
          <Card title="Details">
            <ul className="list">
              <li>
                <span className="muted">Status</span>
                <Badge tone={d.beneficiary.status === 'active' ? 'success' : 'neutral'}>
                  {d.beneficiary.status === 'active' ? 'Active' : 'Inactive'}
                </Badge>
              </li>
              <li>
                <span className="muted">Household size</span>
                <span>{d.beneficiary.household_size ?? '—'}</span>
              </li>
              <li>
                <span className="muted">Phone</span>
                <span>{d.beneficiary.phone ?? '—'}</span>
              </li>
              <li>
                <span className="muted">Address</span>
                <span>{d.beneficiary.address ?? '—'}</span>
              </li>
              {d.beneficiary.notes && (
                <li>
                  <span className="muted">Notes</span>
                  <span>{d.beneficiary.notes}</span>
                </li>
              )}
            </ul>
          </Card>
          <Card title="Support history">
            {d.disbursements.length === 0 ? (
              <p className="small muted">No disbursements to this beneficiary yet.</p>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Ref</th>
                      <th>Date</th>
                      <th>Fund</th>
                      <th>Purpose</th>
                      <th className="num-col">Amount</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.disbursements.map((x) => (
                      <tr key={x.id}>
                        <td className="num">{x.disbursement_no}</td>
                        <td>{showDate(x.disbursement_date)}</td>
                        <td>
                          <div>{x.fund_name}</div>
                          <div className="small muted">{fundTypeLabel(x.fund_type)}</div>
                        </td>
                        <td>
                          <div>{x.purpose}</div>
                          {x.project_name && <div className="small muted">{x.project_name}</div>}
                        </td>
                        <td className="num num-col">
                          <Money kobo={x.amount_kobo} />
                        </td>
                        <td>
                          <StatusBadge status={x.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          {d.waqf.length > 0 && (
            <Card title="Waqf distributions">
              <ul className="list">
                {d.waqf.map((w) => (
                  <li key={w.id}>
                    <span>
                      {showDate(w.txn_date)} · {w.asset_name}
                      <span className="muted"> · {w.description}</span>
                    </span>
                    <Money kobo={w.amount_kobo} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {d.loans.length > 0 && (
            <Card title="Qard Hasan loans">
              <ul className="list">
                {d.loans.map((l) => (
                  <li key={l.id}>
                    <span>
                      {l.loan_no} · {showDate(l.disbursed_date)}
                      <span className="muted">
                        {' '}
                        · repaid <Money kobo={l.repaid_kobo} /> of <Money kobo={l.principal_kobo} />
                      </span>
                    </span>
                    <StatusBadge status={l.status} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <BeneficiaryModal
            open={edit}
            onClose={() => setEdit(false)}
            beneficiary={d.beneficiary}
          />
          <DisbursementModal
            open={support}
            onClose={() => setSupport(false)}
            beneficiaryId={d.beneficiary.id}
          />
        </>
      )}
    </>
  );
}
