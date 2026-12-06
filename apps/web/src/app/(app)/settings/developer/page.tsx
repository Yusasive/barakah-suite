'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { type FormEvent, type ReactNode, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import { api, API_URL } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

interface Overview {
  available: boolean;
  scopes: Array<{ key: string; label: string; allowed: boolean }>;
  events: Array<{ key: string; label: string }>;
  keys: Array<{
    id: string;
    name: string;
    prefix: string;
    scopes: string[];
    createdBy: string;
    createdAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
  }>;
  endpoints: Array<{
    id: string;
    url: string;
    description: string | null;
    events: string[];
    isActive: boolean;
    createdAt: string;
    pausedAt: string | null;
    pauseReason: string | null;
    lastDelivery: { status: string; httpStatus: number | null; at: string | null } | null;
    failedThisWeek: number;
  }>;
}
interface Delivery {
  id: string;
  event: string;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  httpStatus: number | null;
  error: string | null;
  createdAt: string;
}

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'Never';

/** A secret shown once, with a copy button and a warning that it will not be shown again. */
function OneTimeSecret({
  title,
  value,
  onClose,
  children,
}: {
  title: string;
  value: string | null;
  onClose: () => void;
  children: ReactNode;
}) {
  const toast = useToast();
  return (
    <Modal open={value !== null} onClose={onClose} title={title}>
      <Alert tone="warning">
        Copy it now and keep it somewhere safe. For your security it is not shown again.
      </Alert>
      <p className="muted small">{children}</p>
      <div className="copy-row">
        <code className="secret-value" aria-label={title}>
          {value}
        </code>
        <Button
          variant="secondary"
          onClick={() =>
            void navigator.clipboard.writeText(value ?? '').then(() => toast('Copied', 'success'))
          }
        >
          <Icon name="paperclip" size="sm" />
          Copy
        </Button>
      </div>
      <div className="actions" style={{ justifyContent: 'flex-end' }}>
        <Button onClick={onClose}>I have copied it</Button>
      </div>
    </Modal>
  );
}

