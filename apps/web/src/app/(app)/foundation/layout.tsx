'use client';
import { buttonClass, EmptyState } from '@barakah/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useSession } from '@/lib/session';

/** The Zakah & Waqf workspace: only for plans with the 'foundation' module. */
export default function FoundationLayout({ children }: { children: ReactNode }) {
  const { state, hasModule, can } = useSession();
  if (state.status !== 'ready') return null;
  if (!hasModule('foundation'))
    return (
      <EmptyState
        icon="heart-handshake"
        title="This is part of the Zakah & Waqf plan"
        action={
          can('billing:subscription:read') && (
            <Link className={buttonClass('primary')} href="/billing">
              See plans
            </Link>
          )
        }
      >
        Donor, beneficiary, Zakah and Waqf fund management is built for NGOs, foundations and
        Islamic charities. Your business can use Halal Finance for its own Zakah and charity funds.
      </EmptyState>
    );
  return <>{children}</>;
}
