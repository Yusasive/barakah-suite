'use client';
import { Icon } from '@barakah/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

export interface BackTarget {
  href: string;
  label: string;
}

function safeFrom(from: string | null): string | null {
  if (!from || !from.startsWith('/') || from.startsWith('//') || from.startsWith('/\\'))
    return null;
  if (/[\r\n]/.test(from)) return null;
  return from;
}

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
