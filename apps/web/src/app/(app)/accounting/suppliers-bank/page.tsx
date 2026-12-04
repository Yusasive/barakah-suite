'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface SupplierBankAccount {
  id: string;
  contactId: string;
  supplierName: string;
  bankName: string;
  accountName: string;
  maskedAccountNumber: string | null;
  bankCode: string | null;
  isVerified: boolean;
  isPreferred: boolean;
  status: 'active' | 'inactive';
}

interface SupplierContact {
  id: string;
  name: string;
}

export default function SuppliersBankPage() {
  const toast = useToast();
  const [accounts, setAccounts] = useState<SupplierBankAccount[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [contactId, setContactId] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [bankCode, setBankCode] = useState('');
  const [isPreferred, setIsPreferred] = useState(true);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const [bankRes, supRes] = await Promise.all([
        api<{ accounts: SupplierBankAccount[] }>('/accounting/suppliers-bank'),
        api<{ contacts: SupplierContact[] } | SupplierContact[]>(
          '/accounting/contacts?kind=supplier',
        ).catch(() => []),
      ]);
      const supList = Array.isArray(supRes) ? supRes : (supRes.contacts ?? []);
      setAccounts(bankRes.accounts);
      setSuppliers(supList);
      if (supList.length > 0 && !contactId) setContactId(supList[0]!.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [contactId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/accounting/suppliers-bank', {
        method: 'POST',
        body: {
          contactId,
          bankName: bankName.trim(),
          accountName: accountName.trim(),
          accountNumber: accountNumber.trim(),
          bankCode: bankCode.trim() || undefined,
          isPreferred,
        },
      });
      toast('Supplier bank account added', 'success');
      setOpen(false);
      setBankName('');
      setAccountName('');
      setAccountNumber('');
      setBankCode('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function patchAccount(id: string, body: Record<string, unknown>, msg: string) {
    setBusy(true);
    try {
      await api(`/accounting/suppliers-bank/${id}`, { method: 'PATCH', body });
      toast(msg, 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Suppliers Bank Accounts"
        sub="Verified payout bank accounts for suppliers. Account numbers stay masked after entry."
        actions={<Button onClick={() => setOpen(true)}>Add supplier bank</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && <Skeleton lines={5} />}

      {!loading && accounts.length === 0 && (
        <EmptyState title="No supplier bank accounts">
          Record a verified settlement account for your suppliers.
        </EmptyState>
      )}

      {!loading && accounts.length > 0 && (
        <Card>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Bank</th>
                  <th>Account Name</th>
                  <th>Account No</th>
                  <th>Badges</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.supplierName}</strong>
                    </td>
                    <td>{a.bankName}</td>
                    <td>{a.accountName}</td>
                    <td>
                      <code>{a.maskedAccountNumber ?? '—'}</code>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <Badge tone={a.status === 'active' ? 'success' : 'neutral'}>
                          {a.status}
                        </Badge>
                        {a.isVerified && <Badge tone="info">Verified</Badge>}
                        {a.isPreferred && <Badge tone="success">Preferred</Badge>}
                      </div>
                    </td>
                    <td>
                      <div className="actions">
                        {!a.isVerified && (
                          <Button
                            small
                            variant="secondary"
                            disabled={busy}
                            onClick={() =>
                              void patchAccount(a.id, { isVerified: true }, 'Marked as verified')
                            }
                          >
                            Verify
                          </Button>
                        )}
                        {!a.isPreferred && a.status === 'active' && (
                          <Button
                            small
                            variant="secondary"
                            disabled={busy}
                            onClick={() =>
                              void patchAccount(a.id, { isPreferred: true }, 'Set as preferred')
                            }
                          >
                            Set preferred
                          </Button>
                        )}
                        <Button
                          small
                          variant={a.status === 'active' ? 'danger' : 'secondary'}
                          disabled={busy}
                          onClick={() =>
                            void patchAccount(
                              a.id,
                              { status: a.status === 'active' ? 'inactive' : 'active' },
                              'Updated status',
                            )
                          }
                        >
                          {a.status === 'active' ? 'Deactivate' : 'Activate'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Add supplier bank account">
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Supplier"
            required
            value={contactId}
            onChange={(e) => setContactId(e.target.value)}
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Bank name"
            required
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
          />
          <TextField
            label="Account holder name"
            required
            value={accountName}
            onChange={(e) => setAccountName(e.target.value)}
          />
          <TextField
            label="Account number (NUBAN)"
            required
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value)}
          />
          <TextField
            label="Bank NIP code (optional)"
            value={bankCode}
            onChange={(e) => setBankCode(e.target.value)}
          />
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            <input
              type="checkbox"
              checked={isPreferred}
              onChange={(e) => setIsPreferred(e.target.checked)}
            />
            Default preferred payout account
          </label>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save bank account
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
