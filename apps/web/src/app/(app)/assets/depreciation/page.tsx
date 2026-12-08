'use client';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import type { DepreciationRun, DepreciationRunDetail } from '@/lib/assets-types';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';
import { ExportRows, nairaCell } from '@/components/list-export';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export default function AssetsDepreciationPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const today = lagosToday();
  const curYear = Number(today.slice(0, 4));
  const curMonth = Number(today.slice(5, 7));

  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(String(curYear));
  const [month, setMonth] = useState(String(curMonth));
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const q = useApi<{ runs: DepreciationRun[] }>('/assets/depreciation-runs');
  const detailQ = useApi<DepreciationRunDetail>(
    `/assets/depreciation-runs/${selectedRunId}`,
    undefined,
    { enabled: Boolean(selectedRunId) },
  );
  const runs = q.data?.runs ?? [];

  const executeRun = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const res = await api<{ assetCount: number; replayed: boolean }>(
        '/assets/depreciation-runs',
        {
          method: 'POST',
          body: { periodYear: Number(year), periodMonth: Number(month) },
        },
      );
      toast(
        res.replayed
          ? 'Depreciation for this period was already posted (idempotent replay)'
          : `Depreciation posted for ${res.assetCount} asset${res.assetCount === 1 ? '' : 's'}`,
      );
      setOpen(false);
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title="Depreciation Schedule"
        sub="Each month's depreciation of tangible assets (Depreciation expense 6500, Accumulated depreciation 1610) and amortization of intangible assets (Amortization expense 6510, Accumulated amortization 1630), posted once per month."
        actions={
          <div className="actions">
            <ExportRows
              fileName="depreciation-schedule"
              rows={q.data?.runs}
              columns={[
                {
                  title: 'Period',
                  value: (r) => `${r.periodYear}-${String(r.periodMonth).padStart(2, '0')}`,
                },
                { title: 'Posted on', value: (r) => r.runDate },
                { title: 'Assets', value: (r) => r.assetCount },
                { title: 'Amount', value: (r) => nairaCell(r.totalAmount) },
                { title: 'Posted by', value: (r) => r.createdByName },
              ]}
            />
            {can('assets:asset:approve') && (
              <Button onClick={() => setOpen(true)}>
                <Icon name="plus" size="sm" /> Run depreciation and amortization
              </Button>
            )}
          </div>
        }
      />

      <Card>
        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : runs.length === 0 ? (
          <EmptyState icon="calculator" title="Nothing posted yet">
            Run the month once your fixed and intangible assets are registered.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Run date</th>
                  <th className="num-col">Assets</th>
                  <th className="num-col">Total depreciation</th>
                  <th>Run by</th>
                  <th>Journal</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>
                        {MONTHS[r.periodMonth - 1]} {r.periodYear}
                      </strong>
                    </td>
                    <td>{showDate(r.runDate)}</td>
                    <td className="num-col">{r.assetCount}</td>
                    <td className="num-col">
                      <strong>
                        <Money kobo={r.totalAmount} />
                      </strong>
                    </td>
                    <td>{r.createdByName ?? '—'}</td>
                    <td>
                      <div className="actions">
                        <Button
                          allowReadOnly
                          small
                          variant="ghost"
                          onClick={() => setSelectedRunId(r.id)}
                        >
                          Breakdown
                        </Button>
                        {r.journalId && (
                          <Link
                            href={`/accounting/journal-entries/${r.journalId}`}
                            className="link"
                          >
                            View journal
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Run depreciation and amortization">
        <form onSubmit={executeRun}>
          <p className="muted">
            Posts one month of depreciation for all active assets capitalised on or before the end
            of the chosen month. Safe to retry: each period is posted at most once.
          </p>
          <div className="form-grid">
            <SelectField label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Year"
              type="number"
              min="2000"
              max={curYear}
              value={year}
              onChange={(e) => setYear(e.target.value)}
              required
            />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Post depreciation
            </Button>
          </div>
        </form>
      </Modal>
      <Modal
        open={Boolean(selectedRunId)}
        onClose={() => setSelectedRunId(null)}
        title={
          detailQ.data
            ? `Depreciation breakdown — ${MONTHS[detailQ.data.periodMonth - 1]} ${detailQ.data.periodYear}`
            : 'Depreciation breakdown'
        }
      >
        {detailQ.isPending ? (
          <Skeleton lines={4} />
        ) : detailQ.isError ? (
          <Alert tone="danger">{detailQ.error.message}</Alert>
        ) : detailQ.data ? (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Category</th>
                  <th className="num-col">Charge</th>
                  <th className="num-col">Accumulated</th>
                  <th className="num-col">NBV after</th>
                </tr>
              </thead>
              <tbody>
                {detailQ.data.lines.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <Link href={`/assets/${l.assetId}`} className="link">
                        <strong>{l.assetName}</strong>
                      </Link>
                      <div className="muted mono">{l.assetCode}</div>
                    </td>
                    <td>{l.categoryName}</td>
                    <td className="num-col">
                      <Money kobo={l.amount} />
                    </td>
                    <td className="num-col">
                      <Money kobo={l.accumulatedAfter} />
                    </td>
                    <td className="num-col">
                      <Money kobo={l.netBookValueAfter} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
