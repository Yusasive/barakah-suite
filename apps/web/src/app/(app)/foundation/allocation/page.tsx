'use client';

import {
  Alert,
  Button,
  Card,
  EmptyState,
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
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import {
  categoryShort,
  fundTypeLabel,
  percentOf,
  showDate,
  today,
  type ProgrammeLite,
} from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface AllocationData {
  funds: Array<{
    id: string;
    code: string;
    name: string;
    fund_type: string;
    balance_kobo: string;
    allocated_kobo: string;
    reserved_kobo: string;
    unallocated_kobo: string;
  }>;
  programmes: Array<{
    fund_id: string;
    fund_name: string;
    project_id: string;
    project_name: string;
    project_status: string;
    allocated_kobo: string;
    spent_kobo: string;
    remaining_kobo: string;
  }>;
  history: Array<{
    id: string;
    fund_name: string;
    project_name: string;
    amount_kobo: string;
    allocation_date: string;
    note: string | null;
  }>;
  byCategory: Array<{
    fund_type: string;
    category: string;
    total_kobo: string;
    beneficiaries: number;
  }>;
}

export default function AllocationPage() {
  const { can } = useSession();
  const q = useApi<AllocationData>('/foundation/allocations');
  const [open, setOpen] = useState(false);
  const d = q.data;
  const sum = (k: 'balance_kobo' | 'reserved_kobo' | 'unallocated_kobo') =>
    d?.funds.reduce((t, f) => t + BigInt(f[k]), 0n) ?? 0n;

  // distribution: fund type → categories
  const types = [...new Set(d?.byCategory.map((r) => r.fund_type) ?? [])];

  return (
    <>
      <PageHead
        title="Allocation and distribution"
        sub="Set money aside from a fund for a programme, follow what has been spent against it, and see where each fund’s money has gone."
        actions={
          can('islamic:fund:create') && (
            <Button onClick={() => setOpen(true)}>
              <Icon name="scale" size="sm" /> Allocate to a programme
            </Button>
          )
        }
      />
      {q.isLoading && <Skeleton />}
      {d && (
        <>
          <div className="stats">
            <Stat
              label="Held across all funds"
              icon="landmark"
              chip="gold"
              value={<Money kobo={sum('balance_kobo')} />}
            />
            <Stat
              label="Allocated, not yet spent"
              icon="scale"
              value={<Money kobo={sum('reserved_kobo')} />}
              hint="Reserved for programmes"
            />
            <Stat
              label="Free to allocate"
              icon="coins"
              value={<Money kobo={sum('unallocated_kobo')} />}
            />
          </div>

          <Card title="Funds">
            {d.funds.length === 0 ? (
              <EmptyState icon="landmark" title="No funds yet">
                Create your Zakah, Waqf, Sadaqah and general funds first.
              </EmptyState>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fund</th>
                      <th className="num-col">Balance</th>
                      <th className="num-col">Allocated, not spent</th>
                      <th className="num-col">Free to allocate</th>
                      <th style={{ inlineSize: '20%' }}>Allocated share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.funds.map((f) => {
                      const share = percentOf(f.reserved_kobo, f.balance_kobo);
                      return (
                        <tr key={f.id}>
                          <td>
                            <strong>{f.name}</strong>
                            <div className="small muted">{fundTypeLabel(f.fund_type)}</div>
                          </td>
                          <td className="num num-col">
                            <Money kobo={f.balance_kobo} />
                          </td>
                          <td className="num num-col">
                            <Money kobo={f.reserved_kobo} />
                          </td>
                          <td className="num num-col">
                            <Money kobo={f.unallocated_kobo} />
                          </td>
                          <td>
                            <div className="progress" title={`${share.toFixed(0)}% allocated`}>
                              <i style={{ inlineSize: `${share}%` }} />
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

          <Card title="Programmes funded">
            {d.programmes.length === 0 ? (
              <p className="small muted">
                Nothing allocated yet. Allocate part of a fund to a programme (for example a Ramadan
                food drive, or school fees for orphans) to reserve the money for it. When you
                request a disbursement for that programme, it is counted against the allocation.
              </p>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Programme</th>
                      <th>From fund</th>
                      <th className="num-col">Allocated</th>
                      <th className="num-col">Spent</th>
                      <th className="num-col">Remaining</th>
                      <th style={{ inlineSize: '18%' }}>Used</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.programmes.map((p) => {
                      const used = percentOf(p.spent_kobo, p.allocated_kobo);
                      return (
                        <tr key={`${p.fund_id}-${p.project_id}`}>
                          <td>
                            <Link href={`/projects/${p.project_id}`}>
                              <strong>{p.project_name}</strong>
                            </Link>
                            <div>
                              <StatusBadge status={p.project_status} />
                            </div>
                          </td>
                          <td>{p.fund_name}</td>
                          <td className="num num-col">
                            <Money kobo={p.allocated_kobo} />
                          </td>
                          <td className="num num-col">
                            <Money kobo={p.spent_kobo} />
                          </td>
                          <td className="num num-col">
                            <Money kobo={p.remaining_kobo} />
                          </td>
                          <td>
                            <div
                              className={`progress${used >= 100 ? ' warn' : ''}`}
                              title={`${used.toFixed(0)}% used`}
                            >
                              <i style={{ inlineSize: `${used}%` }} />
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

          <Card>
            <div className="card-head">
              <div>
                <h2>Where the money went</h2>
                <p className="small muted">
                  Paid disbursements by fund type and beneficiary category, all time.
                </p>
              </div>
            </div>
            {types.length === 0 ? (
              <p className="small muted">Nothing paid out yet.</p>
            ) : (
              <div className="cols-2">
                {types.map((t) => {
                  const rows = d.byCategory.filter((r) => r.fund_type === t);
                  const total = rows.reduce((s, r) => s + BigInt(r.total_kobo), 0n);
                  return (
                    <div key={t}>
                      <h3 className="small" style={{ marginBlockEnd: 8 }}>
                        {fundTypeLabel(t)} · <Money kobo={total} />
                      </h3>
                      <ul className="list">
                        {rows.map((r) => (
                          <li key={r.category}>
                            <span>
                              {categoryShort(r.category)}
                              <span className="muted">
                                {' '}
                                · {r.beneficiaries} beneficiar{r.beneficiaries === 1 ? 'y' : 'ies'}
                              </span>
                            </span>
                            <Money kobo={r.total_kobo} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {d.history.length > 0 && (
            <Card title="Allocation history">
              <ul className="list">
                {d.history.map((h) => (
                  <li key={h.id}>
                    <span>
                      {showDate(h.allocation_date)} · {h.fund_name} to{' '}
                      <strong>{h.project_name}</strong>
                      {h.note && <span className="muted"> · {h.note}</span>}
                    </span>
                    <Money kobo={h.amount_kobo} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
      <AllocateModal open={open} onClose={() => setOpen(false)} data={d} />
    </>
  );
}

function AllocateModal({
  open,
  onClose,
  data,
}: {
  open: boolean;
  onClose: () => void;
  data: AllocationData | undefined;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const pq = useApi<{ projects: ProgrammeLite[] }>(
    '/projects',
    { limit: 200 },
    { enabled: open && can('projects:project:read') },
  );
  const programmes = (pq.data?.projects ?? []).filter(
    (p) => p.status !== 'completed' && p.status !== 'cancelled',
  );
  // Waqf capital is preserved, so it is never allocated for spending
  const funds = (data?.funds ?? []).filter((f) => f.fund_type !== 'waqf');
  const [fund, setFund] = useState('');
  const [prog, setProg] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = funds.find((f) => f.id === (fund || funds[0]?.id));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(amount);
    if (!kobo || kobo <= 0n) {
      toast('Enter the amount to allocate.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/foundation/allocations', {
        method: 'POST',
        body: {
          fundId: fund || funds[0]?.id,
          projectId: prog || programmes[0]?.id,
          amountKobo: kobo.toString(),
          allocationDate: date,
          note: note.trim() || undefined,
        },
      });
      await qc.invalidateQueries();
      toast('Allocated', 'success');
      setAmount('');
      setNote('');
      onClose();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Allocate to a programme"
      sub="This reserves the money for the programme. Nothing is paid until a disbursement is approved."
    >
      {pq.data && programmes.length === 0 ? (
        <Alert tone="warning">
          There is no open programme yet. Create one under{' '}
          <Link href="/projects">Projects and programmes</Link> first.
        </Alert>
      ) : (
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="From fund"
            required
            value={fund}
            onChange={(e) => setFund(e.target.value)}
          >
            {funds.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}: {formatNaira(f.unallocated_kobo)} free
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Programme"
            required
            value={prog}
            onChange={(e) => setProg(e.target.value)}
          >
            {programmes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectField>
          <div className="form-row">
            <MoneyField
              label="Amount"
              required
              hint={chosen ? `Up to ${formatNaira(chosen.unallocated_kobo)}` : undefined}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <TextField
              label="Date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <TextField
            label="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Board resolution 12/2026"
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Allocate
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
