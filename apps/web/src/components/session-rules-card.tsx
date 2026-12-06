'use client';
import { Alert, Badge, Button, Card, SelectField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

type Method = 'any' | 'password' | 'google';
interface Rules {
  sessionIdleMinutes: number | null;
  sessionMaxHours: number | null;
  allowedSignIn: Method;
  googleSignInAvailable: boolean;
}

const IDLE = [
  { v: '', label: 'Never: stay signed in while the app is open' },
  { v: '15', label: 'After 15 minutes' },
  { v: '30', label: 'After 30 minutes' },
  { v: '60', label: 'After 1 hour' },
  { v: '240', label: 'After 4 hours' },
];
const MAX = [
  { v: '', label: 'No limit: until they sign out (up to 30 days)' },
  { v: '8', label: '8 hours: a working day' },
  { v: '24', label: '24 hours' },
  { v: '168', label: '7 days' },
];

const num = (v: string) => (v === '' ? null : Number(v));
const str = (v: number | null | undefined) => (v == null ? '' : String(v));
/** a saved value the list does not offer (set some other way) still shows */
const withCurrent = (list: { v: string; label: string }[], v: string, unit: string) =>
  v && !list.some((o) => o.v === v) ? [...list, { v, label: `${v} ${unit}` }] : list;

/** Session length and allowed sign-in methods for everyone in the company (FEAT-08). */
export function SessionRulesCard({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<Rules>('/org/settings');
  const save = useSubmit();
  const [draft, setDraft] = useState<{ idle: string; max: string; method: Method } | null>(null);
  const saved = {
    idle: str(q.data?.sessionIdleMinutes),
    max: str(q.data?.sessionMaxHours),
    method: q.data?.allowedSignIn ?? 'any',
  };
  const v = draft ?? saved;
  const changed =
    !!q.data && (v.idle !== saved.idle || v.max !== saved.max || v.method !== saved.method);
  const set = (patch: Partial<typeof v>) => setDraft({ ...v, ...patch });
  const strict = saved.idle !== '' || saved.max !== '' || saved.method !== 'any';

  return (
    <Card>
      <div className="card-head">
        <h2>Sign-in and sessions</h2>
        <Badge tone={strict ? 'success' : 'neutral'}>{strict ? 'Rules on' : 'Defaults'}</Badge>
      </div>
      <p className="muted small">
        Decide how long people stay signed in and how they may sign in. The rules apply to everyone
        in the company, owners included.
      </p>
      {q.isError && <Alert tone="danger">{q.error.message}</Alert>}
      {save.message && <Alert tone="danger">{save.message}</Alert>}
      <div className="cols-2">
        <SelectField
          label="Sign out when inactive"
          value={v.idle}
          onChange={(e) => set({ idle: e.target.value })}
          disabled={!canEdit || q.isPending}
        >
          {withCurrent(IDLE, v.idle, 'minutes').map((o) => (
            <option key={o.v} value={o.v}>
              {o.label}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Longest sign-in"
          value={v.max}
          onChange={(e) => set({ max: e.target.value })}
          disabled={!canEdit || q.isPending}
        >
          {withCurrent(MAX, v.max, 'hours').map((o) => (
            <option key={o.v} value={o.v}>
              {o.label}
            </option>
          ))}
        </SelectField>
      </div>
      <SelectField
        label="Allowed ways to sign in"
        value={v.method}
        onChange={(e) => set({ method: e.target.value as Method })}
        disabled={!canEdit || q.isPending}
        hint={
          q.data && !q.data.googleSignInAvailable
            ? 'Google sign-in is not switched on for Barakah Suite yet, so it cannot be required.'
            : undefined
        }
      >
        <option value="any">E-mail and password, or Google</option>
        <option value="password">E-mail and password only</option>
        <option value="google" disabled={q.data ? !q.data.googleSignInAvailable : true}>
          Google only
        </option>
      </SelectField>
      <ul className="list small">
        <li>
          After the longest sign-in, people sign in again, even if they are working. Their two-step
          check (if set up) is asked again too.
        </li>
        <li>
          When you limit the ways to sign in, anyone signed in another way is asked to sign out and
          sign in again the allowed way. Change it while signed in the allowed way yourself.
        </li>
      </ul>
      {canEdit && (
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          {changed && (
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Undo changes
            </Button>
          )}
          <Button
            loading={save.pending}
            disabled={!changed}
            onClick={() =>
              void save.run(async () => {
                await api('/org/settings', {
                  method: 'PATCH',
                  body: {
                    sessionIdleMinutes: num(v.idle),
                    sessionMaxHours: num(v.max),
                    allowedSignIn: v.method,
                  },
                });
                setDraft(null);
                await qc.invalidateQueries();
                toast('Sign-in rules saved', 'success');
              })
            }
          >
            Save rules
          </Button>
        </div>
      )}
    </Card>
  );
}
