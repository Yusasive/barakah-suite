'use client';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, get } from '@/lib/api';
import { loadError, type OnError, useFundingAction } from './shared';

type Integration = 'directory' | 'referral' | 'connected';
interface Provider {
  id: string;
  name: string;
  kind: string;
  regulator: string | null;
  licenceNo: string | null;
  shariahBoard: string | null;
  description: string | null;
  website: string | null;
  contactEmail: string | null;
  products: Array<{ name: string; type?: string; note?: string | null }>;
  integrationStatus: Integration;
  isActive: boolean;
  sortOrder: number;
}
interface Referral {
  id: string;
  company_name: string;
  provider_name: string;
  product: string | null;
  amount_kobo: string | null;
  contact_name: string;
  contact_phone: string | null;
  contact_email: string | null;
  message: string | null;
  status: string;
  staff_note: string | null;
  created_at: string;
}

const KINDS: Array<[string, string]> = [
  ['fund_manager', 'Fund manager'],
  ['bank', 'Non-interest bank'],
  ['sukuk_issuer', 'Sukuk issuer'],
  ['takaful', 'Takaful operator'],
  ['other', 'Other'],
];
const STATUSES = ['sent', 'passed_on', 'in_touch', 'invested', 'closed'] as const;

/**
 * Ethical investment providers shown to businesses, and the requests businesses send to invest with them. A provider
 * takes requests only once there is an agreement with them; "connected" is for a provider linked by API.
 */
