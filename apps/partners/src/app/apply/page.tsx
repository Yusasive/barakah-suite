'use client';

import { Alert, Button, Card, SelectField, TextField } from '@barakah/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useState } from 'react';
import { API_URL, type PartnerSession, postPublic } from '@/lib/api';
import { usePartnerSession } from '@/lib/session';

function ApplyForm() {
  const router = useRouter();
  const search = useSearchParams();
  const { accept } = usePartnerSession();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [category, setCategory] = useState('referral');
  // staff manage the categories in the Admin Console; these three are shown until the list loads
  const [categories, setCategories] = useState<
    Array<{ key: string; label: string; description: string | null }>
  >([
    { key: 'referral', label: 'Referral', description: 'For individuals who refer businesses.' },
    { key: 'strategic', label: 'Strategic', description: 'For influencers and community voices.' },
    { key: 'channel', label: 'Channel', description: 'For companies, such as accounting firms.' },
  ]);
  useEffect(() => {
    fetch(`${API_URL}/partner/categories`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { categories?: typeof categories } | null) => {
        if (!d?.categories?.length) return;
        setCategories(d.categories);
        setCategory((cur) =>
          d.categories!.some((c) => c.key === cur) ? cur : d.categories![0]!.key,
        );
      })
      .catch(() => undefined);
  }, []);
  const [organizationName, setOrganizationName] = useState('');
  const [locationState, setLocationState] = useState('');
  const [locationCity, setLocationCity] = useState('');
  const [recruitedByCode, setRecruitedByCode] = useState(search.get('ref') ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = await postPublic<PartnerSession>('/partner/auth/apply', {
        name: name.trim(),
        email: email.trim(),
        password,
        phone: phone.trim() || undefined,
        category,
        organizationName: organizationName.trim() || undefined,
        locationState: locationState.trim() || undefined,
        locationCity: locationCity.trim() || undefined,
        recruitedByCode: recruitedByCode.trim() || undefined,
      });
      accept(session);
      router.replace('/onboarding');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main
      id="main"
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
      }}
    >
      <div style={{ width: '100%', maxWidth: 540 }}>
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <h1 style={{ margin: 0, fontSize: '1.6rem' }}>Apply to Barakah Partner Programme</h1>
          <p className="small muted" style={{ marginTop: 6 }}>
            Apply → KYC Review → Agreement → Training → Activation → Referrals
          </p>
        </div>

        <Card title="Partner Application">
          {error && <Alert tone="danger">{error}</Alert>}
          <form onSubmit={onSubmit} className="stack-form">
            <SelectField
              label="Partner category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {categories.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label} partner
                  {c.description ? ` — ${c.description}` : ''}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Full name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <TextField
              label={
                category === 'channel' ? 'Company name' : 'Organisation / Practice name (optional)'
              }
              required={category === 'channel'}
              value={organizationName}
              onChange={(e) => setOrganizationName(e.target.value)}
            />
            <TextField
              label="Email address"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <TextField
              label="Phone number"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+234..."
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <TextField
                label="State"
                value={locationState}
                onChange={(e) => setLocationState(e.target.value)}
                placeholder="Lagos / Kano / FCT"
              />
              <TextField
                label="City"
                value={locationCity}
                onChange={(e) => setLocationCity(e.target.value)}
              />
            </div>
            <TextField
              label="Password (min 10 chars, letters + numbers)"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <TextField
              label="Recruiting Partner Code (optional)"
              value={recruitedByCode}
              onChange={(e) => setRecruitedByCode(e.target.value)}
              placeholder="PRT-..."
            />
            <Button type="submit" loading={busy} style={{ width: '100%' }}>
              Submit application & continue to KYC
            </Button>
          </form>
          <div className="small muted" style={{ marginTop: 16, textAlign: 'center' }}>
            Already applied?{' '}
            <Link className="link" href="/login">
              <strong>Sign in</strong>
            </Link>
          </div>
        </Card>
      </div>
    </main>
  );
}

export default function PartnerApplyPage() {
  return (
    <Suspense fallback={<div className="main">Loading…</div>}>
      <ApplyForm />
    </Suspense>
  );
}
