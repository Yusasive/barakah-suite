'use client';
import { Alert, Button, buttonClass, TextField } from '@barakah/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useState } from 'react';
import { AuthLayout } from '@/components/auth-layout';
import { ApiError } from '@/lib/api';
import { safeNext } from '@/lib/safe-next';
import { useSession } from '@/lib/session';
import { useHydrated } from '@/lib/use-hydrated';
import { useSubmit } from '@/lib/use-submit';

/** The second step of "Sign up with Google": Google has said who they are; we only need the business. */
function GoogleSignupForm() {
  const { completeGoogleSignup } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const ref = params.get('ref') ?? undefined;
  const [ticket, setTicket] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [f, setF] = useState({ businessName: '', ownerName: '', phone: '' });
  const [read, setRead] = useState(false);
  const s = useSubmit();
  const hydrated = useHydrated();

  // What Google vouched for arrives in the address fragment, so it is never sent to a server. Read it once, then clear it.
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    setTicket(h.get('ticket'));
    setEmail(h.get('email') ?? '');
    setF((x) => ({ ...x, ownerName: h.get('name') ?? '' }));
    setRead(true);
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ticket) return;
    void s.run(async () => {
      const r = await completeGoogleSignup({
        ticket,
        businessName: f.businessName.trim(),
        ownerName: f.ownerName.trim(),
        phone: f.phone.trim(),
        ...(ref ? { referralCode: ref } : {}),
      });
      // They already had an account with two-step sign-in on: take them to the normal sign-in to finish.
      router.replace(r.mfaToken ? '/login' : next);
    });
  };
  const err = s.error instanceof ApiError ? s.error : null;
  const field = (p: string) => err?.field(p);
  const expired = err?.status === 401;

  if (read && !ticket)
    return (
      <AuthLayout title="Start again" sub="This sign-up link has expired or was already used.">
        <Link className={buttonClass('primary')} href="/signup">
          Back to sign up
        </Link>
      </AuthLayout>
    );

  return (
    <AuthLayout
      title="Name your business"
      sub={
        email
          ? `You are signed in with Google as ${email}. One last step to set up your books.`
          : 'One last step to set up your books.'
      }
      foot={
        <>
          Not you? <Link href="/signup">Start again</Link>
        </>
      }
    >
      {s.message && !err?.errors.length && (
        <Alert tone="danger">
          {expired ? 'This sign-up has expired. Please start again.' : s.message}
        </Alert>
      )}
      <form method="post" onSubmit={submit} noValidate>
        <TextField
          label="Business name"
          name="businessName"
          autoComplete="organization"
          value={f.businessName}
          onChange={set('businessName')}
          required
          error={field('businessName')}
        />
        <TextField
          label="Your name"
          name="ownerName"
          autoComplete="name"
          value={f.ownerName}
          onChange={set('ownerName')}
          required
          error={field('ownerName')}
        />
        <TextField
          label="Phone"
          name="phone"
          type="tel"
          autoComplete="tel"
          value={f.phone}
          onChange={set('phone')}
          required
          hint="For example +234 803 000 0000"
          error={field('phone')}
        />
        <Button type="submit" loading={s.pending} disabled={!hydrated || !ticket}>
          Create my account
        </Button>
      </form>
      <p className="muted small">
        By continuing you agree to the terms of service and privacy notice.
      </p>
    </AuthLayout>
  );
}

export default function GoogleSignupPage() {
  return (
    <Suspense>
      <GoogleSignupForm />
    </Suspense>
  );
}
