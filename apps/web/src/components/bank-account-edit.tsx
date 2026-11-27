'use client';
import { Alert, Button, Modal, TextField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BankDetailsFields, type BankCheck } from '@/components/bank-details-fields';
import { api } from '@/lib/api';
import type { BankAccount } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

/** Rename a bank account, or give it its bank and number (which are checked with the bank). Opens from the list and from the account's own page. */
export function EditBankAccount({
  b,
  open,
  onClose,
}: {
  b: BankAccount;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={`Edit ${b.name}`}>
      {open && <EditAccountForm b={b} onClose={onClose} />}
    </Modal>
  );
}

function EditAccountForm({ b, onClose }: { b: BankAccount; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState(b.name);
  const [bank, setBank] = useState({ bankCode: '', bankName: b.bankName ?? '', accountNumber: '' });
  const [check, setCheck] = useState<BankCheck>('idle');
  const s = useSubmit();
  const changingBank = bank.bankCode !== '';
  const blocked =
    name.trim().length < 2 ||
    check === 'checking' ||
    check === 'not_found' ||
    (changingBank && !/^\d{10}$/.test(bank.accountNumber));
  return (
    <>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (blocked) return;
          void s.run(async () => {
            await api(`/accounting/bank-accounts/${b.id}`, {
              method: 'PATCH',
              body: {
                name: name.trim(),
                ...(bank.bankCode
                  ? { bankCode: bank.bankCode, accountNumber: bank.accountNumber }
                  : {
                      bankName: bank.bankName.trim() || null,
                      ...(bank.accountNumber ? { accountNumber: bank.accountNumber } : {}),
                    }),
              },
            });
            await qc.invalidateQueries();
            onClose();
            toast('Account saved');
          });
        }}
      >
        <div className="form-grid">
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <BankDetailsFields
            bankCode={bank.bankCode}
            bankName={bank.bankName}
            accountNumber={bank.accountNumber}
            onChange={setBank}
            onCheck={setCheck}
          />
        </div>
        <p className="muted small">
          {b.accountNumber
            ? `Now ending ${b.accountNumber.slice(-4)}${b.verified && b.accountHolder ? `, verified as ${b.accountHolder}` : ''}. Leave the bank and number as they are to keep them.`
            : 'Choose the bank and type the account number to add them.'}
        </p>
        <div className="modal-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending} disabled={blocked}>
            Save changes
          </Button>
        </div>
      </form>
    </>
  );
}
