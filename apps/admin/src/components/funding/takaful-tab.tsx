'use client';
import { Button, Card, formatNaira, Skeleton, StatusBadge, TextField, useToast } from '@barakah/ui';
import { useCallback, useEffect, useState } from 'react';
import { act, ApiError, get } from '@/lib/api';
import type { TakafulPolicyAdminRow, TakafulProviderRow } from '@/lib/funding-admin';

/** Takaful Providers & Tenant Takaful Policies tab in Admin Console → Funding. */
export function TakafulTab({ onError }: { onError: (message: string | null) => void }) {
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [takafulProviders, setTakafulProviders] = useState<TakafulProviderRow[] | null>(null);
  const [takafulPolicies, setTakafulPolicies] = useState<TakafulPolicyAdminRow[] | null>(null);
  const [tpName, setTpName] = useState('');
  const [tpLicense, setTpLicense] = useState('');
  const [tpEmail, setTpEmail] = useState('');

  const load = useCallback(async () => {
    try {
      const takR = await get<{
        providers: TakafulProviderRow[];
        policies: TakafulPolicyAdminRow[];
      }>(`/admin/takaful-providers`);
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
