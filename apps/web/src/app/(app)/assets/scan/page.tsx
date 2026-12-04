'use client';
import { Alert, EmptyState, PageHead, Skeleton } from '@barakah/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { TagScanBox } from '@/components/asset-tag';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

/**
 * Where a scanned Barakah Suite QR label lands: /assets/scan?tag=LAP-0042. Finds the asset holding that tag code and opens
 * its record. Signed-out visitors are sent to sign in first and brought back here; people without access to fixed assets,
 * or to the asset's branch, are told so and shown nothing about it.
 */
function ScanResult() {
  const tag = (useSearchParams().get('tag') ?? '').trim();
  const router = useRouter();
  const { can } = useSession();
  const allowed = can('assets:asset:read');
  const q = useApi<{ id: string }>(
    '/assets/by-tag',
    { code: tag },
    { enabled: Boolean(tag) && allowed },
  );
  useEffect(() => {
    if (q.data?.id) router.replace(`/assets/${q.data.id}`);
  }, [q.data?.id, router]);

  if (!allowed)
    return <Alert tone="danger">You do not have permission to view fixed assets.</Alert>;
  if (!tag)
    return (
      <>
        <PageHead title="Scan an asset label" sub="Scan the QR label, or type its tag code." />
        <TagScanBox />
      </>
    );
  if (q.isError)
    return (
      <>
        <PageHead title={`Tag ${tag}`} />
        {q.error.status === 403 ? (
          <Alert tone="danger">
            The asset with this tag is in a branch you do not have access to.
          </Alert>
        ) : q.error.status === 404 ? (
          <EmptyState icon="tag" title="No asset has this tag code">
            The label reads “{tag}”, but no asset in your company carries that code. If the item is
            in the register, add the code under its Edit details.
          </EmptyState>
        ) : (
          <Alert tone="danger">{q.error.message}</Alert>
        )}
        <TagScanBox />
        <p>
          <Link href="/assets" className="link">
            Back to the asset register
          </Link>
        </p>
      </>
    );
  return <Skeleton lines={6} />;
}

export default function AssetScanPage() {
  return (
    <Suspense fallback={<Skeleton lines={6} />}>
      <ScanResult />
    </Suspense>
  );
}
