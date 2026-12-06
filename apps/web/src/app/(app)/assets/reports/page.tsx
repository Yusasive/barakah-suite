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
  Skeleton,
  Stat,
  useToast,
} from '@barakah/ui';
import { apiFile, saveFile } from '@/lib/api';
import { ASSET_STATUS_TONE } from '@/lib/assets-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

export default function AssetsReportsPage() {
  const { can } = useSession();
  const toast = useToast();
  const s = useSubmit();

  const q = useApi<{
    totals: { cost: string; accumulatedDepreciation: string; netBookValue: string };
    byCategory: Array<{
      categoryName: string;
      count: number;
      cost: string;
      accumulatedDepreciation: string;
      netBookValue: string;
    }>;
    byStatus: Array<{
      status: string;
      count: number;
      cost: string;
      accumulatedDepreciation: string;
      netBookValue: string;
    }>;
  }>('/assets/reports/summary');

  const download = (format: 'xlsx' | 'pdf') =>
    void s.run(async () => {
      const f = await apiFile('/assets/reports/summary', { query: { format } });
      saveFile(f.blob, f.fileName);
      toast(`Downloaded ${format.toUpperCase()}`);
    });

  return (
    <>
      <PageHead
        title="Fixed assets summary"
        sub="Cost, accumulated depreciation, and net book value by category and status."
        actions={
          can('assets:asset:export') && (
            <div className="actions">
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
          )
        }
      />

      {q.isPending ? (
        <Skeleton lines={6} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : (
        <>
          <div className="stats">
            <Stat icon="coins" label="Active cost" value={<Money kobo={q.data.totals.cost} />} />
            <Stat
              icon="coins"
              label="Accum. depreciation"
              value={<Money kobo={q.data.totals.accumulatedDepreciation} />}
            />
            <Stat
              icon="coins"
              label="Net book value"
              value={<Money kobo={q.data.totals.netBookValue} />}
            />
          </div>

          <Card>
            <div className="card-head">
              <h2>By category (active &amp; under maintenance)</h2>
            </div>
            {q.data.byCategory.length === 0 ? (
              <EmptyState icon="building-2" title="No active assets yet" />
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Category</th>
                      <th className="num-col">Assets</th>
                      <th className="num-col">Cost</th>
                      <th className="num-col">Accum. dep.</th>
                      <th className="num-col">Net book value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.byCategory.map((r) => (
                      <tr key={r.categoryName}>
                        <td>
                          <strong>{r.categoryName}</strong>
                        </td>
                        <td className="num-col">{r.count}</td>
                        <td className="num-col">
                          <Money kobo={r.cost} />
                        </td>
                        <td className="num-col">
                          <Money kobo={r.accumulatedDepreciation} />
                        </td>
                        <td className="num-col">
                          <strong>
                            <Money kobo={r.netBookValue} />
                          </strong>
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
              <h2>By status</h2>
            </div>
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th className="num-col">Assets</th>
                    <th className="num-col">Cost</th>
                    <th className="num-col">Accum. dep.</th>
                    <th className="num-col">Net book value</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.byStatus.map((r) => (
                    <tr key={r.status}>
                      <td>
                        <Badge tone={ASSET_STATUS_TONE[r.status] ?? 'neutral'}>
                          {r.status.replace('_', ' ')}
                        </Badge>
                      </td>
                      <td className="num-col">{r.count}</td>
                      <td className="num-col">
                        <Money kobo={r.cost} />
                      </td>
                      <td className="num-col">
                        <Money kobo={r.accumulatedDepreciation} />
                      </td>
                      <td className="num-col">
                        <Money kobo={r.netBookValue} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </>
  );
}
