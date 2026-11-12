'use client';
import { Badge, Card, EmptyState, PageHead } from '@barakah/ui';
import { notFound } from 'next/navigation';
import { use } from 'react';
import { sectionOf, showUpcoming } from '@/lib/nav';

/** A section whose working screens arrive in Milestone 5: its place in the console, and what staff will do there. */
export default function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = use(params);
  const s = sectionOf(section);
  if (!s || s.built || !showUpcoming()) notFound();
  return (
    <>
      <PageHead
        title={s.label}
        sub={s.summary}
        actions={<Badge tone="info">Arrives in Milestone 5</Badge>}
      />
      <Card title="What staff will do here">
        <ul className="list">
          {s.will.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </Card>
      <EmptyState icon="hourglass" title="Not built yet">
        This section is part of the admin console planned for Milestone 5. Nothing here can be
        changed yet.
      </EmptyState>
    </>
  );
}
