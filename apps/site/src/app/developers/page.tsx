import { buttonClass, Icon } from '@barakah/ui';
import type { Metadata } from 'next';
import { useTranslations } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { PageHero } from '@/components/page-hero';
import { AppLink } from '@/components/app-link';
import { API_URL } from '@/lib/config';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('developers');
  return { title: t('metaTitle'), description: t('metaDescription') };
}

const BASE = `${API_URL}/v1`;

const ENDPOINTS = [
  { method: 'GET', path: '/invoices', scope: 'invoices:read', what: 'listInvoices' },
  { method: 'GET', path: '/invoices/{id}', scope: 'invoices:read', what: 'getInvoice' },
  { method: 'POST', path: '/invoices', scope: 'invoices:write', what: 'createInvoice' },
  { method: 'POST', path: '/invoices/{id}/issue', scope: 'invoices:write', what: 'issueInvoice' },
  { method: 'GET', path: '/contacts', scope: 'contacts:read', what: 'listContacts' },
  { method: 'GET', path: '/contacts/{id}', scope: 'contacts:read', what: 'getContact' },
  { method: 'POST', path: '/contacts', scope: 'contacts:write', what: 'createContact' },
  { method: 'GET', path: '/payments', scope: 'payments:read', what: 'listPayments' },
  { method: 'GET', path: '/payments/{id}', scope: 'payments:read', what: 'getPayment' },
] as const;

const EVENTS = [
  ['invoice.issued', 'invoiceIssued', '{ invoice }'],
  ['invoice.paid', 'invoicePaid', '{ invoice }'],
  ['payment.received', 'paymentReceived', '{ payment }'],
  ['ping', 'ping', '{ message }'],
] as const;

const ERRORS = [
  ['401', 'INVALID_API_KEY'],
  ['402', 'API_ACCESS_NOT_IN_PLAN'],
  ['403', 'API_KEY_SCOPE_MISSING'],
  ['403', 'FORBIDDEN'],
  ['422', 'VALIDATION_FAILED'],
  ['429', 'RATE_LIMITED'],
] as const;

const NAV = [
  ['start', 'key-round'],
  ['endpoints', 'book-open-text'],
  ['webhooks', 'send'],
  ['errors', 'circle-alert'],
] as const;

const rich = {
  b: (c: ReactNode) => <b>{c}</b>,
  code: (c: ReactNode) => <code>{c}</code>,
};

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
  const t = useTranslations('developers');
  const tc = useTranslations('common');
  return (
    <>
      <PageHero kicker={t('kicker')} title={t('title')} lead={t('lead')}>
        <div className="dev-hero-actions">
          <a className={buttonClass('accent')} href={`${API_URL}/v1/openapi.json`}>
            {t('openapi')}
          </a>
          <AppLink className={buttonClass('light')} path="/settings/developer">
            {t('getKey')}
          </AppLink>
        </div>
      </PageHero>

      <nav className="jump-nav" aria-label={tc('onThisPage')}>
        <div className="wrap">
          <ul>
            {NAV.map(([id, icon]) => (
              <li key={id}>
                <a href={`#${id}`}>
                  <Icon name={icon} size="sm" />
                  <span>{t(`nav.${id}`)}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </nav>

      <section className="section" id="start">
        <div className="wrap dev-doc">
          <h2>{t('nav.start')}</h2>
          <ol className="dev-steps">
            <li>{t.rich('start.step1', rich)}</li>
            <li>{t('start.step2')}</li>
            <li>{t.rich('start.step3', rich)}</li>
          </ol>
          <Code label={t('start.listCaption')}>{CURL}</Code>
          <Code label={t('start.createCaption')}>{CREATE}</Code>
        </div>
      </section>

      <section className="section tint" id="endpoints">
        <div className="wrap dev-doc">
          <h2>{t('nav.endpoints')}</h2>
          <p>{t.rich('endpoints.intro', { ...rich, base: BASE })}</p>
          <div
            className="dev-table-wrap"
            tabIndex={0}
            role="region"
            aria-label={t('nav.endpoints')}
          >
            <table className="dev-table">
              <thead>
                <tr>
                  <th>{t('endpoints.method')}</th>
                  <th>{t('endpoints.path')}</th>
                  <th>{t('endpoints.what')}</th>
                  <th>{t('endpoints.scope')}</th>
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
                    <td>{t(`endpoints.${e.what}`)}</td>
                    <td>
                      <code>{e.scope}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="dev-note">
            {t.rich('endpoints.note', {
              link: (c) => <a href={`${API_URL}/v1/openapi.json`}>{c}</a>,
            })}
          </p>
        </div>
      </section>

      <section className="section" id="webhooks">
        <div className="wrap dev-doc">
          <h2>{t('nav.webhooks')}</h2>
          <p>{t.rich('webhooks.intro', rich)}</p>
          <div
            className="dev-table-wrap"
            tabIndex={0}
            role="region"
            aria-label={t('webhooks.tableLabel')}
          >
            <table className="dev-table">
              <thead>
                <tr>
                  <th>{t('webhooks.event')}</th>
                  <th>{t('webhooks.when')}</th>
                  <th>data</th>
                </tr>
              </thead>
              <tbody>
                {EVENTS.map(([name, when, data]) => (
                  <tr key={name}>
                    <td>
                      <code>{name}</code>
                    </td>
                    <td>{t(`webhooks.${when}`)}</td>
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
              <span>{t('webhooks.retry')}</span>
            </li>
            <li>
              <Icon name="circle-check" size="sm" />
              <span>{t.rich('webhooks.dedupe', rich)}</span>
            </li>
            <li>
              <Icon name="circle-check" size="sm" />
              <span>{t('webhooks.pause')}</span>
            </li>
            <li>
              <Icon name="circle-check" size="sm" />
              <span>{t('webhooks.https')}</span>
            </li>
          </ul>
          <h3>{t('webhooks.verifyTitle')}</h3>
          <p>{t.rich('webhooks.verifyText', rich)}</p>
          <Code label="Node.js">{NODE}</Code>
          <Code label="PHP">{PHP}</Code>
        </div>
      </section>

      <section className="section tint" id="errors">
        <div className="wrap dev-doc">
          <h2>{t('nav.errors')}</h2>
          <p>{t.rich('errors.intro', rich)}</p>
          <div
            className="dev-table-wrap"
            tabIndex={0}
            role="region"
            aria-label={t('errors.tableLabel')}
          >
            <table className="dev-table">
              <thead>
                <tr>
                  <th>{t('errors.status')}</th>
                  <th>{t('errors.code')}</th>
                  <th>{t('errors.means')}</th>
                </tr>
              </thead>
              <tbody>
                {ERRORS.map(([status, code]) => (
                  <tr key={`${status}-${code}`}>
                    <td>{status}</td>
                    <td>
                      <code>{code}</code>
                    </td>
                    <td>{t(`errors.${code}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="dev-note">
            {t.rich('errors.questions', {
              mail: (c) => <a href="mailto:support@barakahsuite.com">{c}</a>,
              link: (c) => <Link href="/contact">{c}</Link>,
            })}
          </p>
        </div>
      </section>
    </>
  );
}
