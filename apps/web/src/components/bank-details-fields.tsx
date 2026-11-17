'use client';
import { Alert, SelectField, TextField } from '@barakah/ui';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useApi } from '@/lib/queries';

export type BankCheck = 'idle' | 'checking' | 'ok' | 'not_found' | 'unavailable';

/**
 * The bank and the account number, checked with the bank as soon as both are filled in: the name the bank holds the account in
 * is shown, so a mistyped number is caught before it becomes a bank account. If the bank's service is not available the
 * account can still be added, and is marked as not checked.
 */
export function BankDetailsFields({
  bankCode,
  bankName,
  accountNumber,
  onChange,
  onCheck,
}: {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  onChange: (v: { bankCode: string; bankName: string; accountNumber: string }) => void;
  onCheck: (c: BankCheck) => void;
}) {
  const directory = useApi<{ banks: Array<{ code: string; name: string }> }>(
    '/accounting/bank-directory',
  );
  const [state, setState] = useState<{ check: BankCheck; holder?: string }>({ check: 'idle' });
  const listed = directory.isSuccess && directory.data.banks.length > 0;
  const ready = bankCode !== '' && /^\d{10}$/.test(accountNumber);

  useEffect(() => {
    if (!ready) {
      setState({ check: 'idle' });
      onCheck('idle');
      return;
    }
    let live = true;
    setState({ check: 'checking' });
    onCheck('checking');
    const t = setTimeout(() => {
      api<{ accountName: string }>('/accounting/bank-accounts/verify', {
        method: 'POST',
        body: { bankCode, accountNumber },
      })
        .then((r) => {
          if (!live) return;
          setState({ check: 'ok', holder: r.accountName });
          onCheck('ok');
        })
        .catch((e) => {
          if (!live) return;
          const notFound = e instanceof ApiError && e.code === 'ACCOUNT_NOT_FOUND';
          setState({ check: notFound ? 'not_found' : 'unavailable' });
          onCheck(notFound ? 'not_found' : 'unavailable');
        });
    }, 350); // wait until typing pauses, so the bank is asked once
    return () => {
      live = false;
      clearTimeout(t);
    };
    // onCheck is the parent's setter and does not change what is asked
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bankCode, accountNumber, ready]);

  return (
    <>
      {listed ? (
        <SelectField
          label="Bank"
          value={bankCode}
          onChange={(e) => {
            const b = directory.data.banks.find((x) => x.code === e.target.value);
            onChange({ bankCode: b?.code ?? '', bankName: b?.name ?? '', accountNumber });
          }}
        >
          <option value="">Choose the bank…</option>
          {directory.data.banks.map((b) => (
            <option key={b.code} value={b.code}>
              {b.name}
            </option>
          ))}
        </SelectField>
      ) : (
        <TextField
          label="Bank"
          value={bankName}
          onChange={(e) => onChange({ bankCode: '', bankName: e.target.value, accountNumber })}
          hint={
            directory.isPending
              ? 'Loading banks…'
              : 'The bank list is not available, so this account cannot be checked.'
          }
        />
      )}
      <TextField
        label="Account number"
        inputMode="numeric"
        maxLength={10}
        value={accountNumber}
        onChange={(e) =>
          onChange({ bankCode, bankName, accountNumber: e.target.value.replace(/\D/g, '') })
        }
        hint={
          listed
            ? 'The 10-digit number. It is checked with the bank, and only the last four digits are shown afterwards.'
            : 'Digits only. Only the last four digits are shown afterwards.'
        }
        error={
          listed && bankCode && accountNumber && accountNumber.length < 10
            ? 'A bank account number is 10 digits.'
            : undefined
        }
      />
      <div role="status" aria-live="polite" style={{ gridColumn: '1 / -1' }}>
        {state.check === 'checking' && <p className="muted small">Checking with the bank…</p>}
        {state.check === 'ok' && (
          <Alert tone="success">
            The bank says this account belongs to <strong>{state.holder}</strong>. If that is not
            who you expected, check the number.
          </Alert>
        )}
        {state.check === 'not_found' && (
          <Alert tone="danger">
            The bank could not find that account. Check the bank and the 10-digit number.
          </Alert>
        )}
        {state.check === 'unavailable' && (
          <Alert tone="warning">
            The bank could not be reached to check this number. You can still add the account, but
            double-check it.
          </Alert>
        )}
      </div>
    </>
  );
}