export function InvestmentProvidersTab({ onError }: { onError: OnError }) {
  const { busyId, run } = useFundingAction();
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [referrals, setReferrals] = useState<Referral[] | null>(null);
  const [editing, setEditing] = useState<Provider | 'new' | null>(null);
  const [f, setF] = useState({
    name: '',
    kind: 'fund_manager',
    regulator: '',
    licenceNo: '',
    shariahBoard: '',
    description: '',
    website: '',
    contactEmail: '',
    products: '',
    integrationStatus: 'directory' as Integration,
    isActive: true,
  });
  const [noteFor, setNoteFor] = useState<Referral | null>(null);
  const [note, setNote] = useState('');
  const [nextStatus, setNextStatus] = useState<(typeof STATUSES)[number]>('passed_on');

  const load = useCallback(async () => {
    try {
      const [p, r] = await Promise.all([
        get<{ providers: Provider[] }>('/admin/investments/providers'),
        get<{ referrals: Referral[] }>('/admin/investments/referrals'),
      ]);
      setProviders(p.providers);
      setReferrals(r.referrals);
      onError(null);
    } catch (e) {
      onError(loadError(e));
    }
  }, [onError]);
  useEffect(() => {
    void load();
  }, [load]);

  const edit = (p: Provider | 'new') => {
    setEditing(p);
    setF(
      p === 'new'
        ? {
            name: '',
            kind: 'fund_manager',
            regulator: '',
            licenceNo: '',
            shariahBoard: '',
            description: '',
            website: '',
            contactEmail: '',
            products: '',
            integrationStatus: 'directory',
            isActive: true,
          }
        : {
            name: p.name,
            kind: p.kind,
            regulator: p.regulator ?? '',
            licenceNo: p.licenceNo ?? '',
            shariahBoard: p.shariahBoard ?? '',
            description: p.description ?? '',
            website: p.website ?? '',
            contactEmail: p.contactEmail ?? '',
            products: p.products
              .map((x) => [x.name, x.type ?? '', x.note ?? ''].join(' | ').replace(/( \| )+$/, ''))
              .join('\n'),
            integrationStatus: p.integrationStatus,
            isActive: p.isActive,
          },
    );
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const products = f.products
      .split('\n')
      .map((l) => l.split('|').map((x) => x.trim()))
      .filter((p) => p[0] && p[0].length >= 2)
      .map(([name, type, note]) => ({
        name: name!,
        ...(type ? { type } : {}),
        ...(note ? { note } : {}),
      }));
    const body = {
      name: f.name.trim(),
      kind: f.kind,
      regulator: f.regulator.trim() || null,
      licenceNo: f.licenceNo.trim() || null,
      shariahBoard: f.shariahBoard.trim() || null,
      description: f.description.trim() || null,
      website: f.website.trim() || null,
      contactEmail: f.contactEmail.trim() || null,
      products,
      integrationStatus: f.integrationStatus,
      isActive: f.isActive,
    };
    void run(
      'provider',
      async () => {
        await act(
          'POST',
          editing === 'new'
            ? '/admin/investments/providers'
            : `/admin/investments/providers/${(editing as Provider).id}`,
          body,
        );
        setEditing(null);
        await load();
      },
      { message: 'Provider saved' },
    );
  };

  const updateReferral = (e: FormEvent) => {
    e.preventDefault();
    if (!noteFor) return;
    void run(
      noteFor.id,
      async () => {
        await act('POST', `/admin/investments/referrals/${noteFor.id}`, {
          status: nextStatus,
          staffNote: note.trim() || null,
        });
        setNoteFor(null);
        await load();
      },
      { message: 'Referral updated' },
    );
  };

  if (!providers || !referrals) return <Skeleton lines={6} />;

  return (
    <>
      <Card>
        <div className="card-head">
          <h2>Ethical investment providers</h2>
          <Button onClick={() => edit('new')}>List a provider</Button>
        </div>
        <p className="small muted">
          Businesses see active providers under Halal Finance, Investments. Only list a provider’s
          licence, Shari’ah board and products as they publish them. Set “Takes requests” once there
          is an agreement to receive referrals.
        </p>
        {providers.length === 0 ? (
          <EmptyState icon="landmark" title="No providers listed">
            List the halal fund managers, non-interest banks and Sukuk issuers businesses can invest
            with.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Regulator</th>
                  <th>Products</th>
                  <th>How</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {providers.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.name}</strong>
                      {!p.isActive && <Badge tone="neutral">Hidden</Badge>}
                    </td>
                    <td>
                      {p.regulator ?? '—'}
                      {p.licenceNo ? ` (${p.licenceNo})` : ''}
                    </td>
                    <td>{p.products.length}</td>
                    <td>
                      <Badge tone={p.integrationStatus === 'directory' ? 'neutral' : 'info'}>
                        {p.integrationStatus === 'directory'
                          ? 'Directory only'
                          : p.integrationStatus === 'referral'
                            ? 'Takes requests'
                            : 'Connected'}
                      </Badge>
                    </td>
                    <td className="row-actions">
                      <Button small variant="secondary" onClick={() => edit(p)}>
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Requests from businesses">
        {referrals.length === 0 ? (
          <p className="small muted">No business has asked to invest with a provider yet.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Provider</th>
                  <th>Product</th>
                  <th className="num-col">Amount</th>
                  <th>Contact</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {referrals.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.company_name}</strong>
                      {r.message && <span className="cell-sub muted small">{r.message}</span>}
                    </td>
                    <td>{r.provider_name}</td>
                    <td>{r.product ?? '—'}</td>
                    <td className="num-col">{r.amount_kobo ? formatNaira(r.amount_kobo) : '—'}</td>
                    <td>
                      {r.contact_name}
                      <span className="cell-sub muted small">
                        {[r.contact_phone, r.contact_email].filter(Boolean).join(' · ')}
                      </span>
                    </td>
                    <td>
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="row-actions">
                      <Button
                        small
                        variant="secondary"
                        loading={busyId === r.id}
                        onClick={() => {
                          setNoteFor(r);
                          setNote(r.staff_note ?? '');
                          setNextStatus(
                            r.status === 'sent' ? 'passed_on' : (r.status as typeof nextStatus),
                          );
                        }}
                      >
                        Update
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'List a provider' : 'Edit provider'}
        wide
      >
        <form onSubmit={save} style={{ display: 'grid', gap: 12 }}>
          <div className="form-grid">
            <TextField
              label="Name"
              required
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
            <SelectField
              label="Kind"
              value={f.kind}
              onChange={(e) => setF({ ...f, kind: e.target.value })}
            >
              {KINDS.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Regulator"
              placeholder="e.g. SEC Nigeria, CBN, NAICOM"
              value={f.regulator}
              onChange={(e) => setF({ ...f, regulator: e.target.value })}
            />
            <TextField
              label="Licence number"
              value={f.licenceNo}
              onChange={(e) => setF({ ...f, licenceNo: e.target.value })}
            />
            <TextField
              label="Website"
              type="url"
              placeholder="https://"
              value={f.website}
              onChange={(e) => setF({ ...f, website: e.target.value })}
            />
            <TextField
              label="Contact e-mail (for referrals)"
              type="email"
              value={f.contactEmail}
              onChange={(e) => setF({ ...f, contactEmail: e.target.value })}
            />
            <SelectField
              label="How businesses reach them"
              value={f.integrationStatus}
              onChange={(e) => setF({ ...f, integrationStatus: e.target.value as Integration })}
            >
              <option value="directory">Directory only (their website)</option>
              <option value="referral">Takes requests through Barakah</option>
              <option value="connected">Connected by API</option>
            </SelectField>
            <SelectField
              label="Shown to businesses"
              value={f.isActive ? 'yes' : 'no'}
              onChange={(e) => setF({ ...f, isActive: e.target.value === 'yes' })}
            >
              <option value="yes">Yes</option>
              <option value="no">No (hidden)</option>
            </SelectField>
          </div>
          <TextField
            label="Shari’ah board"
            value={f.shariahBoard}
            onChange={(e) => setF({ ...f, shariahBoard: e.target.value })}
          />
          <TextAreaField
            label="Description"
            rows={3}
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
          <TextAreaField
            label="Products"
            rows={4}
            placeholder={
              'One a line: name | type | note\nHalal Equity Fund | Mutual fund | Open to new investors'
            }
            value={f.products}
            onChange={(e) => setF({ ...f, products: e.target.value })}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === 'provider'}>
              Save provider
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={noteFor !== null} onClose={() => setNoteFor(null)} title="Update request">
        <form onSubmit={updateReferral} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Status"
            value={nextStatus}
            onChange={(e) => setNextStatus(e.target.value as typeof nextStatus)}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </SelectField>
          <TextAreaField
            label="Note (the business sees this)"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setNoteFor(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === noteFor?.id}>
              Save
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
