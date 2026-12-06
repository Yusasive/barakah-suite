'use client';
import { Button, Card, formatNaira, Skeleton, StatusBadge, TextField, useToast } from '@barakah/ui';
import { useCallback, useEffect, useState } from 'react';
import { act, ApiError, get } from '@/lib/api';
import type {
  TakafulPolicyAdminRow,
  TakafulProviderRow,
  ZakahFoundationRow,
} from '@/lib/funding-admin';

/**
 * Accredited Zakah foundations and Takaful providers: the Funding page's "Foundations & takaful" tab, which owns its
 * data and forms (ADM-05: moved out of the 2,400-line Funding page).
 */
export function FoundationsTab({ onError }: { onError: (message: string | null) => void }) {
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [foundations, setFoundations] = useState<ZakahFoundationRow[] | null>(null);
  const [takafulProviders, setTakafulProviders] = useState<TakafulProviderRow[] | null>(null);
  const [takafulPolicies, setTakafulPolicies] = useState<TakafulPolicyAdminRow[] | null>(null);
  const [fName, setFName] = useState('');
  const [fReg, setFReg] = useState('');
  const [fBank, setFBank] = useState('');
  const [fAccNo, setFAccNo] = useState('');
  const [fAccName, setFAccName] = useState('');
  const [tpName, setTpName] = useState('');
  const [tpLicense, setTpLicense] = useState('');
  const [tpEmail, setTpEmail] = useState('');

  const load = useCallback(async () => {
    try {
      const [fndR, takR] = await Promise.all([
        get<{ foundations: ZakahFoundationRow[] }>(`/admin/zakah-foundations`),
        get<{ providers: TakafulProviderRow[]; policies: TakafulPolicyAdminRow[] }>(
          `/admin/takaful-providers`,
        ),
      ]);
      setFoundations(fndR.foundations);
      setTakafulProviders(takR.providers);
      setTakafulPolicies(takR.policies);
      onError(null);
    } catch (e) {
      onError((e as ApiError).message);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div style={{ display: 'grid', gap: 16 }}>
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

      <Card title="Takaful Providers">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusyId('takaful-provider');
            try {
              await act('POST', '/admin/takaful-providers', {
                name: tpName,
                licenseNo: tpLicense || undefined,
                contactEmail: tpEmail || undefined,
              });
              toast('Takaful provider added', 'success');
              setTpName('');
              setTpLicense('');
              setTpEmail('');
              await load();
            } catch (err) {
              toast((err as Error).message, 'danger');
            } finally {
              setBusyId(null);
            }
          }}
          style={{
            display: 'flex',
            gap: 10,
            alignItems: 'flex-end',
            flexWrap: 'wrap',
            marginBottom: 14,
          }}
        >
          <TextField
            label="Provider name"
            required
            value={tpName}
            onChange={(e) => setTpName(e.target.value)}
          />
          <TextField
            label="NAICOM License"
            value={tpLicense}
            onChange={(e) => setTpLicense(e.target.value)}
          />
          <TextField
            label="Contact e-mail"
            type="email"
            value={tpEmail}
            onChange={(e) => setTpEmail(e.target.value)}
          />
          <Button type="submit" loading={busyId === 'takaful-provider'}>
            Add Takaful provider
          </Button>
        </form>
        {!takafulProviders ? (
          <Skeleton />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>NAICOM License</th>
                  <th>Email</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {takafulProviders.map((tp) => (
                  <tr key={tp.id}>
                    <td>
                      <strong>{tp.name}</strong>
                    </td>
                    <td>{tp.license_no ?? '—'}</td>
                    <td>{tp.contact_email ?? '—'}</td>
                    <td>
                      <StatusBadge status={tp.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Tenant Takaful Policies">
        {!takafulPolicies ? (
          <Skeleton />
        ) : takafulPolicies.length === 0 ? (
          <p className="small muted">No tenant Takaful policies enrolled yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Policy</th>
                  <th>Provider</th>
                  <th>Type</th>
                  <th className="num-col">Contribution</th>
                  <th className="num-col">Coverage</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {takafulPolicies.map((p) => (
                  <tr key={p.id}>
                    <td>{p.company_name}</td>
                    <td>
                      <strong>{p.programme_name}</strong>
                      <div className="small muted">{p.policy_no}</div>
                    </td>
                    <td>{p.provider_name}</td>
                    <td>{p.coverage_type}</td>
                    <td className="num num-col">{formatNaira(p.contribution_kobo)}</td>
                    <td className="num num-col">{formatNaira(p.coverage_amount_kobo)}</td>
                    <td>
                      <StatusBadge status={p.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
