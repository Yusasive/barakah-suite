'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { PAGE_SIZE, Pager } from '@/components/console';
import { act, ApiError, get, qs } from '@/lib/api';

interface Remittance {
  id: string;
  tenant_id: string;
  company_name: string;
  assessment_no: string;
  foundation_name: string;
  amount_kobo: string;
  zakah_due_kobo: string;
  method: string;
  payment_date: string;
  hijri_year: number;
  evidence_reference: string | null;
  status: 'pending' | 'paid_awaiting_approval' | 'approved' | 'rejected';
  decision_note: string | null;
}

interface Summary {
  totalRecords: number;
  totalAmountKobo: string;
  approvedAmountKobo: string;
  pendingCount: number;
}

const TONE: Record<Remittance['status'], 'warning' | 'info' | 'success' | 'danger'> = {
  pending: 'warning',
  paid_awaiting_approval: 'info',
  approved: 'success',
  rejected: 'danger',
};

export default function AdminZakahRemittancesPage() {
  const toast = useToast();
  const [remittances, setRemittances] = useState<Remittance[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [decideTarget, setDecideTarget] = useState<{
    row: Remittance;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState<number>();

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await get<{ summary: Summary; remittances: Remittance[]; total: number }>(
        `/admin/zakah-remittances${qs({
          status: statusFilter,
          method: methodFilter,
          search: search.trim() || undefined,
          limit: PAGE_SIZE,
          offset,
        })}`,
      );
      setSummary(res.summary);
      setRemittances(res.remittances);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load Zakah remittances');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, methodFilter, search, offset]);

  useEffect(() => {
    void load();
  }, [load]);
  // a new filter starts again from the first page
  useEffect(() => setOffset(0), [statusFilter, methodFilter, search]);

  async function submitDecision(e: FormEvent) {
    e.preventDefault();
    if (!decideTarget) return;
    setBusy(true);
    try {
      await act('POST', `/admin/zakah-remittances/${decideTarget.row.id}/decide`, {
        decision: decideTarget.decision,
        decisionNote: note.trim() || undefined,
      });
      toast(`Remittance ${decideTarget.decision}`, 'success');
      setDecideTarget(null);
      setNote('');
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
        title="Zakah Remittances"
        sub="Review and verify tenant Zakah remittance evidence submitted to recognised Nigerian Zakah foundations."
      />

      {summary && (
        <div className="stats">
          <Stat icon="clipboard-list" label="Records" value={String(summary.totalRecords)} />
          <Stat
            icon="hourglass"
            label="Pending Review"
            value={String(summary.pendingCount)}
            chip="gold"
          />
          <Stat
            icon="wallet"
            label="Total Submitted"
            value={formatNaira(summary.totalAmountKobo)}
          />
          <Stat
            icon="circle-check"
            label="Verified & Approved"
            value={formatNaira(summary.approvedAmountKobo)}
          />
        </div>
      )}

      <form
        className="toolbar filter-panel"
        onSubmit={(e) => {
          e.preventDefault();
          if (offset) setOffset(0);
          else void load();
        }}
      >
        <TextField
          label="Search business, assessment, or foundation"
          grow
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <SelectField
          label="Status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">All</option>
          <option value="pending">Pending</option>
          <option value="paid_awaiting_approval">Awaiting Approval</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </SelectField>
        <SelectField
          label="Method"
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value)}
        >
          <option value="all">All</option>
          <option value="bank_transfer">Bank Transfer</option>
          <option value="cash">Cash</option>
          <option value="cheque">Cheque</option>
        </SelectField>
        <Button type="submit">Apply</Button>
      </form>

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && (
        <Card>
          <Skeleton lines={6} />
        </Card>
      )}

      {!loading && remittances.length === 0 && (
        <Card>
          <EmptyState icon="heart-handshake" title="No Zakah remittances">
            Submissions from tenant Halal Finance Zakah assessments appear here.
          </EmptyState>
        </Card>
      )}

      {!loading && remittances.length > 0 && (
        <Card>
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Assessment</th>
                  <th>Foundation</th>
                  <th>Hijri Year</th>
                  <th>Method &amp; Evidence</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {remittances.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.company_name}</strong>
                    </td>
                    <td>{r.assessment_no}</td>
                    <td>{r.foundation_name}</td>
                    <td>{r.hijri_year} AH</td>
                    <td>
                      <div>{r.method.replace('_', ' ')}</div>
                      <div className="small muted">
                        {r.evidence_reference ? `Ref: ${r.evidence_reference}` : 'No reference'}
                      </div>
                    </td>
                    <td className="num num-col">{formatNaira(r.amount_kobo)}</td>
                    <td>
                      <Badge tone={TONE[r.status]}>{r.status.replace(/_/g, ' ')}</Badge>
                    </td>
                    <td>
                      {(r.status === 'pending' || r.status === 'paid_awaiting_approval') && (
                        <div className="actions">
                          <Button
                            small
                            onClick={() => {
                              setDecideTarget({ row: r, decision: 'approved' });
                              setNote('');
                            }}
                          >
                            Approve
                          </Button>
                          <Button
                            small
                            variant="danger"
                            onClick={() => {
                              setDecideTarget({ row: r, decision: 'rejected' });
                              setNote('');
                            }}
                          >
                            Reject
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager total={total} offset={offset} onChange={setOffset} noun="remittances" />
        </Card>
      )}

      <Modal
        open={Boolean(decideTarget)}
        onClose={() => setDecideTarget(null)}
        title={`${decideTarget?.decision === 'approved' ? 'Approve' : 'Reject'} remittance · ${decideTarget?.row.assessment_no ?? ''}`}
      >
        <form onSubmit={submitDecision} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Decision note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional verification note"
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDecideTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={decideTarget?.decision === 'rejected' ? 'danger' : 'primary'}
              loading={busy}
            >
              Confirm {decideTarget?.decision}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
