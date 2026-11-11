'use client';
import { Alert, Button, SelectField, TextAreaField, TextField } from '@barakah/ui';
import { type FormEvent, useState } from 'react';
import { API_URL } from '@/lib/config';

type State = 'idle' | 'sending' | 'sent' | 'failed' | 'limited';

export function EnquiryForm() {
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
        Thank you. We have your message and will reply to {f.email.trim()}.
      </Alert>
    );
  return (
    <form onSubmit={submit} noValidate aria-label="Contact us">
      {state === 'failed' && (
        <Alert tone="danger">
          We could not send that. Please check your connection and try again.
        </Alert>
      )}
      {state === 'limited' && (
        <Alert tone="warning">
          You have sent several messages already. Please wait a few minutes and try again.
        </Alert>
      )}
      <div className="form-grid">
        <SelectField label="What would you like?" value={f.kind} onChange={set('kind')}>
          <option value="demo">A demo</option>
          <option value="contact">To ask a question</option>
        </SelectField>
        <TextField
          label="Your name"
          value={f.name}
          onChange={set('name')}
          required
          autoComplete="name"
          error={tried && badName ? 'Please tell us your name.' : undefined}
        />
        <TextField
          label="Email"
          type="email"
          value={f.email}
          onChange={set('email')}
          required
          autoComplete="email"
          error={tried && badEmail ? 'Enter an email address we can reply to.' : undefined}
        />
        <TextField
          label="Phone"
          type="tel"
          value={f.phone}
          onChange={set('phone')}
          autoComplete="tel"
          hint="Optional."
        />
        <TextField
          label="Business"
          value={f.business}
          onChange={set('business')}
          autoComplete="organization"
          hint="Optional."
        />
      </div>
      <TextAreaField
        label="Message"
        value={f.message}
        onChange={set('message')}
        maxLength={1000}
        hint="Optional."
      />
      {/* A hidden field that people never see or fill in: a robot that does is ignored. */}
      <div className="hp" aria-hidden="true">
        <label>
          Leave this empty
          <input tabIndex={-1} autoComplete="off" value={f.website} onChange={set('website')} />
        </label>
      </div>
      <Button type="submit" loading={state === 'sending'}>
        Send
      </Button>
    </form>
  );
}
