'use client';
import { Button, Card, Skeleton, StatusBadge, TextField, useToast } from '@barakah/ui';
import { useCallback, useEffect, useState } from 'react';
import { act, ApiError, get } from '@/lib/api';
import type { ZakahFoundationRow } from '@/lib/funding-admin';

/** Accredited Zakah Foundations tab in Admin Console → Funding. */
export function FoundationsTab({ onError }: { onError: (message: string | null) => void }) {
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [foundations, setFoundations] = useState<ZakahFoundationRow[] | null>(null);
  const [fName, setFName] = useState('');
  const [fReg, setFReg] = useState('');
  const [fBank, setFBank] = useState('');
  const [fAccNo, setFAccNo] = useState('');
  const [fAccName, setFAccName] = useState('');

  const load = useCallback(async () => {
    try {
      const fndR = await get<{ foundations: ZakahFoundationRow[] }>(`/admin/zakah-foundations`);
      setFoundations(fndR.foundations);
      onError(null);
    } catch (e) {
      onError((e as ApiError).message);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card title="Accredited Zakah Foundations">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusyId('foundation');
          try {
            await act('POST', '/admin/zakah-foundations', {
              name: fName,
              registrationNo: fReg || undefined,
              bankName: fBank,
              bankAccountNo: fAccNo,
              bankAccountName: fAccName,
            });
            toast('Zakah foundation added', 'success');
            setFName('');
            setFReg('');
            setFBank('');
            setFAccNo('');
            setFAccName('');
            await load();
          } catch (err) {
            toast((err as Error).message, 'danger');
          } finally {
            setBusyId(null);
          }
        }}
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 10,
          alignItems: 'end',
          marginBottom: 14,
        }}
      >
        <TextField
          label="Foundation name"
          required
          value={fName}
          onChange={(e) => setFName(e.target.value)}
        />
        <TextField label="CAC Reg No" value={fReg} onChange={(e) => setFReg(e.target.value)} />
        <TextField
          label="Bank name"
          required
          value={fBank}
          onChange={(e) => setFBank(e.target.value)}
        />
        <TextField
          label="Account number"
          required
          value={fAccNo}
          onChange={(e) => setFAccNo(e.target.value)}
        />
        <TextField
          label="Account name"
          required
          value={fAccName}
          onChange={(e) => setFAccName(e.target.value)}
        />
        <Button type="submit" loading={busyId === 'foundation'}>
          Add foundation
        </Button>
      </form>
      {!foundations ? (
        <Skeleton />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Foundation</th>
                <th>Reg No</th>
                <th>Settlement Account</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {foundations.map((f) => (
                <tr key={f.id}>
                  <td>
                    <strong>{f.name}</strong>
                    {f.email && <div className="small muted">{f.email}</div>}
                  </td>
                  <td>{f.registration_no ?? '—'}</td>
                  <td>
                    {f.bank_name} · <code>{f.bank_account_no}</code> ({f.bank_account_name})
                  </td>
                  <td>
                    <StatusBadge status={f.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
