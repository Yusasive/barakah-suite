import { Alert, Badge, Card, Money } from '@barakah/ui';
import type { Metadata } from 'next';
import { API_URL } from '@/lib/api';
import { fundTypeLabel, percentOf, showDate } from '@/lib/foundation';

export const metadata: Metadata = {
  title: 'Charity Appeal · Barakah Suite',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

interface PublicAppeal {
  foundationName: string;
  appealName: string;
  description: string | null;
  fundName: string;
  fundType: string;
  targetAmountKobo: string;
  raisedKobo: string;
  startDate: string;
  endDate: string | null;
  status: string;
  paymentUrl: string | null;
  bankAccount: {
    bankName: string;
    accountName: string;
    accountNumber: string | null;
  } | null;
}

export default async function PublicAppealPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let appeal: PublicAppeal | null = null;
  try {
    const res = await fetch(`${API_URL}/public/appeals/${encodeURIComponent(token)}`, {
      cache: 'no-store',
    });
    if (res.ok) appeal = (await res.json()) as PublicAppeal;
  } catch {
    // network error handled below
  }

  if (!appeal) {
    return (
      <main id="main" className="main public-invoice">
        <h1>This appeal link is not valid</h1>
        <Alert tone="warning">
          Check that you opened the exact link or scanned the QR code shared by the foundation.
        </Alert>
      </main>
    );
  }

  const pct = percentOf(appeal.raisedKobo, appeal.targetAmountKobo);

  return (
    <main id="main" className="main public-invoice">
      <header className="public-brand">
        <span className="party-badge" aria-hidden="true">
          {(appeal.foundationName.trim()[0] ?? 'F').toUpperCase()}
        </span>
        <strong>{appeal.foundationName}</strong>
      </header>

      <section className="public-hero">
        <div>
          <h1>{appeal.appealName}</h1>
          <p className="sub">
            {appeal.fundName} ({fundTypeLabel(appeal.fundType)})
          </p>
          <div className="public-status">
            <Badge tone={appeal.status === 'active' ? 'success' : 'neutral'}>{appeal.status}</Badge>
            <span className="small">
              Started {showDate(appeal.startDate)}
              {appeal.endDate ? ` · Ends ${showDate(appeal.endDate)}` : ''}
            </span>
          </div>
        </div>
      </section>

      {appeal.description && (
        <Card title="About this appeal">
          <p style={{ margin: 0 }}>{appeal.description}</p>
        </Card>
      )}

      <Card title="Fundraising progress">
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <strong style={{ fontSize: '1.4rem' }}>
              <Money kobo={appeal.raisedKobo} />
            </strong>
            <span className="small muted">
              of <Money kobo={appeal.targetAmountKobo} /> target ({pct.toFixed(0)}%)
            </span>
          </div>
          <div className="progress" aria-hidden="true">
            <i style={{ inlineSize: `${Math.min(100, pct)}%` }} />
          </div>
        </div>
      </Card>

      <Card title="How to donate">
        {appeal.paymentUrl && /^https?:\/\//i.test(appeal.paymentUrl) && (
          <div style={{ marginBottom: 16 }}>
            <a
              className="btn btn-primary"
              href={appeal.paymentUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Donate online
            </a>
            <p className="small muted" style={{ marginTop: 6, marginBottom: 0 }}>
              Opens {appeal.foundationName}&apos;s secure online payment page in a new tab.
            </p>
          </div>
        )}
        {appeal.bankAccount && appeal.bankAccount.accountNumber ? (
          <dl className="kv">
            <dt>Bank</dt>
            <dd>{appeal.bankAccount.bankName}</dd>
            <dt>Account name</dt>
            <dd>{appeal.bankAccount.accountName}</dd>
            <dt>Account number</dt>
            <dd>
              <strong>
                <code>{appeal.bankAccount.accountNumber}</code>
              </strong>
            </dd>
            <dt>Narration / Reference</dt>
            <dd>{appeal.appealName}</dd>
          </dl>
        ) : !appeal.paymentUrl ? (
          <p className="small muted" style={{ margin: 0 }}>
            Contact <strong>{appeal.foundationName}</strong> directly for donation transfer
            instructions, referencing <strong>{appeal.appealName}</strong>.
          </p>
        ) : null}
      </Card>
    </main>
  );
}
