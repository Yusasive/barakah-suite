'use client';
import { Alert, Button, SelectField, TextAreaField, TextField } from '@barakah/ui';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { API_URL } from '@/lib/config';

type State = 'idle' | 'sending' | 'sent' | 'failed' | 'limited';

export function EnquiryForm() {
  const t = useTranslations('enquiry');
  const [f, setF] = useState({
    kind: 'demo',
    name: '',
    email: '',
    phone: '',
    business: '',
    message: '',
    website: '',
  });
  const [state, setState] = useState<State>('idle');
  const [tried, setTried] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const badName = f.name.trim().length < 2;
  const badEmail = !/^\S+@\S+\.\S+$/.test(f.email.trim());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (badName || badEmail || state === 'sending') return;
    setState('sending');
    const clean = (v: string) => (v.trim() ? v.trim() : undefined);
    try {
      const res = await fetch(`${API_URL}/public/enquiries`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: f.kind,
          name: f.name.trim(),
          email: f.email.trim(),
          phone: clean(f.phone),
          business: clean(f.business),
          message: clean(f.message),
          website: clean(f.website),
        }),
      });
      setState(res.status === 202 ? 'sent' : res.status === 429 ? 'limited' : 'failed');
    } catch {
      setState('failed');
    }
  };

  if (state === 'sent')
    return (
      <Alert tone="success" live>
        {t('sent', { email: f.email.trim() })}
      </Alert>
    );
  return (
    <form onSubmit={submit} noValidate aria-label={t('formLabel')}>
      {state === 'failed' && <Alert tone="danger">{t('failed')}</Alert>}
      {state === 'limited' && <Alert tone="warning">{t('limited')}</Alert>}
      <div className="form-grid">
        <SelectField label={t('kind')} value={f.kind} onChange={set('kind')}>
          <option value="demo">{t('kindDemo')}</option>
          <option value="contact">{t('kindContact')}</option>
        </SelectField>
        <TextField
          label={t('name')}
          value={f.name}
          onChange={set('name')}
          required
          autoComplete="name"
          error={tried && badName ? t('nameError') : undefined}
        />
        <TextField
          label={t('email')}
          type="email"
          value={f.email}
          onChange={set('email')}
          required
          autoComplete="email"
          error={tried && badEmail ? t('emailError') : undefined}
        />
        <TextField
          label={t('phone')}
          type="tel"
          value={f.phone}
          onChange={set('phone')}
          autoComplete="tel"
          hint={t('optional')}
        />
        <TextField
          label={t('business')}
          value={f.business}
          onChange={set('business')}
          autoComplete="organization"
          hint={t('optional')}
        />
      </div>
      <TextAreaField
        label={t('message')}
        value={f.message}
        onChange={set('message')}
        maxLength={1000}
        hint={t('optional')}
      />
      {}
      <div className="hp" aria-hidden="true">
        <label>
          {t('honeypot')}
          <input tabIndex={-1} autoComplete="off" value={f.website} onChange={set('website')} />
        </label>
      </div>
      <Button type="submit" loading={state === 'sending'}>
        {t('send')}
      </Button>
    </form>
  );
}
