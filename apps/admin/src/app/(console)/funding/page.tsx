'use client';

import { Alert, PageHead } from '@barakah/ui';
import { useState } from 'react';
import { SectionTabs } from '@/components/console';
import { FundingApplicationsWorkbench } from '@/components/funding/applications-workbench';
import { DisbursementsTab } from '@/components/funding/disbursements-tab';
import { DisputesTab } from '@/components/funding/disputes-tab';
import { FacilitiesTab } from '@/components/funding/facilities-tab';
import { FoundationsTab } from '@/components/funding/foundations-tab';
import { TakafulTab } from '@/components/funding/takaful-tab';
import { InvestmentProvidersTab } from '@/components/funding/investment-providers-tab';
import { InvestmentsTab } from '@/components/funding/investments-tab';
import { OverridesTab } from '@/components/funding/overrides-tab';
import { PartnersTab } from '@/components/funding/partners-tab';
import type { TabKey } from '@/lib/funding-admin';

/**
 * Funding and AFCR compliance. Each tab is its own component with its own data, so opening one loads only what it
 * shows (ADM-07); the page keeps the tab switch and the shared error line.
 */
export default function AdminFundingPage() {
  const [tab, setTab] = useState<TabKey>('review_queue');
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <PageHead
        title="Funding & AFCR Compliance"
        sub="Review financing applications, verify partner repayments, resolve compliance disputes, and govern four-eyes AFCR overrides."
      />

      <SectionTabs
        label="Funding sections"
        value={tab}
        onChange={(t) => {
          setError(null);
          setTab(t);
        }}
        items={[
          { key: 'review_queue', label: 'Application queue', icon: 'inbox' },
          { key: 'applications', label: 'AFCR disbursements', icon: 'hand-coins' },
          { key: 'facilities', label: 'Facilities & repayments', icon: 'calendar' },
          { key: 'disputes', label: 'Disputes', icon: 'scale' },
          { key: 'adjustments', label: 'AFCR overrides', icon: 'shield-check' },
          { key: 'partners', label: 'Partners', icon: 'building-2' },
          { key: 'investments', label: 'Investments', icon: 'trending-up' },
          { key: 'providers', label: 'Investment providers', icon: 'landmark' },
          { key: 'foundations', label: 'Foundations', icon: 'heart-handshake' },
          { key: 'takaful', label: 'Takaful', icon: 'shield-check' },
        ]}
      />

      {error && <Alert tone="danger">{error}</Alert>}

      {tab === 'review_queue' && <FundingApplicationsWorkbench />}
      {tab === 'applications' && <DisbursementsTab onError={setError} />}
      {tab === 'facilities' && <FacilitiesTab onError={setError} />}
      {tab === 'disputes' && <DisputesTab onError={setError} />}
      {tab === 'adjustments' && <OverridesTab onError={setError} />}
      {tab === 'partners' && <PartnersTab onError={setError} />}
      {tab === 'investments' && <InvestmentsTab onError={setError} />}
      {tab === 'providers' && <InvestmentProvidersTab onError={setError} />}
      {tab === 'foundations' && <FoundationsTab onError={setError} />}
      {tab === 'takaful' && <TakafulTab onError={setError} />}
    </>
  );
}
