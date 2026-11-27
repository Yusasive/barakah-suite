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
  useToast,
} from '@barakah/ui';
import { apiFile, saveFile } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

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

interface MyPayslip {
  itemId: string;
  runId: string;
  runNumber: string;
  periodYear: number;
  periodMonth: number;
  runStatus: string;
  grossPay: string;
  totalDeductions: string;
  netPay: string;
}

export default function MyPayslipsPage() {
  const { can } = useSession();
  const toast = useToast();
  const s = useSubmit();

  const q = useApi<{ payslips: MyPayslip[] }>('/payroll/payslips/mine');
  const payslips = q.data?.payslips ?? [];

  const downloadPdf = (itemId: string) =>
    void s.run(async () => {
      const f = await apiFile(`/payroll/payslips/${itemId}/pdf`);
      saveFile(f.blob, f.fileName);
      toast('Payslip PDF downloaded');
    });

  return (
    <>
      <PageHead
        title="My payslips"
        sub="View and download PDF payslips for your approved and paid salary runs."
      />

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : payslips.length === 0 ? (
          <EmptyState icon="file-text" title="No payslips available yet">
            Your approved and paid payslips will appear here once your login is linked to your
            employee record.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Run</th>
                  <th>Status</th>
                  <th className="num-col">Gross</th>
                  <th className="num-col">Deductions</th>
                  <th className="num-col">Net pay</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {payslips.map((p) => (
                  <tr key={p.itemId}>
                    <td>
                      <strong>
                        {MONTHS[p.periodMonth - 1]} {p.periodYear}
                      </strong>
                    </td>
                    <td className="mono">{p.runNumber}</td>
                    <td>
                      <Badge tone={p.runStatus === 'paid' ? 'success' : 'info'}>
                        {p.runStatus}
                      </Badge>
                    </td>
                    <td className="num-col">
                      <Money kobo={p.grossPay} />
                    </td>
                    <td className="num-col">
                      <Money kobo={p.totalDeductions} />
                    </td>
                    <td className="num-col">
                      <strong>
                        <Money kobo={p.netPay} />
                      </strong>
                    </td>
                    <td className="num-col">
                      {can('payroll:payslip:export') && (
                        <Button
                          allowReadOnly
                          small
                          variant="secondary"
                          loading={s.pending}
                          onClick={() => downloadPdf(p.itemId)}
                        >
                          <Icon name="download" size="sm" /> PDF
                        </Button>
                      )}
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
