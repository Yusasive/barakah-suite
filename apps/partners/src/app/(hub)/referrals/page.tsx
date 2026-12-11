'use client';

import {
  Alert,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import QRCode from 'qrcode';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, get } from '@/lib/api';
import { showDate } from '@/lib/format';

interface ReferralToolsData {
  activated: boolean;
  customerCode: string | null;
  customerLink: string | null;
  partnerCode: string | null;
  partnerLink: string | null;
  attributionHistory: Array<{
    tenant_id: string;
    company_name: string;
    registered_at: string;
    plan_name: string | null;
    subscription_status: string | null;
    current_period_end: string | null;
  }>;
}

interface DisputeRow {
  id: string;
  company_name: string;
  current_referral_code: string | null;
  reason: string;
  status: string;
  resolution_notes: string | null;
  created_at: string;
}

/** one link to share: its code, the address, a QR code, and the ways to pass it on */
function ShareCard({
  title,
  lead,
  code,
  link,
  qr,
  message,
  file,
  onCopy,
}: {
  title: string;
  lead: string;
  code: string;
  link: string;
  qr: string | null;
  message: string;
  file: string;
  onCopy: (text: string, what: string) => void;
}) {
  return (
    <Card>
      <div className="card-head">
        <div>
          <h2>{title}</h2>
          <p className="small muted" style={{ margin: 0 }}>
            {lead}
          </p>
        </div>
      </div>
      <div className="ph-share">
        {qr && (
          <figure className="ph-qr">
            <img src={qr} alt={`QR code for ${link}`} width={148} height={148} />
            <a className="link small" href={qr} download={file}>
              <Icon name="download" size="sm" /> Save QR code
            </a>
          </figure>
        )}
        <div className="ph-share-body">
          <span className="small muted">Your code</span>
          <code className="ph-code">{code}</code>
          <span className="small muted ph-link">{link}</span>
          <div className="actions">
            <Button small onClick={() => onCopy(link, 'Link')}>
              <Icon name="copy" size="sm" /> Copy link
            </Button>
            <a
              className="btn btn-secondary btn-sm"
              href={`https://wa.me/?text=${encodeURIComponent(`${message} ${link}`)}`}
              target="_blank"
              rel="noreferrer"
            >
              <Icon name="send" size="sm" /> Share on WhatsApp
            </a>
            <Button small variant="ghost" onClick={() => onCopy(code, 'Code')}>
              Copy code only
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

export default function PartnerReferralsPage() {
  const toast = useToast();
  const [data, setData] = useState<ReferralToolsData | null>(null);
  const [disputes, setDisputes] = useState<DisputeRow[]>([]);
  const [custQr, setCustQr] = useState<string | null>(null);
  const [partQr, setPartQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [dispOpen, setDispOpen] = useState(false);
  const [companyRef, setCompanyRef] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, d] = await Promise.all([
        get<ReferralToolsData>('/partner/referrals'),
        get<{ disputes: DisputeRow[] }>('/partner/disputes'),
      ]);
      setData(r);
      setDisputes(d.disputes);
      // printed on white, with a quiet margin, so phones read it in light and dark mode alike
      const opts = { width: 296, margin: 2, color: { dark: '#0b1f15', light: '#ffffff' } };
      if (r.customerLink) setCustQr(await QRCode.toDataURL(r.customerLink, opts));
      if (r.partnerLink) setPartQr(await QRCode.toDataURL(r.partnerLink, opts));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${what} copied. Paste it wherever you like.`, 'success');
    } catch {
      // some browsers refuse the clipboard (an in-app browser, an insecure page): show it to copy by hand
      toast(`Copy did not work here. Your ${what.toLowerCase()} is: ${text}`, 'info');
    }
  }

  async function onCreateDispute(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/partner/disputes', {
        companyEmailOrId: companyRef.trim(),
        reason: reason.trim(),
      });
      toast('Sent. Our team will look into it and reply here.', 'success');
      setDispOpen(false);
      setCompanyRef('');
      setReason('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Skeleton lines={6} />;

  const reasonShort = reason.trim().length > 0 && reason.trim().length < 10;

  return (
    <>
      <PageHead
        title="Referred Businesses"
        sub="Share your links. Businesses and partners who join through them are credited to you."
        actions={
          <Button variant="secondary" onClick={() => setDispOpen(true)}>
            A business was not credited to me
          </Button>
        }
      />

      {!data.activated ? (
        <Card>
          <EmptyState
            icon="lock"
            title="Your links switch on after setup"
            action={
              <Link className="btn btn-primary" href="/onboarding">
                Finish setup
              </Link>
            }
          >
            Once your identity is verified, the Partner Handbook is accepted and the short training
            is done, your personal links and QR codes appear here.
          </EmptyState>
        </Card>
      ) : (
        <div className="ph-cols">
          {data.customerCode && data.customerLink && (
            <ShareCard
              title="Invite a business"
              lead="For businesses to sign up for Barakah Suite. You earn on what they pay."
              code={data.customerCode}
              link={data.customerLink}
              qr={custQr}
              message="Run your business on Barakah Suite: accounting, stock, staff and zakah in one place. Start your free trial here:"
              file={`barakah-business-invite-${data.customerCode}.png`}
              onCopy={(t, w) => void copy(t, w)}
            />
          )}
          {data.partnerCode && data.partnerLink && (
            <ShareCard
              title="Invite a partner"
              lead="For people who want to refer businesses too. You earn on the businesses they bring."
              code={data.partnerCode}
              link={data.partnerLink}
              qr={partQr}
              message="Join me as a Barakah Suite partner and earn by introducing businesses. Apply here:"
              file={`barakah-partner-invite-${data.partnerCode}.png`}
              onCopy={(t, w) => void copy(t, w)}
            />
          )}
        </div>
      )}

      <Card title="Businesses credited to you">
        {data.attributionHistory.length === 0 ? (
          <EmptyState icon="handshake" title="None yet">
            When a business signs up with your link or code, it appears here with its plan and
            renewal date.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <caption className="visually-hidden">Businesses credited to you</caption>
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th>Joined</th>
                  <th>Renews</th>
                </tr>
              </thead>
              <tbody>
                {data.attributionHistory.map((c) => (
                  <tr key={c.tenant_id}>
                    <td data-label="Business">
                      <strong>{c.company_name}</strong>
                    </td>
                    <td data-label="Plan">{c.plan_name ?? 'Free trial'}</td>
                    <td data-label="Status">
                      <StatusBadge status={c.subscription_status ?? 'trialing'} />
                    </td>
                    <td data-label="Joined">{showDate(c.registered_at)}</td>
                    <td data-label="Renews">{showDate(c.current_period_end)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {disputes.length > 0 && (
        <Card title="Your credit requests">
          <div className="table-wrap stack">
            <table className="table">
              <caption className="visually-hidden">Your credit requests</caption>
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Sent</th>
                  <th>Status</th>
                  <th>Our answer</th>
                </tr>
              </thead>
              <tbody>
                {disputes.map((d) => (
                  <tr key={d.id}>
                    <td data-label="Business">
                      <strong>{d.company_name}</strong>
                      <div className="small muted">{d.reason}</div>
                    </td>
                    <td data-label="Sent">{showDate(d.created_at)}</td>
                    <td data-label="Status">
                      <StatusBadge status={d.status} />
                    </td>
                    <td data-label="Our answer" className="small">
                      {d.resolution_notes ?? <span className="muted">Not answered yet</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={dispOpen}
        title="A business was not credited to you"
        onClose={() => setDispOpen(false)}
      >
        <form onSubmit={onCreateDispute} className="stack-form" noValidate>
          <p className="small muted" style={{ marginBlockStart: 0 }}>
            If a business you introduced signed up without your code, tell us. The first valid
            referral counts, and our team checks every request.
          </p>
          <TextField
            label="The business's name or e-mail address"
            value={companyRef}
            onChange={(e) => setCompanyRef(e.target.value)}
            required
          />
          <TextAreaField
            label="What happened"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            maxLength={1000}
            hint="For example: when you met them, and when you sent your link."
            error={reasonShort ? 'Please write a little more (at least 10 characters).' : undefined}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDispOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={busy}
              disabled={companyRef.trim().length < 2 || reason.trim().length < 10}
            >
              Send to our team
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
