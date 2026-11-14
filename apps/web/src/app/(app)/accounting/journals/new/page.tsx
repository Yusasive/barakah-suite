'use client';
import { PageHead } from '@barakah/ui';
import { JournalForm } from '@/components/journal-form';

export default function NewJournalPage() {
  return (
    <>
      <PageHead
        title="New journal"
        sub="An adjustment the documents cannot make. It is saved as a draft; someone else approves it before it reaches the books."
      />
      <JournalForm />
    </>
  );
}
