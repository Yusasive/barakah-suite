'use client';
import { Alert, Badge, Button, Card, SelectField, TextField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

interface Status {
  connected: boolean;
  enabled: boolean;
  bankName: string | null;
  accountLast4: string | null;
  accountName: string | null;
}

/**
 * Where customers' card payments are settled. The owner picks a bank and types the account number; the bank says whose account it is,
 * and the owner confirms that name before anything is saved. Customers' money goes straight to this account, never through the platform.
 */
export function OnlinePaymentsCard({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const status = useApi<Status>('/accounting/online-payments');
  const [changing, setChanging] = useState(false);
  const banks = useApi<{ banks: Array<{ name: string; code: string }> }>(
    '/accounting/online-payments/banks',
    undefined,
    {
      enabled: canEdit && (changing || status.data?.connected === false),
    },
  );
  const [bankCode, setBankCode] = useState('');
  const [number, setNumber] = useState('');
  const [found, setFound] = useState<string | null>(null);
  const check = useSubmit();
  const save = useSubmit();
  const toggle = useSubmit();

  const numberOk = /^\d{10}$/.test(number);
  const edit = (fn: () => void) => {
    fn();
    setFound(null);
    check.clear();
  };
  const lookup = (e: FormEvent) => {
    e.preventDefault();
    if (!bankCode || !numberOk || found) return; // Enter while a name is shown must not look it up again
    void check.run(async () => {
      const r = await api<{ accountName: string }>('/accounting/online-payments/lookup', {
        method: 'POST',
        body: { bankCode, accountNumber: number },
      });
      setFound(r.accountName);
    });
  };
  const connect = () =>
    void save.run(async () => {
      await api('/accounting/online-payments', {
        method: 'PUT',
        body: { bankCode, accountNumber: number },
      });
      await qc.invalidateQueries();
      setChanging(false);
      setNumber('');
      setFound(null);
      toast('Online payments are on');
    });

  const s = status.data;
  const form = !s?.connected || changing;

  return (
    <Card title="Get paid online">
      <p className="muted small">
        Let customers pay an invoice by card from the link you send them. The money goes straight
        into your own bank account, and the invoice is marked paid automatically. The card company
        takes its usual fee.
      </p>
      {status.isPending ? null : status.isError ? (
        <Alert tone="danger">{status.error.message}</Alert>
      ) : (
        <>
          {s?.connected && !changing && (
            <div className="payout-summary">
              <div>
                <strong>
                  {s.bankName} ending {s.accountLast4}
                </strong>
                <div className="muted small">{s.accountName}</div>
              </div>
              <Badge tone={s.enabled ? 'success' : 'neutral'}>{s.enabled ? 'On' : 'Off'}</Badge>
              {canEdit && (
                <div className="row-actions">
                  {toggle.message && <Alert tone="danger">{toggle.message}</Alert>}
                  <Button
                    variant="secondary"
                    loading={toggle.pending}
                    onClick={() =>
                      void toggle.run(async () => {
                        await api('/accounting/online-payments', {
                          method: 'PATCH',
                          body: { enabled: !s.enabled },
                        });
                        await qc.invalidateQueries();
                        toast(s.enabled ? 'Online payments are off' : 'Online payments are on');
                      })
                    }
                  >
                    {s.enabled ? 'Turn off' : 'Turn on'}
                  </Button>
                  <Button variant="ghost" onClick={() => setChanging(true)}>
                    Change account
                  </Button>
                </div>
              )}
            </div>
          )}
          {form &&
            (canEdit ? (
              <form onSubmit={lookup} noValidate>
                {check.message && !found && (
                  <Alert tone="warning">
                    {check.error instanceof ApiError && check.error.code === 'ACCOUNT_NOT_FOUND'
                      ? 'The bank could not find that account. Check the bank and the 10-digit number.'
                      : check.message}
                  </Alert>
                )}
                {save.message && <Alert tone="danger">{save.message}</Alert>}
                <div className="form-grid">
                  <SelectField
                    label="Bank"
                    value={bankCode}
                    onChange={(e) => edit(() => setBankCode(e.target.value))}
                    required
                  >
                    <option value="">
                      {banks.isPending ? 'Loading banks…' : 'Choose your bank…'}
                    </option>
                    {banks.data?.banks.map((b) => (
                      <option key={b.code} value={b.code}>
                        {b.name}
                      </option>
                    ))}
                  </SelectField>
                  <TextField
                    label="Account number"
                    inputMode="numeric"
                    maxLength={10}
                    value={number}
                    onChange={(e) => edit(() => setNumber(e.target.value.replace(/\D/g, '')))}
                    required
                    hint="The 10-digit number"
                  />
                </div>
                {found ? (
                  <Alert tone="info">
                    The bank says this account belongs to <strong>{found}</strong>. Is that your
                    business? Money from your customers will be paid into it.
                    <div className="row-actions" style={{ marginBlockStart: 8 }}>
                      <Button type="button" loading={save.pending} onClick={connect}>
                        Yes, pay into this account
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setFound(null)}>
                        No, change it
                      </Button>
                    </div>
                  </Alert>
                ) : (
                  <div className="row-actions">
                    <Button type="submit" loading={check.pending} disabled={!bankCode || !numberOk}>
                      Check account
                    </Button>
                    {changing && (
                      <Button
                        allowReadOnly
                        type="button"
                        variant="ghost"
                        onClick={() => setChanging(false)}
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                )}
              </form>
            ) : (
              <p className="muted">Online payment is not set up yet. Ask the owner.</p>
            ))}
        </>
      )}
    </Card>
  );
}
