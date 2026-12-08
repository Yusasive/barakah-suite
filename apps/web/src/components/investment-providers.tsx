'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  parseNairaToKobo,
  SelectField,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface Provider {
  id: string;
  name: string;
  kind: string;
  regulator: string | null;
  licenceNo: string | null;
  shariahBoard: string | null;
  description: string | null;
  website: string | null;
  products: Array<{
    name: string;
    type?: string;
    minimumKobo?: string | null;
    note?: string | null;
  }>;
  integrationStatus: 'directory' | 'referral' | 'connected';
}

interface Referral {
  id: string;
  provider_name: string;
  product: string | null;
  amount_kobo: string | null;
  status: string;
  staff_note: string | null;
  created_at: string;
}

const KIND: Record<string, string> = {
  fund_manager: 'Fund manager',
  bank: 'Non-interest bank',
  sukuk_issuer: 'Sukuk issuer',
  takaful: 'Takaful',
  other: 'Provider',
};

const HOW: Record<Provider['integrationStatus'], [string, 'neutral' | 'info' | 'success']> = {
  directory: ['For information', 'neutral'],
  referral: ['Request through Barakah', 'info'],
  connected: ['Connected', 'success'],
};

/**
 * Ethical investment providers Barakah lists, and the requests this business has sent to invest with one. A request
 * goes to the Barakah team, who pass it to the provider: no money moves from here.
 */
export function InvestmentProviders() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can, state } = useSession();
  const providersQ = useApi<{ providers: Provider[] }>('/investments/providers');
  const referralsQ = useApi<{ referrals: Referral[] }>('/investments/referrals');
  const [target, setTarget] = useState<Provider | null>(null);
  const [product, setProduct] = useState('');
  const [amount, setAmount] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const open = (p: Provider) => {
    setTarget(p);
    setProduct(p.products[0]?.name ?? '');
    setAmount('');
    setMessage('');
    if (state.status === 'ready') {
      setName((n) => n || state.me.name || '');
      setEmail((e) => e || state.me.email || '');
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    const kobo = amount.trim() ? parseNairaToKobo(amount) : null;
    if (amount.trim() && (!kobo || kobo <= 0n)) {
      toast('Enter a valid amount, or leave it blank.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/investments/referrals', {
        method: 'POST',
        body: {
          providerId: target.id,
          product: product || null,
          amountKobo: kobo ? kobo.toString() : null,
          contactName: name.trim(),
          contactPhone: phone.trim() || null,
          contactEmail: email.trim() || null,
          message: message.trim() || null,
        },
      });
      await qc.invalidateQueries();
      toast(`Request sent. The Barakah team will put you in touch with ${target.name}.`, 'success');
      setTarget(null);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const providers = providersQ.data?.providers ?? [];
  const referrals = referralsQ.data?.referrals ?? [];

  return (
    <>
      <Card title="Ethical investment providers">
        <p className="small muted">
          Halal fund managers, non-interest banks and Sukuk issuers. Check a provider’s licence and
          Shari’ah board before investing; Barakah lists them but does not give investment advice.
        </p>
        {providersQ.isError ? (
          <Alert tone="danger">{providersQ.error.message}</Alert>
        ) : providers.length === 0 ? (
          <EmptyState icon="landmark" title="No providers listed yet">
            The Barakah team is adding ethical investment providers. They will appear here.
          </EmptyState>
        ) : (
          <div className="cols-2">
            {providers.map((p) => (
              <Card key={p.id} className="lift">
                <div className="card-head" style={{ alignItems: 'flex-start' }}>
                  <div>
                    <h3>{p.name}</h3>
                    <p className="small muted">
                      {KIND[p.kind] ?? p.kind}
                      {p.regulator ? ` · Regulated by ${p.regulator}` : ''}
                      {p.licenceNo ? ` (${p.licenceNo})` : ''}
                    </p>
                  </div>
                  <Badge tone={HOW[p.integrationStatus][1]}>{HOW[p.integrationStatus][0]}</Badge>
                </div>
                {p.description && <p className="small">{p.description}</p>}
                {p.shariahBoard && <p className="small muted">Shari’ah board: {p.shariahBoard}</p>}
                {p.products.length > 0 && (
                  <ul className="list small">
                    {p.products.map((x) => (
                      <li key={x.name}>
                        <span>
                          <strong>{x.name}</strong>
                          {[
                            x.type,
                            x.minimumKobo ? `from ${formatNaira(x.minimumKobo)}` : null,
                            x.note,
                          ]
                            .filter(Boolean)
                            .map((t) => ` · ${t}`)
                            .join('')}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="actions">
                  {p.integrationStatus !== 'directory' && can('funding:investment:create') && (
                    <Button small onClick={() => open(p)}>
                      Request to invest
                    </Button>
                  )}
                  {p.website && (
                    <a
                      className="btn btn-secondary btn-sm"
                      href={p.website}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Visit website
                    </a>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </Card>

      {referrals.length > 0 && (
        <Card title="My requests to providers">
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Product</th>
                  <th className="num-col">Amount</th>
                  <th>Status</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {referrals.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.provider_name}</strong>
                    </td>
                    <td>{r.product ?? '—'}</td>
                    <td className="num-col">{r.amount_kobo ? formatNaira(r.amount_kobo) : '—'}</td>
                    <td>
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="small muted">{r.staff_note ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(target)}
        onClose={() => setTarget(null)}
        title={`Request to invest · ${target?.name ?? ''}`}
      >
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <p className="small muted">
            The Barakah team passes your request to {target?.name} and they contact you. Nothing is
            invested and no money moves until you agree terms with them.
          </p>
          {(target?.products.length ?? 0) > 0 && (
            <SelectField
              label="Product"
              value={product}
              onChange={(e) => setProduct(e.target.value)}
            >
              {target!.products.map((x) => (
                <option key={x.name} value={x.name}>
                  {x.name}
                </option>
              ))}
              <option value="">Not sure yet</option>
            </SelectField>
          )}
          <MoneyField
            label="Amount you are thinking of (optional)"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <TextField
            label="Your name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="form-grid">
            <TextField
              label="Phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
            <TextField
              label="E-mail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <TextAreaField
            label="Anything they should know (optional)"
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} disabled={name.trim().length < 2}>
              Send request
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
