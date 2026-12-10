'use client';

import { Alert, Button, Icon, Modal, Skeleton } from '@barakah/ui';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3002').replace(/\/$/, '');

/** The public Funding Terms and Conditions on the landing site. */
export const FUNDING_TERMS_URL = `${SITE_URL}/funding-terms`;

/**
 * The last step before a funding application is submitted: the business is told that submitting
 * grants access to its financial records, can read the full terms, and must agree to continue.
 * It agrees to the version shown here; the server refuses if staff published a newer one meanwhile.
 */
export function FundingConsentDialog({
  open,
  busy,
  onAgree,
  onClose,
}: {
  open: boolean;
  busy?: boolean;
  /** called with the version of the terms the business agreed to */
  onAgree: (termsVersion: string) => void;
  onClose: () => void;
}) {
  const [version, setVersion] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // fetched each time the window opens, so a newly published version is the one shown
  useEffect(() => {
    if (!open) return;
    setVersion(null);
    setProblem(null);
    api<{ version: string }>('/public/funding-terms', { anonymous: true })
      .then((t) => setVersion(t.version))
      .catch(() => setProblem('The funding terms could not be loaded. Please try again.'));
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} title="Before you submit">
      <div style={{ display: 'grid', gap: 16 }}>
        <p style={{ margin: 0, lineHeight: 1.6 }}>
          By clicking &ldquo;Submit Application&rdquo; you consent to granting us access to your
          financial records.
        </p>
        <p style={{ margin: 0, lineHeight: 1.6, color: 'var(--muted)', fontSize: '0.875rem' }}>
          This covers your ledger, bank balances, invoices, bills, receipts, payroll and assets, so
          Barakah staff and the reviewing financing partner can assess your application. You can
          withdraw this access at any time from the Funding page.
        </p>
        {problem ? (
          <Alert tone="danger">{problem}</Alert>
        ) : !version ? (
          <Skeleton lines={1} />
        ) : (
          <a
            href={`${FUNDING_TERMS_URL}?version=${encodeURIComponent(version)}#financial-records`}
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}
          >
            Read the Funding Terms and Conditions (version {version}){' '}
            <Icon name="arrow-up-right" size="sm" />
          </a>
        )}
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            loading={busy}
            disabled={!version}
            onClick={() => version && onAgree(version)}
          >
            Agree and Continue
          </Button>
        </div>
      </div>
    </Modal>
  );
}
