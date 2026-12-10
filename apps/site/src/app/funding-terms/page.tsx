import { LegalText } from '@barakah/ui';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHero } from '@/components/page-hero';
import { API_URL } from '@/lib/config';

export const metadata: Metadata = {
  title: 'Funding Terms and Conditions',
  description:
    'How Barakah Suite handles a funding application, and what access to your financial records you grant when you submit one.',
};

interface Terms {
  version: string;
  title: string;
  lead: string | null;
  body: string;
  publishedAt: string;
  current: boolean;
}

/**
 * Staff write and publish these terms in the Admin Console; this page shows the version in force,
 * or an earlier one by name (?version=…) so the wording a business agreed to can be read again.
 */
async function loadTerms(version?: string): Promise<Terms | null> {
  const path = version
    ? `/public/funding-terms/${encodeURIComponent(version)}`
    : '/public/funding-terms';
  try {
    // refreshed at most a minute after staff publish a new version
    const res = await fetch(`${API_URL}${path}`, { next: { revalidate: 60 } });
    return res.ok ? ((await res.json()) as Terms) : null;
  } catch {
    return null;
  }
}

const showDate = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(iso),
  );

export default async function FundingTermsPage({
  searchParams,
}: {
  searchParams: Promise<{ version?: string }>;
}) {
  const asked = (await searchParams).version?.trim() || undefined;
  const terms = await loadTerms(asked);

  if (!terms) {
    return (
      <>
        <PageHero
          kicker="Halal finance"
          title="Funding Terms and Conditions"
          lead={
            asked
              ? `We could not find version ${asked} of the funding terms.`
              : 'The funding terms could not be loaded just now. Please try again in a moment.'
          }
        />
        <section className="section">
          <div className="wrap legal-doc">
            <p>
              {asked && (
                <>
                  <Link href="/funding-terms">Read the current terms</Link>, or{' '}
                </>
              )}
              write to <a href="mailto:support@barakahsuite.com">support@barakahsuite.com</a>.
            </p>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <PageHero kicker="Halal finance" title={terms.title} lead={terms.lead ?? ''} />
      <section className="section">
        <div className="wrap legal-doc">
          <p className="legal-meta">
            Version {terms.version} · in force from {showDate(terms.publishedAt)}
          </p>
          {!terms.current && (
            <p className="legal-notice">
              This is an earlier version, kept for the record.{' '}
              <Link href="/funding-terms">Read the current terms</Link>.
            </p>
          )}
          <LegalText body={terms.body} className="legal-body" />
        </div>
      </section>
    </>
  );
}
