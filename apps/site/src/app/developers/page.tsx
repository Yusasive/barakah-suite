import { buttonClass, Icon } from '@barakah/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHero } from '@/components/page-hero';
import { API_URL, APP_URL } from '@/lib/config';

export const metadata: Metadata = {
  title: 'API for developers',
  description:
    'Connect your own systems to Barakah Suite: read and create invoices and customers, read payments, and receive signed webhooks.',
};

const BASE = `${API_URL}/v1`;

const ENDPOINTS: Array<{ method: 'GET' | 'POST'; path: string; scope: string; what: string }> = [
  { method: 'GET', path: '/invoices', scope: 'invoices:read', what: 'List invoices, newest first' },
  {
    method: 'GET',
    path: '/invoices/{id}',
    scope: 'invoices:read',
    what: 'One invoice with its lines',
  },
  { method: 'POST', path: '/invoices', scope: 'invoices:write', what: 'Create a draft invoice' },
  {
    method: 'POST',
    path: '/invoices/{id}/issue',
    scope: 'invoices:write',
    what: 'Issue a draft: numbers it and posts it to the books',
  },
  {
    method: 'GET',
    path: '/contacts',
    scope: 'contacts:read',
    what: 'List customers and suppliers',
  },
  {
    method: 'GET',
    path: '/contacts/{id}',
    scope: 'contacts:read',
    what: 'One customer or supplier',
  },
  {
    method: 'POST',
    path: '/contacts',
    scope: 'contacts:write',
    what: 'Create a customer or supplier',
  },
  { method: 'GET', path: '/payments', scope: 'payments:read', what: 'List payments received' },
  {
    method: 'GET',
    path: '/payments/{id}',
    scope: 'payments:read',
    what: 'One payment and the invoices it settled',
  },
];

const EVENTS = [
  ['invoice.issued', 'An invoice is issued', '{ invoice }'],
  ['invoice.paid', 'An invoice is paid in full', '{ invoice }'],
  ['payment.received', 'A payment is received from a customer', '{ payment }'],
  ['ping', 'A test you send from the settings page', '{ message }'],
] as const;

const CURL = `curl ${BASE}/invoices?limit=10 \\
  -H "Authorization: Bearer bk_your_key"`;

const CREATE = `curl -X POST ${BASE}/invoices \\
  -H "Authorization: Bearer bk_your_key" \\
  -H "Content-Type: application/json" \\
  -d '{
    "contactId": "4f1c…",
    "issueDate": "2026-12-06",
    "lines": [{ "description": "Consulting", "quantity": "2", "unitPrice": "1500000" }]
  }'`;

const NODE = `import { createHmac, timingSafeEqual } from 'node:crypto';

// rawBody: the request body exactly as received, before JSON parsing
export function isFromBarakah(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false; // older than 5 minutes
  const expected = createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest('hex');
  const given = Buffer.from(parts.v1 ?? '', 'hex');
  return given.length === 32 && timingSafeEqual(given, Buffer.from(expected, 'hex'));
}`;

const PHP = `<?php
function is_from_barakah(string $rawBody, string $header, string $secret): bool {
    parse_str(str_replace(',', '&', $header), $parts);
    $t = (int) ($parts['t'] ?? 0);
    if (!$t || abs(time() - $t) > 300) return false; // older than 5 minutes
    $expected = hash_hmac('sha256', $t . '.' . $rawBody, $secret);
    return hash_equals($expected, $parts['v1'] ?? '');
}`;

function Code({ label, children }: { label: string; children: string }) {
  return (
    <figure className="dev-code">
      <figcaption>{label}</figcaption>
      <pre tabIndex={0}>
        <code>{children}</code>
      </pre>
    </figure>
  );
}

