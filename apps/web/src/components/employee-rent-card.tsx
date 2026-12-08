'use client';
import {
  Alert,
  Button,
  Card,
  formatNaira,
  parseNairaToKobo,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

/**
 * The yearly rent an employee has told the business they pay. Under the Nigeria Tax Act 2025, 20% of it (up to
 * ₦500,000) comes off their taxable income before PAYE.
 */
export function EmployeeRentCard({
  employeeId,
  canEdit,
}: {
  employeeId: string;
  canEdit: boolean;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<{ annualRentKobo: string | null }>(`/payroll/employees/${employeeId}/rent`);
  const [draft, setDraft] = useState<string | null>(null);
  const save = useSubmit();
  const current = q.data?.annualRentKobo ?? null;
  const value =
    draft ?? (current && current !== '0' ? formatNaira(current, { symbol: false }) : '');
  const kobo = value.trim() ? parseNairaToKobo(value) : null;
  const bad = value.trim() !== '' && (kobo === null || kobo < 0n);

  return (
    <Card>
      <h2>Rent relief</h2>
      <p className="muted small">
        The rent this person pays in a year, as they have declared it. From 2026, 20% of it (up to
        ₦500,000) is taken off their taxable income before PAYE. Leave it blank if they have not
        declared any.
      </p>
      {q.isError && <Alert tone="danger">{q.error.message}</Alert>}
      <div className="form-grid">
        <TextField
          label="Annual rent (₦)"
          inputMode="decimal"
          value={value}
          onChange={(e) => setDraft(e.target.value)}
          disabled={!canEdit || q.isPending}
          error={bad ? 'Enter an amount, for example 1,200,000.' : undefined}
        />
      </div>
      {canEdit && (
        <Button
          small
          loading={save.pending}
          disabled={draft === null || bad}
          onClick={() =>
            void save.run(async () => {
              await api(`/payroll/employees/${employeeId}/rent`, {
                method: 'PUT',
                body: { annualRentKobo: kobo === null ? null : kobo.toString() },
              });
              setDraft(null);
              await qc.invalidateQueries();
              toast('Declared rent saved');
            })
          }
        >
          Save rent
        </Button>
      )}
    </Card>
  );
}
