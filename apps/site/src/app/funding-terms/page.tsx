import { LegalText } from '@barakah/ui';
import type { Metadata } from 'next';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { PageHero } from '@/components/page-hero';
import { API_URL } from '@/lib/config';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('fundingTerms');
  return { title: t('metaTitle'), description: t('metaDescription') };
}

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

export default async function FundingTermsPage({
  searchParams,
}: {
  searchParams: Promise<{ version?: string }>;
}) {
  const asked = (await searchParams).version?.trim() || undefined;
  const terms = await loadTerms(asked);
  const t = await getTranslations('fundingTerms');
  const format = await getFormatter();
  const english = (await getLocale()).startsWith('en');
  const current = (c: ReactNode) => <Link href="/funding-terms">{c}</Link>;
  const mail = (c: ReactNode) => <a href="mailto:support@barakahsuite.com">{c}</a>;

  if (!terms) {
    return (
      <>
        <PageHero
          kicker={t('kicker')}
          title={t('title')}
          lead={asked ? t('notFound', { version: asked }) : t('unavailable')}
        />
        <section className="section">
          <div className="wrap legal-doc">
            <p>
              {asked && t.rich('readCurrentOr', { link: current })}
              {t.rich('writeTo', { mail })}
            </p>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <PageHero kicker={t('kicker')} title={terms.title} lead={terms.lead ?? ''} />
      <section className="section">
        <div className="wrap legal-doc">
          <p className="legal-meta">
            {t('meta', {
              version: terms.version,
              date: format.dateTime(new Date(terms.publishedAt), {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              }),
            })}
          </p>
          {/* staff publish the terms in English only; say so, and mark the text as English for screen readers */}
          {!english && <p className="legal-notice">{t('englishOnly')}</p>}
          {!terms.current && <p className="legal-notice">{t.rich('earlier', { link: current })}</p>}
          <div lang={english ? undefined : 'en'}>
            <LegalText body={terms.body} className="legal-body" />
          </div>
        </div>
      </section>
    </>
  );
}
