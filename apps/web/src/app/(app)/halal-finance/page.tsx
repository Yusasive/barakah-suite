'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useSession } from '@/lib/session';

export default function HalalFinanceIndexPage() {
  const router = useRouter();
  const { state, hasModule } = useSession();
  const ready = state.status === 'ready';
  useEffect(() => {
    if (!ready) return;
    // a charity's Halal Finance starts at its funding requests; a business's at the overview
    router.replace(hasModule('foundation') ? '/halal-finance/funding' : '/halal-finance/overview');
  }, [ready, hasModule, router]);
  return null;
}
