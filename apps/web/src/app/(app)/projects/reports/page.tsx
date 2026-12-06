'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  useToast,
} from '@barakah/ui';
import { useState } from 'react';
import { apiFile, saveFile } from '@/lib/api';
import { PROJECT_STATUS_TONE, PROJECT_STATUSES, type ProjectSummary } from '@/lib/projects-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

export default function ProjectsReportsPage() {
  const { can } = useSession();
  const toast = useToast();
  const s = useSubmit();
  const [status, setStatus] = useState('');

  const q = useApi<{
    rows: ProjectSummary[];
    totals: {
      budget: string;
      revenue: string;
      cost: string;
      profit: string;
      marginBps: number | null;
    };
  }>('/projects/reports/profitability', { status: status || undefined });

  const download = (format: 'xlsx' | 'pdf') =>
    void s.run(async () => {
      const f = await apiFile('/projects/reports/profitability', {
        query: { status: status || undefined, format },
      });
      saveFile(f.blob, f.fileName);
      toast(`Downloaded ${format.toUpperCase()}`);
    });

  return (
    <>
      <PageHead
        title="Project profitability report"
        sub="Revenue minus cost and profit margin percentage rolled up from linked invoices, bills, expenses, payroll and timesheets."
      />

      {q.data && (
        <div className="stats">
          <Stat
            icon="calculator"
            label="Total budget"
            value={<Money kobo={q.data.totals.budget} />}
          />
          <Stat
            icon="trending-up"
            label="Total revenue"
            value={<Money kobo={q.data.totals.revenue} />}
          />
          <Stat
            icon="arrow-down-right"
            label="Total cost"
            value={<Money kobo={q.data.totals.cost} />}
          />
          <Stat
            icon="trending-up"
            label="Net profit"
            value={
              <>
                <Money kobo={q.data.totals.profit} />
                {q.data.totals.marginBps !== null
                  ? ` (${(q.data.totals.marginBps / 100).toFixed(1)}%)`
                  : ''}
              </>
            }
          />
        </div>
      )}

      <Card>
        <div className="toolbar">
          <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {PROJECT_STATUSES.map((st) => (
              <option key={st.key} value={st.key}>
                {st.label}
              </option>
            ))}
          </SelectField>
          {can('projects:project:export') && (
            <div className="toolbar-end actions">
              <Button
                allowReadOnly
                variant="secondary"
                loading={s.pending}
                onClick={() => download('xlsx')}
              >
                <Icon name="download" size="sm" /> Excel
              </Button>
              <Button
                allowReadOnly
                variant="secondary"
                loading={s.pending}
                onClick={() => download('pdf')}
              >
                <Icon name="download" size="sm" /> PDF
              </Button>
            </div>
          )}
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : q.data.rows.length === 0 ? (
          <EmptyState icon="trending-up" title="No projects match this filter" />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Status</th>
                  <th className="num-col">Budget</th>
                  <th className="num-col">Revenue</th>
                  <th className="num-col">Cost</th>
                  <th className="num-col">Profit</th>
                  <th className="num-col">Margin</th>
                </tr>
              </thead>
              <tbody>
                {q.data.rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.name}</strong> <span className="muted mono">({r.code})</span>
                    </td>
                    <td>
                      <Badge tone={PROJECT_STATUS_TONE[r.status]}>
                        {r.status.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td className="num-col">
                      <Money kobo={r.budget} />
                    </td>
                    <td className="num-col">
                      <Money kobo={r.revenue} />
                    </td>
                    <td className="num-col">
                      <Money kobo={r.cost} />
                    </td>
                    <td className="num-col">
                      <strong>
                        <Money kobo={r.profit} />
                      </strong>
                    </td>
                    <td className="num-col">
                      {r.marginBps === null ? '—' : `${(r.marginBps / 100).toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