function Checks({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: Array<{ key: string; label: string; allowed?: boolean; note?: string }>;
  value: string[];
  onChange: (v: string[]) => void;
}) {
  return (
    <fieldset className="field">
      <legend className="label">{legend}</legend>
      <div className="check-grid">
        {options.map((o) => (
          <label key={o.key} className="check">
            <input
              type="checkbox"
              checked={value.includes(o.key)}
              disabled={o.allowed === false}
              onChange={(e) =>
                onChange(e.target.checked ? [...value, o.key] : value.filter((k) => k !== o.key))
              }
            />
            <span>
              {o.label}
              {o.allowed === false && (
                <span className="muted small"> (beyond your permissions)</span>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function DeveloperSettingsPage() {
  const toast = useToast();
  const q = useApi<Overview>('/org/developer');
  const act = useSubmit();
  const [newKey, setNewKey] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [keyScopes, setKeyScopes] = useState<string[]>([]);
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<Overview['keys'][number] | null>(null);
  const [newHook, setNewHook] = useState(false);
  const [hookUrl, setHookUrl] = useState('');
  const [hookNote, setHookNote] = useState('');
  const [hookEvents, setHookEvents] = useState<string[]>([]);
  const [shownSecret, setShownSecret] = useState<string | null>(null);
  const [remove, setRemove] = useState<Overview['endpoints'][number] | null>(null);
  const [log, setLog] = useState<Overview['endpoints'][number] | null>(null);
  const deliveries = useApi<{ deliveries: Delivery[] }>(
    `/org/developer/webhooks/${log?.id ?? 'none'}/deliveries`,
    undefined,
    { enabled: log !== null },
  );

  const refresh = () => q.refetch();
  const createKey = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      const r = await api<{ key: string }>('/org/developer/keys', {
        method: 'POST',
        body: { name: keyName.trim(), scopes: keyScopes },
      });
      setNewKey(false);
      setKeyName('');
      setKeyScopes([]);
      setShownKey(r.key);
      await refresh();
    });
  };
  const createHook = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      const r = await api<{ secret: string }>('/org/developer/webhooks', {
        method: 'POST',
        body: {
          url: hookUrl.trim(),
          events: hookEvents,
          description: hookNote.trim() || undefined,
        },
      });
      setNewHook(false);
      setHookUrl('');
      setHookNote('');
      setHookEvents([]);
      setShownSecret(r.secret);
      await refresh();
    });
  };

  const head = (
    <PageHead
      title="API and webhooks"
      sub="Connect your own systems: read and create invoices and customers with an API key, and be told the moment an invoice is issued or paid."
    />
  );
  if (q.isPending)
    return (
      <>
        {head}
        <Skeleton lines={6} />
      </>
    );
  if (q.isError)
    return (
      <>
        {head}
        <Alert tone="danger">{q.error.message}</Alert>
      </>
    );
  const d = q.data!;
  const activeKeys = d.keys.filter((k) => !k.revokedAt);

  return (
    <>
      {head}
      {!d.available && (
        <Alert tone="info">
          API access is included in the Growth Standard, Growth Premium, Enterprise Standard and
          Enterprise Premium plans. Keys and webhooks you already have stay listed here so you can
          remove them.{' '}
          <Link className="link" href="/billing">
            See plans
          </Link>
        </Alert>
      )}
      {act.message && <Alert tone="danger">{act.message}</Alert>}

      <Card>
        <div className="card-head">
          <h2>API keys</h2>
          {d.available && (
            <Button small onClick={() => setNewKey(true)}>
              <Icon name="plus" size="sm" />
              Create key
            </Button>
          )}
        </div>
        <p className="muted small">
          A key acts for you, within the scopes you give it, and never beyond your own permissions.
          Treat it like a password. Anyone with it can act for your company.
        </p>
        {d.keys.length === 0 ? (
          <EmptyState icon="key-round" title="No API keys yet">
            Create one for each system you connect, so you can revoke one without the others.
          </EmptyState>
        ) : (
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="API keys">
            <table className="table">
              <caption className="visually-hidden">API keys</caption>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Key</th>
                  <th>Can</th>
                  <th>Last used</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.keys.map((k) => (
                  <tr key={k.id}>
                    <td>
                      <b>{k.name}</b>
                      <div className="muted small">
                        By {k.createdBy}, {when(k.createdAt)}
                      </div>
                    </td>
                    <td>
                      <code>{k.prefix}…</code>
                    </td>
                    <td className="small">
                      {k.scopes
                        .map((s) => d.scopes.find((x) => x.key === s)?.label ?? s)
                        .join(', ')}
                    </td>
                    <td>
                      {k.revokedAt ? <Badge tone="neutral">Revoked</Badge> : when(k.lastUsedAt)}
                    </td>
                    <td>
                      {!k.revokedAt && (
                        <Button small variant="ghost" onClick={() => setRevoke(k)}>
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <h2>Webhooks</h2>
          {d.available && (
            <Button small onClick={() => setNewHook(true)}>
              <Icon name="plus" size="sm" />
              Add endpoint
            </Button>
          )}
        </div>
        <p className="muted small">
          We send a signed POST to your address when something happens. If it does not answer with a
          2xx within 10 seconds, we try again after 1 minute, 5 minutes, 30 minutes, 2 hours and 12
          hours. If 5 events in a row still fail after every try, we pause the endpoint and let you
          know.
        </p>
        {d.endpoints.length === 0 ? (
          <EmptyState icon="send" title="No webhook endpoints yet">
            Add the address of a system that should hear about new invoices and payments.
          </EmptyState>
        ) : (
          <ul className="endpoint-list">
            {d.endpoints.map((e) => (
              <li key={e.id} className="endpoint-row">
                <div className="endpoint-main">
                  <b style={{ overflowWrap: 'anywhere' }}>{e.url}</b>{' '}
                  {e.isActive ? (
                    <Badge tone="success">On</Badge>
                  ) : e.pausedAt ? (
                    <Badge tone="warning">Paused</Badge>
                  ) : (
                    <Badge tone="neutral">Off</Badge>
                  )}{' '}
                  {e.failedThisWeek > 0 && (
                    <Badge tone="danger">{e.failedThisWeek} failed this week</Badge>
                  )}
                  {e.description && <div className="small">{e.description}</div>}
                  {e.pausedAt && (
                    <div className="small" style={{ color: 'var(--danger-text)' }}>
                      Paused {when(e.pausedAt)}: {e.pauseReason}. Check the address works, then
                      switch it back on.
                    </div>
                  )}
                  <div className="muted small">
                    {e.events.map((x) => d.events.find((v) => v.key === x)?.label ?? x).join(', ')}
                    {' · '}
                    {e.lastDelivery
                      ? `Last sent ${when(e.lastDelivery.at)}: ${e.lastDelivery.status}${e.lastDelivery.httpStatus ? ` (${e.lastDelivery.httpStatus})` : ''}`
                      : 'Nothing sent yet'}
                  </div>
                </div>
                <div className="actions">
                  <Button small variant="secondary" onClick={() => setLog(e)}>
                    Deliveries
                  </Button>
                  {e.isActive && (
                    <Button
                      small
                      variant="secondary"
                      onClick={() =>
                        void act.run(async () => {
                          await api(`/org/developer/webhooks/${e.id}/test`, {
                            method: 'POST',
                            body: {},
                          });
                          toast('Test event on its way', 'success');
                          await refresh();
                        })
                      }
                    >
                      Send test
                    </Button>
                  )}
                  <Button
                    small
                    variant="ghost"
                    onClick={() =>
                      void act.run(async () => {
                        await api(`/org/developer/webhooks/${e.id}`, {
                          method: 'PATCH',
                          body: { isActive: !e.isActive },
                        });
                        await refresh();
                      })
                    }
                  >
                    {e.isActive ? 'Switch off' : e.pausedAt ? 'Switch back on' : 'Switch on'}
                  </Button>
                  <Button
                    small
                    variant="ghost"
                    onClick={() =>
                      void act.run(async () => {
                        const r = await api<{ secret: string }>(
                          `/org/developer/webhooks/${e.id}/rotate-secret`,
                          { method: 'POST', body: {} },
                        );
                        setShownSecret(r.secret);
                      })
                    }
                  >
                    New secret
                  </Button>
                  <Button small variant="ghost" onClick={() => setRemove(e)}>
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Using the API">
        <div className="api-doc small">
          <p>
            Send the key as <code>Authorization: Bearer bk_…</code> to <code>{API_URL}/v1</code>.
          </p>
          <p>
            Invoices: <code>GET /v1/invoices</code>, <code>GET /v1/invoices/:id</code>,{' '}
            <code>POST /v1/invoices</code> (a draft), <code>POST /v1/invoices/:id/issue</code>.
          </p>
          <p>
            Customers and suppliers: <code>GET /v1/contacts</code>,{' '}
            <code>GET /v1/contacts/:id</code>, <code>POST /v1/contacts</code>.
          </p>
          <p>
            Payments received: <code>GET /v1/payments</code>, <code>GET /v1/payments/:id</code>.
          </p>
          <p>
            Each webhook carries <code>Barakah-Signature: t=…,v1=…</code>: an HMAC-SHA256 of{' '}
            <code>t + &quot;.&quot; + body</code> with the endpoint&rsquo;s secret. Check it, and
            that <code>t</code> is recent, before trusting a webhook.
          </p>
          <p>
            Every field, request and response is in the{' '}
            <a
              className="link"
              href={`${API_URL}/v1/openapi.json`}
              target="_blank"
              rel="noreferrer"
            >
              OpenAPI description
            </a>
            , which tools such as Postman can import.
          </p>
        </div>
      </Card>

      <Modal open={newKey} onClose={() => setNewKey(false)} title="Create an API key">
        <form onSubmit={createKey} className="stack">
          <TextField
            label="Name"
            placeholder="For example, Online shop"
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            maxLength={80}
            required
          />
          <Checks
            legend="What it may do"
            options={d.scopes}
            value={keyScopes}
            onChange={setKeyScopes}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setNewKey(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={act.pending}
              disabled={!keyName.trim() || keyScopes.length === 0}
            >
              Create key
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={newHook} onClose={() => setNewHook(false)} title="Add a webhook endpoint">
        <form onSubmit={createHook} className="stack">
          <TextField
            label="Address"
            type="url"
            placeholder="https://example.com/barakah-webhooks"
            value={hookUrl}
            onChange={(e) => setHookUrl(e.target.value)}
            hint="Must start with https:// and be reachable on the internet."
            required
          />
          <TextField
            label="Description (optional)"
            value={hookNote}
            onChange={(e) => setHookNote(e.target.value)}
            maxLength={200}
          />
          <Checks
            legend="Events to send"
            options={d.events}
            value={hookEvents}
            onChange={setHookEvents}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setNewHook(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={act.pending}
              disabled={!hookUrl.trim() || hookEvents.length === 0}
            >
              Add endpoint
            </Button>
          </div>
        </form>
      </Modal>

      <OneTimeSecret title="Your new API key" value={shownKey} onClose={() => setShownKey(null)}>
        Use it as a Bearer token. If it is ever exposed, revoke it here and create another.
      </OneTimeSecret>
      <OneTimeSecret
        title="Webhook signing secret"
        value={shownSecret}
        onClose={() => setShownSecret(null)}
      >
        Your system uses it to check that each webhook really came from Barakah Suite.
      </OneTimeSecret>

      <ConfirmDialog
        open={revoke !== null}
        title={`Revoke "${revoke?.name ?? ''}"?`}
        confirmLabel="Revoke key"
        keepLabel="Keep it"
        pending={act.pending}
        error={act.message}
        onClose={() => setRevoke(null)}
        onConfirm={() =>
          void act.run(async () => {
            await api(`/org/developer/keys/${revoke!.id}/revoke`, { method: 'POST', body: {} });
            setRevoke(null);
            toast('Key revoked', 'success');
            await refresh();
          })
        }
      >
        Any system using this key stops working at once. This cannot be undone.
      </ConfirmDialog>
      <ConfirmDialog
        open={remove !== null}
        title="Remove this webhook endpoint?"
        confirmLabel="Remove endpoint"
        keepLabel="Keep it"
        pending={act.pending}
        error={act.message}
        onClose={() => setRemove(null)}
        onConfirm={() =>
          void act.run(async () => {
            await api(`/org/developer/webhooks/${remove!.id}`, { method: 'DELETE' });
            setRemove(null);
            toast('Endpoint removed', 'success');
            await refresh();
          })
        }
      >
        Nothing more is sent to {remove?.url}, including deliveries still waiting to be retried.
      </ConfirmDialog>

      <Modal open={log !== null} onClose={() => setLog(null)} title="Recent deliveries" wide>
        {deliveries.isPending ? (
          <Skeleton lines={4} />
        ) : !deliveries.data?.deliveries.length ? (
          <p className="muted">Nothing has been sent to this endpoint yet.</p>
        ) : (
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Recent deliveries">
            <table className="table compact">
              <caption className="visually-hidden">Recent deliveries</caption>
              <thead>
                <tr>
                  <th>Event</th>
                  <th>When</th>
                  <th>Result</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {deliveries.data.deliveries.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <code>{x.event}</code>
                    </td>
                    <td>{when(x.createdAt)}</td>
                    <td>
                      <Badge
                        tone={
                          x.status === 'delivered'
                            ? 'success'
                            : x.status === 'failed'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {x.status === 'pending' && x.attempts > 0 ? 'Retrying' : x.status}
                      </Badge>
                      <div className="muted small">
                        {x.attempts} {x.attempts === 1 ? 'try' : 'tries'}
                        {x.httpStatus ? `, answered ${x.httpStatus}` : ''}
                        {x.error && !x.httpStatus ? `, ${x.error}` : ''}
                      </div>
                    </td>
                    <td>
                      {x.status === 'failed' && log?.isActive && (
                        <Button
                          small
                          variant="ghost"
                          onClick={() =>
                            void act.run(async () => {
                              await api(`/org/developer/deliveries/${x.id}/resend`, {
                                method: 'POST',
                                body: {},
                              });
                              toast('Sent again', 'success');
                              await deliveries.refetch();
                            })
                          }
                        >
                          Send again
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </>
  );
}
