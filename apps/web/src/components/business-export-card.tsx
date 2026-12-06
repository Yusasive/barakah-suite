'use client';
import { Alert, Button, Card, useToast } from '@barakah/ui';
import { apiFile, saveFile } from '@/lib/api';
import { useSubmit } from '@/lib/use-submit';

/** An owner can take every record of the business with them (SEC-10, data portability). */
export function BusinessExportCard() {
  const toast = useToast();
  const s = useSubmit();
  return (
    <Card title="Download all business data">
      <p className="muted small">
        A zip with one spreadsheet (CSV) for each kind of record: customers, invoices, bills,
        journals, stock, staff, payroll and more. Passwords, sign-in links and the files attached to
        records are left out. Each download is noted in your audit log.
      </p>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <div className="actions" style={{ justifyContent: 'flex-end' }}>
        <Button
          variant="secondary"
          allowReadOnly
          loading={s.pending}
          onClick={() =>
            void s.run(async () => {
              const f = await apiFile('/org/export');
              saveFile(f.blob, f.fileName);
              toast('Your business data is downloading', 'success');
            })
          }
        >
          Download everything
        </Button>
      </div>
    </Card>
  );
}
