'use client';
import { Alert, PageHead, Skeleton } from '@barakah/ui';
import { use } from 'react';
import { JournalForm } from '@/components/journal-form';
import { useApi } from '@/lib/queries';
import type { JournalDoc } from '@/lib/journal-ui';

export default function EditJournalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useApi<JournalDoc>(`/accounting/journals/${id}`);
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;
  const j = q.data;
  if (j.state !== 'draft' || j.reverses)
    return <Alert tone="warning">Only a draft journal can be changed.</Alert>;
  return (
    <>
      <PageHead title={`Edit ${j.number}`} />
      <JournalForm draft={{ id: j.id, date: j.date, memo: j.memo, lines: j.lines }} />
    </>
  );
}
