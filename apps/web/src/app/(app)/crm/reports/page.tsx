'use client';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Icon,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { useState } from 'react';
import { apiFile, saveFile } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

export default function CrmReportsPage() {
  const { can } = useSession();
  const toast = useToast();
  const s = useSubmit();

  const [by, setBy] = useState<'owner' | 'source'>('source');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const pipeQ = useApi<{
    stages: Array<{ stage: string; count: number; value: string; weightedValue: string }>;
    totalValue: string;
    totalWeightedValue: string;
  }>('/crm/reports/pipeline');

  const convQ = useApi<{
    rows: Array<{
      label: string;
      total: number;
      won: number;
      lost: number;
      open: number;
      wonValue: string;
      winRateBps: number | null;
    }>;
  }>('/crm/reports/conversion', {
    by,
    from: from || undefined,
    to: to || undefined,
  });

  const download = (format: 'xlsx' | 'pdf') =>
    void s.run(async () => {
      const f = await apiFile('/crm/reports/conversion', {
        query: { by, from: from || undefined, to: to || undefined, format },
      });
      saveFile(f.blob, f.fileName);
      toast(`Downloaded ${format.toUpperCase()}`);
    });

  return (
    <>
      <PageHead
        title="CRM reports"
        sub="Pipeline value by stage (gross and stage-weighted) and conversion rates by owner or lead source."
      />

      <div className="stats">
        <Stat label="Active pipeline" value={<Money kobo={pipeQ.data?.totalValue ?? '0'} />} />
        <Stat
          label="Weighted pipeline"
          value={<Money kobo={pipeQ.data?.totalWeightedValue ?? '0'} />}
        />
      </div>

      <Card>
        <div className="card-head">
          <h2>Sales pipeline by stage</h2>
        </div>
        {pipeQ.isPending ? (
          <Skeleton lines={5} />
        ) : pipeQ.isError ? (
          <Alert tone="danger">{pipeQ.error.message}</Alert>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Stage</th>
                  <th className="num-col">Leads</th>
                  <th className="num-col">Expected value</th>
                  <th className="num-col">Weighted value</th>
                </tr>
              </thead>
              <tbody>
                {pipeQ.data.stages.map((st) => (
                  <tr key={st.stage}>
                    <td style={{ textTransform: 'capitalize' }}>
                      <strong>{st.stage}</strong>
                    </td>
                    <td className="num-col">{st.count}</td>
                    <td className="num-col">
                      <Money kobo={st.value} />
                    </td>
                    <td className="num-col">
                      <Money kobo={st.weightedValue} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <h2>Conversion report</h2>
        </div>
        <div className="toolbar">
          <SelectField
            label="Group by"
            value={by}
            onChange={(e) => setBy(e.target.value as 'owner' | 'source')}
          >
            <option value="source">Lead source</option>
            <option value="owner">Owner</option>
          </SelectField>
          <TextField
            label="From"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          {can('crm:lead:export') && (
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

        {convQ.isPending ? (
          <Skeleton lines={4} />
        ) : convQ.isError ? (
          <Alert tone="danger">{convQ.error.message}</Alert>
        ) : convQ.data.rows.length === 0 ? (
          <EmptyState icon="trending-up" title="No leads in this date range" />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>{by === 'owner' ? 'Owner' : 'Source'}</th>
                  <th className="num-col">Total</th>
                  <th className="num-col">Won</th>
                  <th className="num-col">Lost</th>
                  <th className="num-col">Open</th>
                  <th className="num-col">Won value</th>
                  <th className="num-col">Win rate</th>
                </tr>
              </thead>
              <tbody>
                {convQ.data.rows.map((r) => (
                  <tr key={r.label}>
                    <td>
                      <strong>{r.label}</strong>
                    </td>
                    <td className="num-col">{r.total}</td>
                    <td className="num-col">{r.won}</td>
                    <td className="num-col">{r.lost}</td>
                    <td className="num-col">{r.open}</td>
                    <td className="num-col">
                      <Money kobo={r.wonValue} />
                    </td>
                    <td className="num-col">
                      {r.winRateBps === null ? '—' : `${(r.winRateBps / 100).toFixed(1)}%`}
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
