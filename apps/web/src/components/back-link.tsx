'use client';
import { Icon } from '@barakah/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

export interface BackTarget {
  href: string;
  label: string;
}

/** Only paths inside this app, and never one that loops back through a login or another origin. */
function safeFrom(from: string | null): string | null {
  if (!from || !from.startsWith('/') || from.startsWith('//') || from.startsWith('/\\'))
    return null;
  if (/[\r\n]/.test(from)) return null;
  return from;
}

/**
 * A link to a document that remembers where the person came from, so "Back" on the document returns there (to the project,
 * the report, the customer) instead of to the document's own list.
 */
export function withFrom(href: string, from: string, label: string): string {
  const sep = href.includes('?') ? '&' : '?';
  return `${href}${sep}from=${encodeURIComponent(from)}&fromLabel=${encodeURIComponent(label)}`;
}

function Back({ fallback }: { fallback: BackTarget | null }) {
  const sp = useSearchParams();
  const from = safeFrom(sp.get('from'));
  const label = sp.get('fromLabel')?.slice(0, 60);
  const target = from ? { href: from, label: label ? `Back to ${label}` : 'Back' } : fallback;
  if (!target) return null;
  return (
    <Link className="back-link" href={target.href}>
      <Icon name="chevron-right" size="sm" />
      {target.label}
    </Link>
  );
}

/** "Back" above a page: to where the person came from when the link said so, otherwise to the page's usual parent. */
export function BackLink({ fallback }: { fallback: BackTarget | null }) {
  return (
    <Suspense
      fallback={
        fallback ? (
          <Link className="back-link" href={fallback.href}>
            <Icon name="chevron-right" size="sm" />
            {fallback.label}
          </Link>
        ) : null
      }
    >
      <Back fallback={fallback} />
    </Suspense>
  );
}
