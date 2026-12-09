'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  PageHead,
  SelectField,
  Skeleton,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

type Focus = 'zakah' | 'waqf' | 'zakah_waqf';

interface ListingRequest {
  id: string;
  kind: 'accreditation' | 'feature';
  status: 'pending' | 'approved' | 'declined' | 'withdrawn';
  details: Partial<Record<string, string>>;
  note: string | null;
  decision_note: string | null;
  reviewed_at: string | null;
  created_at: string;
}

interface Listing {
  foundation: {
    id: string;
    name: string;
    registration_no: string | null;
    email: string | null;
    phone: string | null;
    focus: Focus;
    description: string | null;
    location: string | null;
    website: string | null;
    bank_name: string;
    bank_account_no: string;
    bank_account_name: string;
    status: 'active' | 'inactive';
    is_featured: boolean;
    approved_at: string | null;
  } | null;
  accreditation: ListingRequest | null;
  feature: ListingRequest | null;
  organisationName: string;
}

const FOCUS_LABEL: Record<Focus, string> = {
  zakah: 'Zakah',
  waqf: 'Waqf',
  zakah_waqf: 'Zakah & Waqf',
};

const empty = {
  name: '',
  registrationNo: '',
  email: '',
  phone: '',
  focus: 'zakah_waqf' as Focus,
  description: '',
  location: '',
  website: '',
  bankName: '',
  bankAccountNo: '',
  bankAccountName: '',
  note: '',
};

/**
 * Accreditation and listing for a Zakah & Waqf organisation: apply to appear among the accredited foundations that
 * businesses on Barakah remit Zakah to, keep the listing up to date, and ask to be featured at the top of it.
 */
