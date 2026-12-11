'use client';

import { Alert, Button, Icon, TextField } from '@barakah/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useRef, useState } from 'react';
import { PartnerAside } from '@/components/partner-aside';
import { API_URL, type PartnerSession, postPublic } from '@/lib/api';
import { usePartnerSession } from '@/lib/session';

interface Category {
  key: string;
  label: string;
  description: string | null;
}

// staff manage the categories in the Admin Console; these three are shown until the list loads
const DEFAULT_CATEGORIES: Category[] = [
  { key: 'referral', label: 'Referral', description: 'For individuals who refer businesses.' },
  { key: 'strategic', label: 'Strategic', description: 'For influencers and community voices.' },
  { key: 'channel', label: 'Channel', description: 'For companies, such as accounting firms.' },
];

const passwordOk = (p: string) => p.length >= 10 && /[A-Za-z]/.test(p) && /\d/.test(p);

function ApplyForm() {
  const router = useRouter();
  const search = useSearchParams();
  const { state, accept } = usePartnerSession();
  const invitedBy = search.get('ref') ?? '';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [category, setCategory] = useState('referral');
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES);
  const [organizationName, setOrganizationName] = useState('');
  const [locationState, setLocationState] = useState('');
  const [locationCity, setLocationCity] = useState('');
  const [recruitedByCode, setRecruitedByCode] = useState(invitedBy);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`${API_URL}/partner/categories`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { categories?: Category[] } | null) => {
        if (!d?.categories?.length) return;
        setCategories(d.categories);
        setCategory((cur) =>
          d.categories!.some((c) => c.key === cur) ? cur : d.categories![0]!.key,
        );
      })
      .catch(() => undefined);
  }, []);

  // already a partner and signed in on arrival: nothing to apply for. Not after applying here, which signs the new
  // partner in and sends them on to setup instead.
  const applied = useRef(false);
  useEffect(() => {
    if (state.status === 'ready' && !applied.current) router.replace('/dashboard');
  }, [state.status, router]);

  const company = category === 'channel';
  const problems = {
    name: name.trim().length < 2 ? 'Enter your full name.' : null,
    org: company && organizationName.trim().length < 2 ? 'Enter your company name.' : null,
    email: !/^\S+@\S+\.\S+$/.test(email.trim()) ? 'Enter an e-mail address you use.' : null,
    password: !passwordOk(password) ? 'At least 10 characters, with a letter and a number.' : null,
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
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
      applied.current = true;
      accept(session);
      router.replace('/onboarding');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const show = (k: keyof typeof problems) => (tried ? (problems[k] ?? undefined) : undefined);

  return (
    <div className="auth">
      <PartnerAside />
      <main className="auth-main" id="main">
        <div className="auth-card ph-apply-card">
          <div>
            <span className="auth-icon" aria-hidden="true">
              <Icon name="handshake" />
            </span>
            <h1>Become a Barakah partner</h1>
            <p className="sub">
              Apply in two minutes. Then verify your identity, accept the Partner Handbook and take
              a short training, and your referral links switch on.
            </p>
          </div>
          {invitedBy && (
            <p className="who-chip">
              <Icon name="users" size="sm" /> You were invited with code <code>{invitedBy}</code>
            </p>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          <form method="post" onSubmit={onSubmit} className="stack-form" noValidate>
            <fieldset className="ph-fieldset">
              <legend>How you will partner</legend>
              <div className="ph-choices">
                {categories.map((c) => (
                  <label key={c.key} className="ph-choice">
                    <input
                      type="radio"
                      name="category"
                      value={c.key}
                      checked={category === c.key}
                      onChange={() => setCategory(c.key)}
                    />
                    <span>
                      <strong>{c.label}</strong>
                      {c.description && <span className="small muted">{c.description}</span>}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <TextField
              label="Full name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoComplete="name"
              error={show('name')}
            />
            <TextField
              label={company ? 'Company name' : 'Organisation or practice'}
              value={organizationName}
              onChange={(e) => setOrganizationName(e.target.value)}
              required={company}
              autoComplete="organization"
              hint={company ? undefined : 'Optional.'}
              error={show('org')}
            />
            <div className="form-grid">
              <TextField
                label="Email address"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                error={show('email')}
              />
              <TextField
                label="Phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                autoComplete="tel"
                hint="For example +234 803 000 0000"
              />
              <TextField
                label="State"
                value={locationState}
                onChange={(e) => setLocationState(e.target.value)}
                placeholder="Kano"
              />
              <TextField
                label="City or town"
                value={locationCity}
                onChange={(e) => setLocationCity(e.target.value)}
              />
            </div>
            <TextField
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="new-password"
              hint="At least 10 characters, with a letter and a number."
              error={show('password')}
            />
            {!invitedBy && (
              <TextField
                label="Invited by a partner?"
                value={recruitedByCode}
                onChange={(e) => setRecruitedByCode(e.target.value)}
                placeholder="PRT-…"
                hint="Optional. Enter their partner code."
              />
            )}
            <Button type="submit" loading={busy}>
              Apply and continue
            </Button>
          </form>
          <p className="auth-foot">
            Already a partner? <Link href="/login">Sign in</Link>
          </p>
          <small className="auth-legal">© 2026 Barakah Suite</small>
        </div>
      </main>
    </div>
  );
}

export default function PartnerApplyPage() {
  return (
    <Suspense fallback={<div className="main">Loading…</div>}>
      <ApplyForm />
    </Suspense>
  );
}