export default function DevelopersPage() {
  return (
    <>
      <PageHero
        kicker="API for developers"
        title="Connect your own systems"
        lead="Create invoices from your online shop, keep customers in step with your CRM, and hear the moment an invoice is paid. Included in the Growth Standard, Growth Premium, Enterprise Standard and Enterprise Premium plans."
      >
        <div className="dev-hero-actions">
          <a className={buttonClass('accent')} href={`${API_URL}/v1/openapi.json`}>
            OpenAPI description
          </a>
          <a className={buttonClass('light')} href={`${APP_URL}/settings/developer`}>
            Get an API key
          </a>
        </div>
      </PageHero>

      <nav className="jump-nav" aria-label="On this page">
        <div className="wrap">
          <ul>
            {[
              ['start', 'Quick start', 'key-round'],
              ['endpoints', 'Endpoints', 'book-open-text'],
              ['webhooks', 'Webhooks', 'send'],
              ['errors', 'Errors and limits', 'circle-alert'],
            ].map(([id, label, icon]) => (
              <li key={id}>
                <a href={`#${id}`}>
                  <Icon name={icon!} size="sm" />
                  <span>{label}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </nav>

      <section className="section" id="start">
        <div className="wrap dev-doc">
          <h2>Quick start</h2>
          <ol className="dev-steps">
            <li>
              In Barakah Suite, open <b>Settings, API and webhooks</b> and create a key. Give it
              only the scopes the system needs. The key is shown once, so store it safely.
            </li>
            <li>
              Send it as a Bearer token. A key acts for the person who made it, within its scopes,
              and never beyond that person&rsquo;s own permissions.
            </li>
            <li>
              Amounts are strings in kobo (<code>&quot;150000&quot;</code> is ₦1,500.00), so nothing
              is lost to rounding. Dates are <code>YYYY-MM-DD</code>.
            </li>
          </ol>
          <Code label="List your latest invoices">{CURL}</Code>
          <Code label="Create a draft invoice, then issue it with POST /invoices/{id}/issue">
            {CREATE}
          </Code>
        </div>
      </section>

      <section className="section tint" id="endpoints">
        <div className="wrap dev-doc">
          <h2>Endpoints</h2>
          <p>
            Base address <code>{BASE}</code>. Each call does exactly what the same action does in
            the app: the same checks, numbering, approval rules and audit trail.
          </p>
          <div className="dev-table-wrap" tabIndex={0} role="region" aria-label="Endpoints">
            <table className="dev-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Path</th>
                  <th>What it does</th>
                  <th>Scope</th>
                </tr>
              </thead>
              <tbody>
                {ENDPOINTS.map((e) => (
                  <tr key={`${e.method} ${e.path}`}>
                    <td>
                      <span className={`dev-method dev-${e.method.toLowerCase()}`}>{e.method}</span>
                    </td>
                    <td>
                      <code>{e.path}</code>
                    </td>
                    <td>{e.what}</td>
                    <td>
                      <code>{e.scope}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="dev-note">
            Field-by-field detail, with request and response shapes, is in the{' '}
            <a href={`${API_URL}/v1/openapi.json`}>OpenAPI description</a>. Import it into Postman,
            Insomnia or a code generator.
          </p>
        </div>
      </section>

      <section className="section" id="webhooks">
        <div className="wrap dev-doc">
          <h2>Webhooks</h2>
          <p>
            Add your address in <b>Settings, API and webhooks</b> and choose the events. We send a
            POST with a JSON body: <code>{'{ id, type, createdAt, companyId, data }'}</code>.
          </p>
          <div className="dev-table-wrap" tabIndex={0} role="region" aria-label="Webhook events">
            <table className="dev-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>When</th>
                  <th>data</th>
                </tr>
              </thead>
              <tbody>
                {EVENTS.map(([name, when, data]) => (
                  <tr key={name}>
                    <td>
                      <code>{name}</code>
                    </td>
                    <td>{when}</td>
                    <td>
                      <code>{data}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="check-list">
            <li>
              <Icon name="circle-check" size="sm" />
              <span>
                Answer with any 2xx within 10 seconds. Otherwise we try again after 1 minute, 5
                minutes, 30 minutes, 2 hours and 12 hours.
              </span>
            </li>
            <li>
              <Icon name="circle-check" size="sm" />
              <span>
                A retry carries the same <code>Barakah-Delivery</code> id: use it to ignore repeats.
              </span>
            </li>
            <li>
              <Icon name="circle-check" size="sm" />
              <span>
                After 5 events in a row fail every try, the endpoint is paused and the company is
                told. Switch it back on once the address works.
              </span>
            </li>
            <li>
              <Icon name="circle-check" size="sm" />
              <span>Addresses must use https and be reachable on the public internet.</span>
            </li>
          </ul>
          <h3>Check every webhook is really from us</h3>
          <p>
            Each request carries <code>Barakah-Signature: t=…,v1=…</code>: an HMAC-SHA256 of{' '}
            <code>t + &quot;.&quot; + raw body</code> with your endpoint&rsquo;s signing secret.
            Compare it in constant time, and refuse old timestamps.
          </p>
          <Code label="Node.js">{NODE}</Code>
          <Code label="PHP">{PHP}</Code>
        </div>
      </section>

      <section className="section tint" id="errors">
        <div className="wrap dev-doc">
          <h2>Errors and limits</h2>
          <p>
            Errors are <code>application/problem+json</code> with a stable <code>code</code> to act
            on, and a <code>requestId</code> to quote to support.
          </p>
          <div className="dev-table-wrap" tabIndex={0} role="region" aria-label="Error codes">
            <table className="dev-table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Code</th>
                  <th>Means</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['401', 'INVALID_API_KEY', 'The key is wrong, or was revoked'],
                  ['402', 'API_ACCESS_NOT_IN_PLAN', 'The company’s plan does not include the API'],
                  ['403', 'API_KEY_SCOPE_MISSING', 'The key was not given this scope'],
                  ['403', 'FORBIDDEN', 'The person who made the key may not do this'],
                  ['422', 'VALIDATION_FAILED', 'A field is missing or invalid; see errors[]'],
                  ['429', 'RATE_LIMITED', 'Too many requests; wait for Retry-After seconds'],
                ].map(([status, code, means]) => (
                  <tr key={`${status}-${code}`}>
                    <td>{status}</td>
                    <td>
                      <code>{code}</code>
                    </td>
                    <td>{means}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="dev-note">
            Questions? Write to{' '}
            <a href="mailto:support@barakahsuite.com">support@barakahsuite.com</a> or{' '}
            <Link href="/contact">ask for a call</Link>.
          </p>
        </div>
      </section>
    </>
  );
}