export default function FoundationListingPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<Listing>('/foundation/listing');
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState(false);
  const [featureNote, setFeatureNote] = useState('');
  const [busy, setBusy] = useState(false);
  const canEdit = can('org:settings:edit');

  const d = q.data;
  const f = d?.foundation ?? null;
  const acc = d?.accreditation ?? null;
  const feat = d?.feature ?? null;
  const accPending = acc?.status === 'pending';
  const featPending = feat?.status === 'pending';

  // Start the form from the current listing, or the last request, or the organisation's name.
  useEffect(() => {
    if (!d) return;
    const src = acc?.details ?? {};
    setForm({
      ...empty,
      name: f?.name ?? src.name ?? d.organisationName,
      registrationNo: f?.registration_no ?? src.registrationNo ?? '',
      email: f?.email ?? src.email ?? '',
      phone: f?.phone ?? src.phone ?? '',
      focus: (f?.focus ?? (src.focus as Focus | undefined) ?? 'zakah_waqf') as Focus,
      description: f?.description ?? src.description ?? '',
      location: f?.location ?? src.location ?? '',
      website: f?.website ?? src.website ?? '',
      bankName: f?.bank_name ?? src.bankName ?? '',
      bankAccountNo: f?.bank_account_no ?? src.bankAccountNo ?? '',
      bankAccountName: f?.bank_account_name ?? src.bankAccountName ?? '',
    });
  }, [d, f, acc]);

  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) =>
    setForm((x) => ({ ...x, [k]: e.target.value }));

  const refresh = () => qc.invalidateQueries();

  const apply = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/foundation/listing/accreditation', {
        method: 'POST',
        body: {
          name: form.name,
          registrationNo: form.registrationNo,
          email: form.email,
          phone: form.phone || undefined,
          focus: form.focus,
          description: form.description,
          location: form.location || undefined,
          website: form.website || undefined,
          bankName: form.bankName,
          bankAccountNo: form.bankAccountNo,
          bankAccountName: form.bankAccountName,
          note: form.note || undefined,
        },
      });
      await refresh();
      setEditing(false);
      toast('Sent to the Barakah team for review', 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const askToFeature = async () => {
    setBusy(true);
    try {
      await api('/foundation/listing/feature', {
        method: 'POST',
        body: { note: featureNote.trim() || undefined },
      });
      await refresh();
      setFeatureNote('');
      toast('Your request to be featured has been sent', 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async (id: string) => {
    setBusy(true);
    try {
      await api(`/foundation/listing/requests/${id}/withdraw`, { method: 'POST' });
      await refresh();
      toast('Request withdrawn', 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const showForm = canEdit && !accPending && (!f || editing);

  return (
    <>
      <PageHead
        title="Accreditation and listing"
        sub="Be listed among the accredited Zakah and Waqf foundations that businesses on Barakah remit their Zakah to."
      />

      {q.isLoading || !d ? (
        <Card>
          <Skeleton lines={5} />
        </Card>
      ) : (
        <div className="stack">
          <Card title="Your listing">
            {f ? (
              <div className="stack">
                <div className="actions">
                  <strong>{f.name}</strong>
                  {f.status === 'active' ? (
                    <Badge tone="success">Accredited</Badge>
                  ) : (
                    <Badge tone="neutral">Not listed at the moment</Badge>
                  )}
                  {f.is_featured && <Badge tone="warning">Featured</Badge>}
                </div>
                <div className="small muted">
                  {FOCUS_LABEL[f.focus]}
                  {f.registration_no ? ` · CAC / Reg: ${f.registration_no}` : ''}
                  {f.location ? ` · ${f.location}` : ''}
                </div>
                {f.description && <p className="small">{f.description}</p>}
                <div className="small">
                  Remittances are paid into <strong>{f.bank_name}</strong> ·{' '}
                  <code>{f.bank_account_no}</code> ({f.bank_account_name})
                </div>
                {f.status !== 'active' && (
                  <Alert tone="warning">
                    The Barakah team has taken your foundation off the list. Contact support to find
                    out why.
                  </Alert>
                )}
                {canEdit && !accPending && !editing && (
                  <div>
                    <Button small variant="secondary" onClick={() => setEditing(true)}>
                      Update listing details
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <p className="small">
                Your organisation is not listed yet. Apply below: once the Barakah team approves it,
                your foundation appears among the accredited foundations, and businesses can choose
                it when they remit Zakah.
              </p>
            )}

            {acc && acc.status === 'pending' && (
              <Alert tone="info">
                {f ? 'Your updated details are' : 'Your application is'} with the Barakah team (sent{' '}
                {acc.created_at.slice(0, 10)}).{' '}
                {canEdit && (
                  <Button small variant="secondary" loading={busy} onClick={() => withdraw(acc.id)}>
                    Withdraw
                  </Button>
                )}
              </Alert>
            )}
            {acc && acc.status === 'declined' && (
              <Alert tone="danger">
                Your last application was declined
                {acc.decision_note ? `: ${acc.decision_note}` : '.'} You can correct the details and
                apply again.
              </Alert>
            )}
          </Card>

          {showForm && (
            <Card title={f ? 'Update listing details' : 'Apply for accreditation'}>
              <form onSubmit={apply} style={{ display: 'grid', gap: 12 }}>
                <div className="form-row">
                  <TextField
                    label="Foundation name"
                    required
                    value={form.name}
                    onChange={set('name')}
                  />
                  <SelectField label="Focus" value={form.focus} onChange={set('focus')}>
                    <option value="zakah_waqf">Zakah &amp; Waqf</option>
                    <option value="zakah">Zakah</option>
                    <option value="waqf">Waqf</option>
                  </SelectField>
                </div>
                <div className="form-row">
                  <TextField
                    label="CAC / registration number"
                    required
                    value={form.registrationNo}
                    onChange={set('registrationNo')}
                  />
                  <TextField label="Location" value={form.location} onChange={set('location')} />
                </div>
                <div className="form-row">
                  <TextField
                    label="Contact email"
                    type="email"
                    required
                    value={form.email}
                    onChange={set('email')}
                  />
                  <TextField label="Phone" value={form.phone} onChange={set('phone')} />
                  <TextField
                    label="Website"
                    type="url"
                    placeholder="https://"
                    value={form.website}
                    onChange={set('website')}
                  />
                </div>
                <TextAreaField
                  label="About your foundation"
                  required
                  hint="What you do and who you serve, in a few sentences. Businesses see this."
                  value={form.description}
                  onChange={set('description')}
                />
                <div className="form-row">
                  <TextField
                    label="Bank"
                    required
                    value={form.bankName}
                    onChange={set('bankName')}
                  />
                  <TextField
                    label="Account number"
                    required
                    inputMode="numeric"
                    maxLength={10}
                    value={form.bankAccountNo}
                    onChange={set('bankAccountNo')}
                  />
                  <TextField
                    label="Account name"
                    required
                    value={form.bankAccountName}
                    onChange={set('bankAccountName')}
                  />
                </div>
                <TextField
                  label="Note to the Barakah team (optional)"
                  value={form.note}
                  onChange={set('note')}
                />
                <div className="actions" style={{ justifyContent: 'flex-end' }}>
                  {f && (
                    <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
                      Cancel
                    </Button>
                  )}
                  <Button type="submit" loading={busy}>
                    {f ? 'Send for review' : 'Apply'}
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {f && f.status === 'active' && (
            <Card title="Be featured">
              {f.is_featured ? (
                <p className="small">
                  Your foundation is featured: it is shown first in the list businesses choose from.
                </p>
              ) : featPending ? (
                <Alert tone="info">
                  Your request to be featured is with the Barakah team (sent{' '}
                  {feat!.created_at.slice(0, 10)}).{' '}
                  {canEdit && (
                    <Button
                      small
                      variant="secondary"
                      loading={busy}
                      onClick={() => withdraw(feat!.id)}
                    >
                      Withdraw
                    </Button>
                  )}
                </Alert>
              ) : (
                <div className="stack">
                  <p className="small">
                    Featured foundations are shown first, with a Featured badge, where businesses
                    choose a foundation to remit their Zakah to.
                  </p>
                  {feat?.status === 'declined' && (
                    <Alert tone="warning">
                      Your last request was declined
                      {feat.decision_note ? `: ${feat.decision_note}` : '.'}
                    </Alert>
                  )}
                  {canEdit && (
                    <>
                      <TextField
                        label="Why should your foundation be featured? (optional)"
                        value={featureNote}
                        onChange={(e) => setFeatureNote(e.target.value)}
                      />
                      <div>
                        <Button loading={busy} onClick={askToFeature}>
                          Request to be featured
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </Card>
          )}
        </div>
      )}
    </>
  );
}
