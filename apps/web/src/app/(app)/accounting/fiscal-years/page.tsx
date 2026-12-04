'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  PageHead,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface FiscalPeriod {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: 'open' | 'closed';
  closed_at: string | null;
}

export default function FiscalYearsPage() {
  const toast = useToast();
  const [periods, setPeriods] = useState<FiscalPeriod[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await api<{ periods: FiscalPeriod[] }>('/accounting/fiscal-years');
      setPeriods(res.periods);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/accounting/fiscal-years', {
        method: 'POST',
        body: { name: name.trim(), startDate, endDate },
      });
      toast('Fiscal period opened', 'success');
      setOpen(false);
      setName('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function toggle(p: FiscalPeriod) {
    setBusy(true);
    const action = p.status === 'open' ? 'close' : 'reopen';
    try {
      await api(`/accounting/fiscal-years/${p.id}/${action}`, { method: 'POST' });
      toast(`Period ${p.name} ${action === 'close' ? 'closed' : 'reopened'}`, 'info');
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
        title="Fiscal Years & Periods"
        sub="Open, close, and reopen non-overlapping accounting periods to govern journal postings."
        actions={<Button onClick={() => setOpen(true)}>New fiscal period</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && <Skeleton lines={5} />}

      {!loading && periods.length === 0 && (
        <EmptyState title="No fiscal periods configured">
          Open your first fiscal period to organize ledger postings.
        </EmptyState>
      )}

      {!loading && periods.length > 0 && (
        <Card>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Start Date</th>
                  <th>End Date</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {periods.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.name}</strong>
                    </td>
                    <td>{p.start_date}</td>
                    <td>{p.end_date}</td>
                    <td>
                      <Badge tone={p.status === 'open' ? 'success' : 'neutral'}>{p.status}</Badge>
                    </td>
                    <td>
                      <Button
                        small
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void toggle(p)}
                      >
                        {p.status === 'open' ? 'Close period' : 'Reopen'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Open fiscal period">
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Period name"
            required
            placeholder="e.g. FY 2027"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <TextField
            label="Start date"
            type="date"
            required
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
          <TextField
            label="End date"
            type="date"
            required
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create period
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
