'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  Icon,
  PageHead,
  Skeleton,
  TextAreaField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

type Template = 'classic' | 'modern' | 'minimal';
interface Settings {
  template: Template;
  terms: string | null;
  paymentDetails: string | null;
  showSignatures: boolean;
  showBranding: boolean;
  showQrCode: boolean;
}

const TEMPLATES: Array<{ key: Template; label: string; blurb: string }> = [
  {
    key: 'classic',
    label: 'Classic',
    blurb: 'Your name in green over a white page, with a green table heading.',
  },
  {
    key: 'modern',
    label: 'Modern',
    blurb: 'A full green band across the top with your name and the invoice number in white.',
  },
  {
    key: 'minimal',
    label: 'Minimal',
    blurb: 'Black on white with fine lines. Prints well on any printer.',
  },
];

/**
 * How invoices (and receipts, credit notes and waybills) look when printed or downloaded: the template, the terms and payment
 * details printed on every invoice, the signature spaces, the QR code and the Barakah footer. A paid-plan feature: a company on
 * trial sees the defaults it prints with, and a way to upgrade.
 */
export default function InvoiceSettingsPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<Settings & { canCustomise: boolean; effective: Settings }>(
    '/org/document-settings',
    undefined,
    { enabled: can('org:settings:read') },
  );
  const [f, setF] = useState<Settings | null>(null);
  const s = useSubmit();
  useEffect(() => {
    if (q.data && !f)
      setF({
        template: q.data.template,
        terms: q.data.terms,
        paymentDetails: q.data.paymentDetails,
        showSignatures: q.data.showSignatures,
        showBranding: q.data.showBranding,
        showQrCode: q.data.showQrCode,
      });
  }, [q.data, f]);

  if (!can('org:settings:read'))
    return <Alert tone="warning">You do not have permission to see the company settings.</Alert>;
  if (q.isPending || !f) return <Skeleton lines={6} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;

  const paying = q.data.canCustomise;
  const editable = paying && can('org:settings:edit');
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setF({ ...f, [k]: v });
  const save = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/org/document-settings', {
        method: 'PATCH',
        body: {
          template: f.template,
          terms: f.terms?.trim() || null,
          paymentDetails: f.paymentDetails?.trim() || null,
          showSignatures: f.showSignatures,
          showBranding: f.showBranding,
          showQrCode: f.showQrCode,
        },
      });
      await qc.invalidateQueries();
      toast('Invoice settings saved');
    });
  };

  return (
    <>
      <PageHead
        title="Invoice settings"
        sub="How your invoices, receipts, credit notes and waybills look when printed or downloaded."
      />
      {!paying && (
        <Alert tone="info">
          <strong>These settings are part of the paid plans.</strong> While you are on the free
          trial, documents print with the classic template, both signature spaces, the QR code and
          the Barakah Suite footer, and payment details come from your main bank account.{' '}
          {can('billing:subscription:read') ? (
            <Link className="link" href="/billing">
              Choose a plan
            </Link>
          ) : (
            'Ask the owner to choose a plan.'
          )}
        </Alert>
      )}
      {paying && !can('org:settings:edit') && (
        <Alert tone="warning">
          You can see these settings, but only the owner can change them.
        </Alert>
      )}
      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <form onSubmit={save}>
        <fieldset disabled={!editable} className="plain-fieldset">
          <Card>
            <h2>Template</h2>
            <div className="template-picks" role="radiogroup" aria-label="Invoice template">
              {TEMPLATES.map((t) => (
                <label key={t.key} className={`template-pick${f.template === t.key ? ' on' : ''}`}>
                  <input
                    type="radio"
                    name="template"
                    value={t.key}
                    checked={f.template === t.key}
                    onChange={() => set('template', t.key)}
                  />
                  <span className={`template-thumb template-thumb-${t.key}`} aria-hidden="true">
                    <span className="tt-head" />
                    <span className="tt-row" />
                    <span className="tt-row" />
                    <span className="tt-row short" />
                  </span>
                  <span className="template-text">
                    <strong>
                      {t.label}
                      {t.key === 'classic' && (
                        <>
                          {' '}
                          <Badge tone="neutral">Default</Badge>
                        </>
                      )}
                    </strong>
                    <span className="muted small">{t.blurb}</span>
                  </span>
                </label>
              ))}
            </div>
          </Card>

          <Card>
            <h2>Printed on every invoice</h2>
            <div className="form-grid">
              <div className="full">
                <TextAreaField
                  label="Payment details"
                  rows={4}
                  value={f.paymentDetails ?? ''}
                  onChange={(e) => set('paymentDetails', e.target.value)}
                  placeholder={
                    'GTBank · Ade Stores Ltd · 0123456789\nAccess Bank · Ade Stores Ltd · 0987654321'
                  }
                  hint="Your account numbers and how to pay, one per line. Blank uses your main bank account (or the branch's own account)."
                />
              </div>
              <div className="full">
                <TextAreaField
                  label="Terms and conditions"
                  rows={5}
                  value={f.terms ?? ''}
                  onChange={(e) => set('terms', e.target.value)}
                  placeholder={
                    'Goods once sold cannot be returned after 7 days.\nPayment is due within the terms on this invoice.'
                  }
                  hint="Printed at the foot of every invoice, under the notes."
                />
              </div>
            </div>
          </Card>

          <Card>
            <h2>On or off</h2>
            <label className="check">
              <input
                type="checkbox"
                checked={f.showSignatures}
                onChange={(e) => set('showSignatures', e.target.checked)}
              />
              <span>
                <strong>Signature spaces</strong>
                <span className="muted small block">
                  Two lines at the foot of invoices: the sales person, and the receiver.
                </span>
              </span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={f.showQrCode}
                onChange={(e) => set('showQrCode', e.target.checked)}
              />
              <span>
                <strong>QR code</strong>
                <span className="muted small block">
                  On invoices and receipts. Scanning it shows the document number, date and amount,
                  so anyone can check a copy is genuine.
                </span>
              </span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={f.showBranding}
                onChange={(e) => set('showBranding', e.target.checked)}
              />
              <span>
                <strong>“Created with Barakah Suite” footer</strong>
                <span className="muted small block">
                  The line at the foot of every page of every document and report you print or
                  download.
                </span>
              </span>
            </label>
          </Card>

          {editable && (
            <div className="form-actions">
              <Button type="submit" loading={s.pending}>
                <Icon name="check" size="sm" /> Save invoice settings
              </Button>
            </div>
          )}
        </fieldset>
      </form>
    </>
  );
}
